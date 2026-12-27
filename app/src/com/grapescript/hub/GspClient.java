package com.grapescript.hub;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;

import org.json.JSONObject;

import java.security.MessageDigest;

/**
 * Клиент плагина GSP (com.grapescript.gsp).
 *
 * Хаб доверяет плагину только если:
 *   1) пакет установлен;
 *   2) сертификат подписи совпадает с сертификатом самого хаба
 *      (защита от подмены чужим APK с тем же именем пакета);
 *   3) ContentProvider отдаёт activated=1.
 *
 * Провайдер дополнительно защищён permission уровня signature, поэтому
 * прочитать статус может только приложение с нашим ключом.
 */
final class GspClient {

    static final String PKG = "com.grapescript.gsp";
    static final String PROVIDER = "com.grapescript.gsp.provider";
    static final String URI_STATUS = "content://" + PROVIDER + "/status";
    static final String URI_EVENTS = "content://" + PROVIDER + "/events";

    private GspClient() {}

    static JSONObject status(Context c) {
        JSONObject o = new JSONObject();
        PackageInfo pi = null;
        try {
            pi = c.getPackageManager().getPackageInfo(PKG, 0);
        } catch (PackageManager.NameNotFoundException ignored) {
        }
        try {
            boolean installed = pi != null;
            o.put("installed", installed);
            if (!installed) {
                o.put("signatureOk", false);
                o.put("activated", false);
                return o;
            }
            int code = android.os.Build.VERSION.SDK_INT >= 28
                    ? (int) pi.getLongVersionCode() : pi.versionCode;
            o.put("versionCode", code);
            o.put("versionName", pi.versionName == null ? "" : pi.versionName);

            boolean sigOk = signatureMatches(c);
            o.put("signatureOk", sigOk);
            if (!sigOk) {
                o.put("activated", false);
                o.put("error", "signature");
                return o;
            }

            Cursor cur = c.getContentResolver().query(
                    Uri.parse(URI_STATUS), null, null, null, null);
            if (cur != null) {
                try {
                    if (cur.moveToFirst()) {
                        o.put("activated", cur.getInt(cur.getColumnIndexOrThrow("activated")) == 1);
                        o.put("code", safe(cur, "code"));
                        o.put("activatedAt", cur.getLong(cur.getColumnIndexOrThrow("activated_at")));
                        o.put("events", cur.getInt(cur.getColumnIndexOrThrow("events")));
                        o.put("deviceId", safe(cur, "device_id"));
                        o.put("config", safe(cur, "config"));
                    } else {
                        o.put("activated", false);
                        o.put("error", "empty");
                    }
                } finally {
                    cur.close();
                }
            } else {
                o.put("activated", false);
                o.put("error", "no-provider");
            }
        } catch (Exception e) {
            try {
                o.put("activated", false);
                o.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return o;
    }

    /** Сравниваем SHA-256 сертификата плагина с сертификатом хаба. */
    @SuppressWarnings("deprecation")
    static boolean signatureMatches(Context c) {
        try {
            PackageManager pm = c.getPackageManager();
            Signature[] mine = pm.getPackageInfo(c.getPackageName(),
                    PackageManager.GET_SIGNATURES).signatures;
            Signature[] theirs = pm.getPackageInfo(PKG, PackageManager.GET_SIGNATURES).signatures;
            if (mine == null || theirs == null || mine.length == 0 || theirs.length == 0) return false;
            return sha256(mine[0].toByteArray()).equals(sha256(theirs[0].toByteArray()));
        } catch (Exception e) {
            return false;
        }
    }

    /** Проксирует событие в плагин (у хаба нет прямого доступа к его файлам). */
    static boolean log(Context c, String json) {
        try {
            ContentValues v = new ContentValues();
            v.put("json", json == null ? "{}" : json);
            return c.getContentResolver().insert(Uri.parse(URI_EVENTS), v) != null;
        } catch (Exception e) {
            return false;
        }
    }

    /** Открыть экран плагина (активация делается только там). */
    static boolean open(Context c) {
        try {
            Intent i = c.getPackageManager().getLaunchIntentForPackage(PKG);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String safe(Cursor cur, String col) {
        int idx = cur.getColumnIndex(col);
        if (idx < 0) return "";
        String v = cur.getString(idx);
        return v == null ? "" : v;
    }

    private static String sha256(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] d = md.digest(data);
        StringBuilder sb = new StringBuilder(d.length * 2);
        for (byte b : d) {
            String h = Integer.toHexString(b & 0xff);
            if (h.length() == 1) sb.append('0');
            sb.append(h);
        }
        return sb.toString();
    }
}
