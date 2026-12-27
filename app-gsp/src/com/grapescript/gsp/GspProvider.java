package com.grapescript.gsp;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;

/**
 * Мост «хаб ↔ плагин». Доступен только приложениям с тем же сертификатом
 * (protectionLevel=signature), поэтому сторонний APK не сможет прочитать
 * активацию или подделать её.
 *
 *   content://com.grapescript.gsp.provider/status  — состояние плагина
 *   content://com.grapescript.gsp.provider/events  — запись событий (insert)
 */
public class GspProvider extends ContentProvider {

    static final String[] STATUS_COLUMNS = {
            "activated", "code", "activated_at", "version_code",
            "version_name", "events", "device_id", "config"
    };

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] args, String sortOrder) {
        Context c = getContext();
        if (c == null) return null;
        String path = uri.getLastPathSegment();
        if (!"status".equals(path)) return null;

        MatrixCursor cur = new MatrixCursor(STATUS_COLUMNS, 1);
        String code = GspStore.code(c);
        cur.addRow(new Object[]{
                GspStore.isActivated(c) ? 1 : 0,
                code.isEmpty() ? "" : mask(code),
                GspStore.activatedAt(c),
                GspStore.versionCode(c),
                GspStore.versionName(c),
                GspStore.eventCount(c),
                GspStore.deviceId(c),
                GspStore.config(c)
        });
        return cur;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        Context c = getContext();
        if (c == null || values == null) return null;
        if (!"events".equals(uri.getLastPathSegment())) return null;
        String json = values.getAsString("json");
        if (json == null) return null;
        if (json.length() > 4096) json = json.substring(0, 4096);
        GspStore.appendEvent(c, json);
        return uri;
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        return 0;
    }

    @Override
    public String getType(Uri uri) {
        return "vnd.android.cursor.item/vnd.grapescript.gsp.status";
    }

    /** GRAP-2026 → GRAP-**** (код не должен утекать целиком даже в хаб). */
    private static String mask(String code) {
        int dash = code.indexOf('-');
        if (dash <= 0) return "****";
        return code.substring(0, dash) + "-****";
    }
}
