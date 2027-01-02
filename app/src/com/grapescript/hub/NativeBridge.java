package com.grapescript.hub;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Vibrator;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The only bridge between the web UI and the Android world.
 * Everything the UI needs goes through here — deliberately small surface.
 */
public class NativeBridge {

    private final Activity activity;
    private final WebView web;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    private final AtomicBoolean downloadCancelled = new AtomicBoolean(false);
    private volatile Thread downloadThread;

    NativeBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    // ---------------------------------------------------------------- helpers

    private void js(String code) {
        activity.runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript(code, null);
        });
    }

    private void cb(String fn, String jsonArg) {
        js("window.HubCB&&HubCB." + fn + "(" + JSONObject.quote(jsonArg) + ")");
    }

    private static String readAsset(Context c, String path) {
        try (InputStream in = c.getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (Exception e) {
            return null;
        }
    }

    private int versionCode() {
        try {
            PackageInfo pi = activity.getPackageManager()
                    .getPackageInfo(activity.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private String versionName() {
        try {
            return activity.getPackageManager()
                    .getPackageInfo(activity.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    // ------------------------------------------------------------------- env

    @JavascriptInterface
    public String env() {
        JSONObject o = new JSONObject();
        try {
            o.put("versionName", versionName());
            o.put("versionCode", versionCode());
            o.put("packageName", activity.getPackageName());
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
            o.put("contentUrl", Prefs.get(activity, "content_url", Config.CONTENT_URL));
            o.put("updateUrl", Prefs.get(activity, "update_url", Config.UPDATE_URL));
            o.put("theme", Prefs.getTheme(activity));
            o.put("canInstall", canInstall());
            o.put("cachedAt", Prefs.cachedContentAt(activity));
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    @JavascriptInterface
    public String bundledContent() {
        String s = readAsset(activity, "content.json");
        return s == null ? "{}" : s;
    }

    @JavascriptInterface
    public String cachedContent() {
        String s = Prefs.cachedContent(activity);
        return s == null ? "" : s;
    }

    @JavascriptInterface
    public void cacheContent(String json) {
        if (json != null && json.length() > 2) Prefs.setCachedContent(activity, json);
    }

    @JavascriptInterface
    public void clearCache() {
        Prefs.sp(activity).edit().remove("cached_content").remove("cached_content_at").apply();
    }

    @JavascriptInterface
    public String getPref(String key, String def) {
        return Prefs.get(activity, key, def);
    }

    @JavascriptInterface
    public void setPref(String key, String value) {
        Prefs.put(activity, key, value);
    }

    // ------------------------------------------------------------- networking

    /** Async GET; result delivered to HubCB.onHttp(reqId, status, body). */
    @JavascriptInterface
    public void httpGet(final String reqId, final String url) {
        if (url == null || url.isEmpty()) {
            js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + ",0," +
                    JSONObject.quote("empty url") + ")");
            return;
        }
        pool.execute(() -> {
            try {
                String body = UpdateManager.fetch(url, 12000, 22000,
                        GitHubAuth.bearerFor(activity, url));
                js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + ",200," +
                        JSONObject.quote(body) + ")");
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + ",0," +
                        JSONObject.quote(msg) + ")");
            }
        });
    }

    /** Async любой метод (GET/POST/...); результат — HubCB.onHttp(reqId, status, body). */
    @JavascriptInterface
    public void httpRequest(final String reqId, final String url, final String method, final String body) {
        if (url == null || url.isEmpty()) {
            js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + ",0," +
                    JSONObject.quote("empty url") + ")");
            return;
        }
        pool.execute(() -> {
            try {
                String[] res = UpdateManager.request(url, method, body,
                        GitHubAuth.bearerFor(activity, url), 12000, 25000);
                int code;
                try { code = Integer.parseInt(res[0]); } catch (Exception e) { code = 0; }
                js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + "," + code + "," +
                        JSONObject.quote(res[1] == null ? "" : res[1]) + ")");
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                js("window.HubCB&&HubCB.onHttp(" + JSONObject.quote(reqId) + ",0," +
                        JSONObject.quote(msg) + ")");
            }
        });
    }

    // --------------------------------------------------------------- updates

    /**
     * Fetches the update manifest and returns
     * {"ok":true,"current":{...},"update":{...}|null} to HubCB.onUpdateCheck.
     */
    @JavascriptInterface
    public void checkUpdate() {
        final String url = Prefs.get(activity, "update_url", Config.UPDATE_URL);
        if (url == null || url.isEmpty()) {
            cb("onUpdateCheck", "{\"ok\":false,\"reason\":\"no-url\"}");
            return;
        }
        pool.execute(() -> {
            try {
                String body = UpdateManager.fetch(url, 12000, 22000,
                        GitHubAuth.bearerFor(activity, url));
                JSONObject manifest = new JSONObject(body);
                int code = manifest.optInt("versionCode", 0);
                // apkUrl может быть относительным — разрешаем от адреса самого манифеста
                String apkUrl = manifest.optString("apkUrl", "");
                if (!apkUrl.isEmpty() && !apkUrl.startsWith("http")) {
                    manifest.put("apkUrl", new java.net.URL(new java.net.URL(url), apkUrl).toString());
                }
                JSONObject out = new JSONObject();
                out.put("ok", true);
                JSONObject cur = new JSONObject();
                cur.put("versionCode", versionCode());
                cur.put("versionName", versionName());
                out.put("current", cur);
                if (code > versionCode()) {
                    out.put("update", manifest);
                } else {
                    out.put("update", JSONObject.NULL);
                }
                Prefs.setUpdateCheckedAt(activity);
                cb("onUpdateCheck", out.toString());
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                cb("onUpdateCheck", "{\"ok\":false,\"reason\":" + JSONObject.quote(msg) + "}");
            }
        });
    }

    /** Downloads an APK into files/updates and reports progress. */
    @JavascriptInterface
    public void downloadUpdate(final String apkUrl, final String sha256, final String fileName) {
        if (apkUrl == null || apkUrl.isEmpty()) {
            cb("onUpdateError", "Не задан адрес APK");
            return;
        }
        downloadCancelled.set(false);
        final String name = (fileName == null || fileName.trim().isEmpty())
                ? "hub-update-" + System.currentTimeMillis() + ".apk"
                : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
        downloadThread = new Thread(() -> {
            try {
                File dest = new File(ApkProvider.dir(activity), name);
                UpdateManager.download(apkUrl, dest, sha256,
                        (percent, done, total) -> js("window.HubCB&&HubCB.onUpdateProgress(" + percent +
                                "," + done + "," + total + ")"),
                        () -> downloadCancelled.get());
                cb("onUpdateReady", name);
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                if (downloadCancelled.get()) cb("onUpdateError", "cancelled");
                else cb("onUpdateError", msg);
            }
        }, "apk-download");
        downloadThread.start();
    }

    @JavascriptInterface
    public void cancelDownload() {
        downloadCancelled.set(true);
    }

    @JavascriptInterface
    public boolean canInstall() {
        if (Build.VERSION.SDK_INT < 26) return true;
        return activity.getPackageManager().canRequestPackageInstalls();
    }

    @JavascriptInterface
    public void openInstallSettings() {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("Откройте настройки разрешений вручную");
        }
    }

    /** Launches the system installer for a previously downloaded APK. */
    @JavascriptInterface
    public void installApk(String fileName) {
        if (!canInstall()) {
            cb("onInstallBlocked", fileName);
            openInstallSettings();
            return;
        }
        File f = new File(ApkProvider.dir(activity), fileName == null ? "" : fileName);
        if (!f.exists()) {
            cb("onUpdateError", "Файл обновления не найден");
            return;
        }
        try {
            Uri uri = ApkProvider.uriFor(f.getName());
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
            cb("onInstallLaunched", f.getName());
        } catch (Exception e) {
            cb("onUpdateError", "Не удалось открыть установщик: " + e.getMessage());
        }
    }

    @JavascriptInterface
    public void listDownloads() {
        File[] files = ApkProvider.dir(activity).listFiles();
        JSONArray arr = new JSONArray();
        if (files != null) {
            for (File f : files) {
                if (!f.getName().endsWith(".apk")) continue;
                JSONObject o = new JSONObject();
                try {
                    o.put("name", f.getName());
                    o.put("size", f.length());
                } catch (Exception ignored) {}
                arr.put(o);
            }
        }
        cb("onDownloads", arr.toString());
    }

    @JavascriptInterface
    public void deleteDownload(String name) {
        File f = new File(ApkProvider.dir(activity), name == null ? "" : name);
        if (f.exists() && f.getParentFile() != null
                && f.getParentFile().equals(ApkProvider.dir(activity))) {
            f.delete();
        }
    }

    // ------------------------------------------------------------------ GSP

    @JavascriptInterface
    public String gspStatus() {
        return GspClient.status(activity).toString();
    }

    /** Проксирует событие в плагин GSP (журнал ведёт он). */
    @JavascriptInterface
    public boolean gspEvent(String json) {
        return GspClient.log(activity, json);
    }

    @JavascriptInterface
    public boolean openGsp() {
        return GspClient.open(activity);
    }

    /** {"com.pkg": "1.2.3"} — какие продукты экосистемы уже установлены. */
    @JavascriptInterface
    public String installedVersions(String jsonPackages) {
        JSONObject out = new JSONObject();
        try {
            JSONArray list = new JSONArray(jsonPackages == null ? "[]" : jsonPackages);
            PackageManager pm = activity.getPackageManager();
            for (int i = 0; i < list.length(); i++) {
                String pkg = list.optString(i, "");
                if (pkg.isEmpty()) continue;
                try {
                    PackageInfo pi = pm.getPackageInfo(pkg, 0);
                    out.put(pkg, pi.versionName == null ? "" : pi.versionName);
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    /** Открывает установленное приложение по имени пакета. */
    @JavascriptInterface
    public boolean openPackage(String pkg) {
        try {
            Intent i = activity.getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Системный диалог удаления приложения. */
    @JavascriptInterface
    public boolean uninstallPackage(String pkg) {
        try {
            Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Озвучить текст (голосовой режим экспериментов). */
    @JavascriptInterface
    public void speak(String text) {
        if (!(activity instanceof MainActivity)) return;
        final MainActivity act = (MainActivity) activity;
        act.runOnUiThread(() -> act.speak(text == null ? "" : text));
    }

    /** Слушать микрофон: результат придёт в window.HubCB.onSpeech(text). */
    @JavascriptInterface
    public void listen() {
        if (!(activity instanceof MainActivity)) return;
        final MainActivity act = (MainActivity) activity;
        act.runOnUiThread(act::listen);
    }

    /** Перестать говорить. */
    @JavascriptInterface
    public void shutUp() {
        if (!(activity instanceof MainActivity)) return;
        final MainActivity act = (MainActivity) activity;
        act.runOnUiThread(() -> {
            try { act.ttsStop(); } catch (Exception ignored) {}
        });
    }

    // ---------------------------------------------------------------- GitHub

    @JavascriptInterface
    public String ghStatus() {
        JSONObject o = new JSONObject();
        try {
            o.put("connected", GitHubAuth.connected(activity));
            o.put("login", GitHubAuth.login(activity));
            o.put("clientId", GitHubAuth.clientId(activity));
            o.put("privateAccess", GitHubAuth.privateAccess(activity));
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    @JavascriptInterface
    public void ghSetClientId(String id, boolean privateAccess) {
        GitHubAuth.setClientId(activity, id);
        GitHubAuth.setPrivateAccess(activity, privateAccess);
    }

    @JavascriptInterface
    public void ghSignOut() {
        GitHubAuth.signOut(activity);
        cb("onGhSignedOut", "{}");
    }

    /**
     * Device Flow: сначала отдаём user_code для подтверждения в браузере,
     * затем в фоне опрашиваем GitHub до подтверждения (или истечения кода).
     */
    @JavascriptInterface
    public void ghStartAuth() {
        pool.execute(() -> {
            try {
                JSONObject flow = GitHubAuth.startDeviceFlow(activity);
                JSONObject code = new JSONObject();
                code.put("userCode", flow.optString("user_code"));
                code.put("uri", flow.optString("verification_uri", "https://github.com/login/device"));
                code.put("expiresIn", flow.optInt("expires_in", 900));
                cb("onGhCode", code.toString());

                String login = GitHubAuth.pollForToken(activity,
                        flow.optString("device_code"),
                        flow.optInt("interval", 5),
                        flow.optInt("expires_in", 900));
                JSONObject done = new JSONObject();
                done.put("login", login);
                done.put("private", GitHubAuth.privateAccess(activity));
                cb("onGhDone", done.toString());
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                cb("onGhError", "{\"reason\":" + JSONObject.quote(msg) + "}");
            }
        });
    }

    // ------------------------------------------------------------ hot reload

    @JavascriptInterface
    public String hotStatus() {
        JSONObject o = new JSONObject();
        try {
            o.put("enabled", HotReload.enabled(activity));
            o.put("url", HotReload.url(activity));
            o.put("uiVersion", HotReload.version(activity));
            o.put("files", HotReload.fileCount(activity));
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    @JavascriptInterface
    public void hotSet(boolean enabled, String url) {
        HotReload.set(activity, enabled, url);
        activity.runOnUiThread(() -> ((MainActivity) activity).restartPolling());
    }

    @JavascriptInterface
    public void hotClear() {
        HotReload.clear(activity);
        activity.runOnUiThread(() -> ((MainActivity) activity).restartPolling());
    }

    @JavascriptInterface
    public void hotCheckNow() {
        pool.execute(() -> {
            try {
                boolean updated = HotReload.check(activity);
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("updated", updated);
                o.put("uiVersion", HotReload.version(activity));
                cb("onHotCheck", o.toString());
                if (updated) activity.runOnUiThread(() -> ((MainActivity) activity).reloadWeb());
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                cb("onHotCheck", "{\"ok\":false,\"reason\":" + JSONObject.quote(msg) + "}");
            }
        });
    }

    @JavascriptInterface
    public void reloadUi() {
        activity.runOnUiThread(() -> ((MainActivity) activity).reloadWeb());
    }

    // ------------------------------------------------------------ misc system

    @JavascriptInterface
    public void openUrl(String url) {
        if (url == null || url.isEmpty()) return;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (Exception e) {
            toast("Не удалось открыть ссылку");
        }
    }

    @JavascriptInterface
    public void share(String text, String subject) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            if (subject != null) i.putExtra(Intent.EXTRA_SUBJECT, subject);
            Intent chooser = Intent.createChooser(i, "Поделиться");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(chooser);
        } catch (Exception e) {
            toast("Не удалось поделиться");
        }
    }

    @JavascriptInterface
    public void toast(String msg) {
        activity.runOnUiThread(() ->
                Toast.makeText(activity, msg == null ? "" : msg, Toast.LENGTH_SHORT).show());
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) v.vibrate(Math.min(Math.max(ms, 1), 200));
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void setTheme(String mode) {
        Prefs.setTheme(activity, mode);
        activity.runOnUiThread(() -> ((MainActivity) activity).applyBarTheme(mode));
    }

    @JavascriptInterface
    public void exitApp() {
        activity.runOnUiThread(activity::finish);
    }

    @JavascriptInterface
    public String newId() {
        return UUID.randomUUID().toString().substring(0, 8);
    }
}
