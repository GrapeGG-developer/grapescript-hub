package com.grapescript.gsp;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Состояние плагина: активация, идентификатор устройства, буфер событий, конфиг.
 * Всё локально — сеть появится только на следующем шаге (Vercel-эндпоинт).
 */
final class GspStore {

    static final String PROVIDER = "com.grapescript.gsp.provider";
    static final String URI_STATUS = "content://" + PROVIDER + "/status";
    static final String URI_EVENTS = "content://" + PROVIDER + "/events";

    private static final String PREFS = "gsp";
    private static final String K_CODE = "code";
    private static final String K_AT = "activated_at";
    private static final String K_DEVICE = "device_id";
    private static final String K_CONFIG = "config";
    private static final String EVENTS = "events.log";
    private static final long MAX_EVENTS_BYTES = 512 * 1024;

    /** Код активации: две группы 4–6 символов, напр. GRAPE-2026. */
    private static final Pattern CODE_RE = Pattern.compile("^[A-Z0-9]{4,6}-[A-Z0-9]{4,6}$");

    static final String DEFAULT_CONFIG =
            "{\"features\":{\"catalog_prefetch\":true,\"update_all\":true},"
                    + "\"killSwitch\":false,\"analytics\":\"minimal\"}";

    private GspStore() {}

    static SharedPreferences sp(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------- активация

    static boolean isActivated(Context c) {
        return sp(c).getLong(K_AT, 0L) > 0 && !code(c).isEmpty();
    }

    static String code(Context c) {
        return sp(c).getString(K_CODE, "");
    }

    static long activatedAt(Context c) {
        return sp(c).getLong(K_AT, 0L);
    }

    static boolean activate(Context c, String raw) {
        String code = raw == null ? "" : raw.trim().toUpperCase().replace(" ", "");
        if (!CODE_RE.matcher(code).matches()) return false;
        sp(c).edit().putString(K_CODE, code)
                .putLong(K_AT, System.currentTimeMillis()).apply();
        appendEvent(c, "{\"event\":\"gsp_activated\"}");
        return true;
    }

    static void deactivate(Context c) {
        appendEvent(c, "{\"event\":\"gsp_deactivated\"}");
        sp(c).edit().remove(K_CODE).remove(K_AT).apply();
    }

    // ------------------------------------------------------------- устройство

    static String deviceId(Context c) {
        String id = sp(c).getString(K_DEVICE, null);
        if (id == null) {
            id = UUID.randomUUID().toString();
            sp(c).edit().putString(K_DEVICE, id).apply();
        }
        return id;
    }

    // ---------------------------------------------------------------- конфиг

    static String config(Context c) {
        return sp(c).getString(K_CONFIG, DEFAULT_CONFIG);
    }

    static void setConfig(Context c, String json) {
        try {
            new JSONObject(json);  // валидация
            sp(c).edit().putString(K_CONFIG, json).apply();
        } catch (Exception ignored) {
        }
    }

    // ---------------------------------------------------------------- события

    static File eventsFile(Context c) {
        return new File(c.getFilesDir(), EVENTS);
    }

    static void appendEvent(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            o.put("ts", System.currentTimeMillis());
            o.put("device", deviceId(c));
            File f = eventsFile(c);
            if (f.length() > MAX_EVENTS_BYTES) {
                // очень простой ring-буфер: оставляем последние 64 КБ
                RandomAccessFile raf = new RandomAccessFile(f, "rw");
                long keep = 64 * 1024;
                byte[] tail = new byte[(int) keep];
                raf.seek(f.length() - keep);
                raf.readFully(tail);
                raf.setLength(0);
                raf.write(tail);
                raf.close();
            }
            try (FileOutputStream out = new FileOutputStream(f, true)) {
                out.write((o.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
        }
    }

    static int eventCount(Context c) {
        File f = eventsFile(c);
        if (!f.exists()) return 0;
        int lines = 0;
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            String line;
            while ((line = raf.readLine()) != null) if (!line.trim().isEmpty()) lines++;
        } catch (Exception ignored) {
        }
        return lines;
    }

    static String readEvents(Context c) {
        File f = eventsFile(c);
        if (!f.exists()) return "";
        try {
            byte[] buf = new byte[(int) f.length()];
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                raf.readFully(buf);
            }
            return new String(buf, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    static void clearEvents(Context c) {
        eventsFile(c).delete();
    }

    // --------------------------------------------------------------- версия

    static int versionCode(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return android.os.Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    static String versionName(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }
}
