package com.grapescript.hub;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Хот-релоад веб-слоя: хаб периодически читает hot.json (GitHub raw или Vercel),
 * и если uiVersion вырос — скачивает index.html / style.css / app.js в
 * files/hot/ и перезагружает WebView. Файлы из files/hot/ имеют приоритет
 * над assets/www, поэтому UI меняется без пересборки APK.
 *
 * Java-код так обновить нельзя — для него остаётся обычное самообновление APK.
 */
final class HotReload {

    static final String DIR = "hot";
    static final String TMP = "hot_tmp";
    private static final String K_ENABLED = "hot_enabled";
    private static final String K_URL = "hot_url";
    private static final String K_VER = "hot_version";
    private static final String[] DEFAULT_FILES = {"index.html", "style.css", "app.js"};

    private HotReload() {}

    static String url(Context c) {
        String u = Prefs.get(c, K_URL, null);
        if (u == null || u.isEmpty()) u = Config.HOT_URL;
        return u == null ? "" : u;
    }

    static boolean enabled(Context c) {
        return "1".equals(Prefs.get(c, K_ENABLED, "0")) && !url(c).isEmpty();
    }

    static int version(Context c) {
        String v = Prefs.get(c, K_VER, "0");
        try {
            return Integer.parseInt(v);
        } catch (Exception e) {
            return 0;
        }
    }

    static void set(Context c, boolean on, String url) {
        Prefs.put(c, K_ENABLED, on ? "1" : "0");
        if (url != null) Prefs.put(c, K_URL, url.trim());
        if (!on) clear(c);
    }

    static File dir(Context c) {
        return new File(c.getFilesDir(), DIR);
    }

    static void clear(Context c) {
        delete(dir(c));
        delete(new File(c.getFilesDir(), TMP));
        Prefs.put(c, K_VER, "0");
    }

    /** Возвращает true, если UI был обновлён и WebView нужно перезагрузить. */
    static boolean check(Context c) throws Exception {
        String manifestUrl = url(c);
        String body = UpdateManager.fetch(manifestUrl, 8000, 12000,
                GitHubAuth.bearerFor(c, manifestUrl));
        JSONObject m = new JSONObject(body);
        if (!m.optBoolean("enabled", true)) return false;

        int remoteVersion = m.optInt("uiVersion", 0);
        if (remoteVersion <= version(c)) return false;

        String base = m.optString("baseUrl", "");
        JSONArray files = m.optJSONArray("files");
        String[] names;
        if (files != null && files.length() > 0) {
            names = new String[files.length()];
            for (int i = 0; i < files.length(); i++) names[i] = files.getString(i);
        } else {
            names = DEFAULT_FILES;
        }

        File tmp = new File(c.getFilesDir(), TMP);
        delete(tmp);
        if (!tmp.mkdirs() && !tmp.exists()) throw new Exception("cannot create hot dir");

        for (String name : names) {
            if (name.contains("..") || name.startsWith("/")) continue;
            String resolved = new java.net.URL(new java.net.URL(manifestUrl), base + name).toString();
            String content = UpdateManager.fetch(resolved, 8000, 15000,
                    GitHubAuth.bearerFor(c, resolved));
            File out = new File(tmp, name);
            File parent = out.getParentFile();
            if (parent != null) parent.mkdirs();
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
            }
        }

        File target = dir(c);
        delete(target);
        if (!tmp.renameTo(target)) throw new Exception("cannot activate hot files");

        Prefs.put(c, K_VER, String.valueOf(remoteVersion));
        return true;
    }

    /** Открывает файл из hot-кэша, если он есть (приоритет над assets). */
    static InputStream openLocal(Context c, String name) {
        if (!enabled(c)) return null;
        File f = new File(dir(c), name);
        if (!f.exists() || f.length() == 0) return null;
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            return new java.io.ByteArrayInputStream(out.toByteArray());
        } catch (Exception e) {
            return null;
        }
    }

    static int fileCount(Context c) {
        File[] f = dir(c).listFiles();
        return f == null ? 0 : f.length;
    }

    private static void delete(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) delete(k);
        f.delete();
    }
}
