package com.grapescript.hub;

import android.content.Context;
import android.content.SharedPreferences;

/** Tiny key/value store for settings and the offline content cache. */
public final class Prefs {

    private static final String FILE = "hub";
    private static final String CONTENT = "cached_content";
    private static final String CONTENT_AT = "cached_content_at";
    private static final String THEME = "theme";
    private static final String CHECKED_AT = "update_checked_at";

    private Prefs() {}

    static SharedPreferences sp(Context c) {
        return c.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String get(Context c, String key, String def) {
        return sp(c).getString(key, def);
    }

    static void put(Context c, String key, String value) {
        sp(c).edit().putString(key, value).apply();
    }

    static String cachedContent(Context c) { return get(c, CONTENT, null); }
    static void setCachedContent(Context c, String json) {
        sp(c).edit().putString(CONTENT, json).putLong(CONTENT_AT, System.currentTimeMillis()).apply();
    }
    static long cachedContentAt(Context c) { return sp(c).getLong(CONTENT_AT, 0L); }

    static String getTheme(Context c) { return get(c, THEME, "aero"); }
    static void setTheme(Context c, String mode) { put(c, THEME, mode); }

    static long updateCheckedAt(Context c) { return sp(c).getLong(CHECKED_AT, 0L); }
    static void setUpdateCheckedAt(Context c) {
        sp(c).edit().putLong(CHECKED_AT, System.currentTimeMillis()).apply();
    }
}
