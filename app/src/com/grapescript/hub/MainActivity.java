package com.grapescript.hub;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.content.Intent;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.Locale;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * GrapeScript Hub — native shell.
 *
 * The whole UI lives in assets/www and is served through a virtual origin
 * (https://hub.grapescript.local) via shouldInterceptRequest(). That gives the
 * web layer a real, secure origin (localStorage works, no file:// quirks) while
 * every byte still comes from inside the APK — the app is fully offline-capable.
 *
 * All real network traffic (content manifest, update manifest, APK download)
 * goes through NativeBridge on purpose: nothing is loaded by the WebView itself,
 * so third-party code can never phone home.
 */
public class MainActivity extends Activity {

    public static final String ORIGIN_HOST = "hub.grapescript.local";
    public static final String ORIGIN = "https://" + ORIGIN_HOST;
    public static final String ASSET_ROOT = "www";

    private static final String DARK_BG = "#0B0912";

    private WebView web;
    private NativeBridge bridge;
    private final Handler pollHandler = new Handler(Looper.getMainLooper());
    private boolean polling = false;

    /** Каждые 6 секунд проверяем hot.json; при новой uiVersion — перезагрузка UI. */
    private final Runnable poller = new Runnable() {
        @Override
        public void run() {
            if (!HotReload.enabled(MainActivity.this)) { polling = false; return; }
            new Thread(() -> {
                boolean updated = false;
                try { updated = HotReload.check(MainActivity.this); } catch (Exception ignored) {}
                if (updated) {
                    final int v = HotReload.version(MainActivity.this);
                    evalJs("window.HubCB&&HubCB.onHotReload(" + v + ")");
                    runOnUiThread(() -> { if (web != null) web.reload(); });
                }
            }, "hot-poll").start();
            pollHandler.postDelayed(this, 6000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        getWindow().setStatusBarColor(Color.parseColor(DARK_BG));
        getWindow().setNavigationBarColor(Color.parseColor(DARK_BG));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor(DARK_BG));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " GrapeScriptHub/1.0");

        web.setWebViewClient(new HubClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d("HubJS", m.message() + " @" + m.lineNumber());
                return true;
            }
        });

        bridge = new NativeBridge(this, web);
        web.addJavascriptInterface(bridge, "HubNative");

        setContentView(web);
        applyBarTheme(Prefs.getTheme(this));
        web.loadUrl(ORIGIN + "/index.html");
    }

    void applyBarTheme(String mode) {
        boolean light = "light".equals(mode);
        int bg = Color.parseColor(light ? "#F6F4FB" : DARK_BG);
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
        View decor = getWindow().getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (light) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        decor.setSystemUiVisibility(flags);
    }

    void restartPolling() {
        pollHandler.removeCallbacks(poller);
        polling = HotReload.enabled(this);
        if (polling) pollHandler.post(poller);
    }

    void reloadWeb() {
        if (web != null) web.reload();
    }

    @Override
    protected void onResume() {
        super.onResume();
        restartPolling();
    }

    /* ---------------------------------------------------- голос */

    private static final int REQ_SPEECH = 4242;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    void initTts() {
        if (tts != null) return;
        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                try { tts.setLanguage(new Locale("ru", "RU")); } catch (Exception ignored) {}
            }
        });
    }

    void speak(String text) {
        initTts();
        if (tts == null) return;
        // TTS инициализируется асинхронно — ждём готовности до 2 секунд
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            try { tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "gsp"); } catch (Exception ignored) {}
        }, ttsReady ? 0 : 1500);
    }

    void ttsStop() {
        if (tts != null) { try { tts.stop(); } catch (Exception ignored) {} }
    }

    void listen() {
        try {
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU");
            i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Говори — GrapeScript слушает");
            startActivityForResult(i, REQ_SPEECH);
        } catch (Exception e) {
            Toast.makeText(this, "На телефоне нет распознавания речи", Toast.LENGTH_LONG).show();
            evalJs("window.HubCB&&HubCB.onSpeech && HubCB.onSpeech('')");
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_SPEECH) {
            String text = "";
            if (result == RESULT_OK && data != null) {
                ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (r != null && !r.isEmpty()) text = r.get(0);
            }
            String safe = text.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ");
            evalJs("window.HubCB&&HubCB.onSpeech && HubCB.onSpeech('" + safe + "')");
            return;
        }
        super.onActivityResult(req, result, data);
    }

    @Override
    protected void onPause() {
        pollHandler.removeCallbacks(poller);
        polling = false;
        super.onPause();
    }

    void evalJs(String code) {
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript(code, null);
        });
    }

    @Override
    public void onBackPressed() {
        // Let the web layer close modals / pop the view stack first.
        web.evaluateJavascript("window.HubUI ? HubUI.back() : 'false'", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                boolean handled = value != null && value.contains("true");
                if (!handled) MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (tts != null) { try { tts.shutdown(); } catch (Exception ignored) {} tts = null; }
        if (web != null) {
            web.removeJavascriptInterface("HubNative");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** Serves assets/www/* under the virtual origin, blocks everything else. */
    private class HubClient extends WebViewClient {

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            String host = req.getUrl().getHost();
            if (host == null) return blocked();
            if (!ORIGIN_HOST.equalsIgnoreCase(host)) {
                // Внешняя сеть: https отдаём системе (картинки, веса, API, GitHub raw),
                // http блокируем — приложение не ходит по незашифрованным адресам.
                String scheme = req.getUrl().getScheme();
                if ("https".equalsIgnoreCase(scheme)) return null;
                return blocked();
            }
            String path = req.getUrl().getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
            // 1) приоритет — hot-кэш из files/hot (хот-релоад без пересборки APK)
            InputStream hot = HotReload.openLocal(MainActivity.this, path.substring(1));
            if (hot != null) {
                WebResourceResponse r = new WebResourceResponse(mimeFor(path), charsetFor(path), hot);
                Map<String, String> hh = new HashMap<>();
                hh.put("Cache-Control", "no-store");
                r.setResponseHeaders(hh);
                return r;
            }
            // 2) иначе — ассеты из APK
            String asset = ASSET_ROOT + path;
            try {
                InputStream in = getAssets().open(asset);
                return new WebResourceResponse(mimeFor(asset), charsetFor(asset), in);
            } catch (IOException e) {
                Map<String, String> hh = new HashMap<>();
                hh.put("Cache-Control", "no-store");
                return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", hh,
                        new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            String url = req.getUrl().toString();
            if (url.startsWith(ORIGIN)) return false;
            bridge.openUrl(url);   // external links -> real browser
            return true;
        }
    }

    private static WebResourceResponse blocked() {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", h,
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeFor(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".js")) return "application/javascript";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static String charsetFor(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".png") || n.endsWith(".webp")) return null;
        return "utf-8";
    }
}
