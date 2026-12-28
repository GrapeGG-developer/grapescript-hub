package com.grapescript.admin;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * GSP Admin — пульт экосистемы.
 *
 * Внутри — WebView с интерфейсом из assets. Нативная часть даёт то, чего нет в браузере:
 *   • запуск скрытого GSP по явному компоненту (иконки в лаунчере у него нет);
 *   • хранение адреса пульта;
 *   • корректная кнопка «назад».
 *
 * Подписан тем же ключом, что хаб и GSP — иначе GSP не пустит (signature-permission).
 */
public class MainActivity extends Activity {

    private static final String DEFAULT_API = "https://grapescript-control.vercel.app";
    private static final String GSP_PKG = "com.grapescript.gsp";

    private WebView web;
    private SharedPreferences prefs;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("admin", MODE_PRIVATE);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);

        web.setBackgroundColor(0xFF06050C);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("file://")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "Native");

        // первый запуск: адрес пульта по умолчанию, чтобы интерфейс сразу знал куда стучаться
        web.loadUrl("file:///android_asset/index.html");
        setContentView(web);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(window.AdminUI && window.AdminUI.back()) ? 'true' : 'false'", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    /** Мост «нативное ↔ интерфейс». */
    public class Bridge {

        /** Адрес пульта: по умолчанию из настроек, иначе облако. */
        @JavascriptInterface
        public String apiBase() {
            return prefs.getString("api_base", DEFAULT_API);
        }

        @JavascriptInterface
        public void setApiBase(String url) {
            prefs.edit().putString("api_base", url == null ? DEFAULT_API : url).apply();
        }

        /** Открыть скрытый GSP: иконки нет, вход только по компоненту. */
        @JavascriptInterface
        public boolean openGsp() {
            Intent i = new Intent();
            i.setClassName(GSP_PKG, GSP_PKG + ".MainActivity");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivity(i);
                return true;
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "GSP не установлен или подпись не совпала", Toast.LENGTH_LONG).show());
                return false;
            }
        }

        /** Установлен ли GSP на этом телефоне. */
        @JavascriptInterface
        public String gspStatus() {
            try {
                android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(GSP_PKG, 0);
                return "{\"installed\":true,\"version\":\"" + pi.versionName + "\"}";
            } catch (Exception e) {
                return "{\"installed\":false}";
            }
        }
    }
}
