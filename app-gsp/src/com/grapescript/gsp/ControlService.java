package com.grapescript.gsp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Агент управления GSP.
 *
 * Раз в 15 минут (и сразу после загрузки телефона) устройство стучится на пульт:
 *   POST {base}/api/gsp/heartbeat  — «я жив», в ответ приходят команды
 *   POST {base}/api/gsp/ack        — подтверждение выполнения
 *
 * Пульт — GSP Admin, база — Turso. Ничего не уходит, пока пользователь не
 * привязал устройство (deviceId появляется только после активации плагина).
 */
public class ControlService extends Service {

    private static final String TAG = "GspControl";
    private static final String CHANNEL = "gsp_control";
    private static final int NOTE_ID = 42;
    private static final long PERIOD_MS = 15 * 60 * 1000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile boolean running = false;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!running) return;
            new Thread(() -> {
                try { beat(); } catch (Exception e) { Log.w(TAG, "beat: " + e.getMessage()); }
            }).start();
            handler.postDelayed(this, PERIOD_MS);
        }
    };

    public static void start(Context ctx) {
        try {
            Intent i = new Intent(ctx, ControlService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "start: " + e.getMessage());
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(NOTE_ID, notification());
        if (!running) {
            running = true;
            handler.post(tick);
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        running = false;
        handler.removeCallbacks(tick);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    // ------------------------------------------------------------- работа

    private SharedPreferences prefs() { return getSharedPreferences("gsp", Context.MODE_PRIVATE); }

    private String deviceId() {
        String id = prefs().getString("device_id", "");
        if (id == null || id.isEmpty()) {
            id = java.util.UUID.randomUUID().toString();
            prefs().edit().putString("device_id", id).apply();
        }
        return id;
    }

    private String base() {
        String b = prefs().getString("control_url", "");
        if (b == null || b.isEmpty()) b = "https://grapescript-control.vercel.app";
        return b.replaceAll("/+$", "");
    }

    private boolean enabled() {
        return prefs().getBoolean("control_on", true);
    }

    private JSONObject env() throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", deviceId());
        o.put("label", Build.MANUFACTURER + " " + Build.MODEL);
        o.put("model", Build.MODEL);
        o.put("android", Build.VERSION.RELEASE);
        o.put("gsp", versionName());
        BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
        int level = bm != null ? bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) : -1;
        o.put("battery", level);
        Intent bat = registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        o.put("charging", bat != null && bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0);
        return o;
    }

    private String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (Exception e) { return "?"; }
    }

    private void beat() throws Exception {
        if (!enabled()) return;
        JSONObject body = env();
        JSONObject out = postJson(base() + "/api/gsp/heartbeat", body);
        if (out == null || !out.optBoolean("ok")) return;
        if (out.optBoolean("blocked")) {
            prefs().edit().putBoolean("control_on", false).apply();
            return;
        }
        JSONArray cmds = out.optJSONArray("commands");
        if (cmds == null) return;
        for (int i = 0; i < cmds.length(); i++) {
            JSONObject c = cmds.getJSONObject(i);
            String id = c.optString("id");
            String kind = c.optString("kind");
            String payload = c.optString("payload", "{}");
            boolean ok = true;
            String result = "выполнено";
            try {
                result = run(kind, new JSONObject(payload.isEmpty() ? "{}" : payload));
            } catch (Exception e) {
                ok = false;
                result = "ошибка: " + e.getMessage();
            }
            JSONObject ack = new JSONObject();
            ack.put("cmdId", id);
            ack.put("ok", ok);
            ack.put("result", result);
            postJson(base() + "/api/gsp/ack", ack);
        }
    }

    /** Выполняет команду и возвращает человекочитаемый результат. */
    private String run(String kind, JSONObject p) throws Exception {
        switch (kind) {
            case "ping":
                return "pong";
            case "toast": {
                final String text = p.optString("text", "GrapeScript");
                handler.post(() -> Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show());
                return "показано: " + text;
            }
            case "open_url": {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(p.optString("url", "https://grapegg-developer.github.io/grapescript-hub/")));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return "открыто";
            }
            case "install_apk": {
                String url = p.optString("url", "");
                if (url.isEmpty()) return "нет url";
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return "передано загрузчику: " + url;
            }
            case "uninstall": {
                Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + p.optString("package", "")));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return "открыт диалог удаления";
            }
            case "set_flags": {
                prefs().edit().putString("config", p.toString()).apply();
                return "флаги обновлены";
            }
            case "sync_content":
                sendBroadcast(new Intent("com.grapescript.gsp.SYNC"));
                return "команда синхронизации отправлена";
            case "wipe_config":
                prefs().edit().remove("config").apply();
                return "конфиг очищен";
            case "block":
                prefs().edit().putBoolean("control_on", false).apply();
                return "устройство отключено";
            default:
                return "неизвестная команда: " + kind;
        }
    }

    // -------------------------------------------------------------- сеть

    private JSONObject postJson(String url, JSONObject body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(data.length);
        try (OutputStream os = c.getOutputStream()) { os.write(data); }
        int code = c.getResponseCode();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        if (is == null) return null;
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        String text = bos.toString("UTF-8");
        if (code >= 400) { Log.w(TAG, "HTTP " + code + ": " + text); return null; }
        return new JSONObject(text);
    }

    // -------------------------------------------------------- уведомление

    private Notification notification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "GrapeScript GSP", NotificationManager.IMPORTANCE_MIN);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        return b.setContentTitle("GrapeScript")
                .setContentText("Служба экосистемы работает")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setOngoing(true)
                .setPriority(Notification.PRIORITY_MIN)
                .build();
    }
}
