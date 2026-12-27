package com.grapescript.hub;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Вход в GitHub по Device Flow (RFC 8628).
 *
 * Почему именно device flow:
 *   • не нужен client_secret — его пришлось бы вшивать в APK, а это утечка;
 *   • не нужен redirect URI и кастомная схема, которую могут перехватить;
 *   • пользователь подтверждает код на github.com в любом браузере.
 *
 * Токен шифруется AES-GCM ключом из Android Keystore (ключ не покидает
 * защищённое хранилище устройства) и лежит только в приватных prefs приложения.
 * В репозиторий, APK и логи он не попадает.
 */
final class GitHubAuth {

    private static final String KEY_ALIAS = "gsp_gh_token_key";
    private static final String K_CLIENT_ID = "gh_client_id";
    private static final String K_TOKEN = "gh_token_enc";
    private static final String K_LOGIN = "gh_login";
    private static final String K_SCOPE = "gh_scope_private";

    private static final String DEVICE_CODE_URL = "https://github.com/login/device/code";
    private static final String TOKEN_URL = "https://github.com/login/oauth/access_token";
    private static final String USER_URL = "https://api.github.com/user";

    private GitHubAuth() {}

    // ------------------------------------------------------------- настройки

    static String clientId(Context c) {
        return Prefs.get(c, K_CLIENT_ID, "");
    }

    static void setClientId(Context c, String id) {
        Prefs.put(c, K_CLIENT_ID, id == null ? "" : id.trim());
    }

    static boolean privateAccess(Context c) {
        return "1".equals(Prefs.get(c, K_SCOPE, "0"));
    }

    static void setPrivateAccess(Context c, boolean on) {
        Prefs.put(c, K_SCOPE, on ? "1" : "0");
    }

    static String login(Context c) {
        return Prefs.get(c, K_LOGIN, "");
    }

    static boolean connected(Context c) {
        return token(c) != null;
    }

    // ------------------------------------------------------------ device flow

    /** Шаг 1: получаем user_code и device_code. */
    static JSONObject startDeviceFlow(Context c) throws Exception {
        String cid = clientId(c);
        if (cid.isEmpty()) throw new Exception("Не задан client_id OAuth App");
        String scope = privateAccess(c) ? "read:user repo" : "read:user";

        JSONObject body = new JSONObject();
        body.put("client_id", cid);
        body.put("scope", scope);

        JSONObject res = new JSONObject(postJson(DEVICE_CODE_URL, body.toString(), null));
        if (res.has("error")) throw new Exception(res.optString("error_description",
                res.optString("error")));
        return res;
    }

    /**
     * Шаг 2: опрашиваем GitHub, пока пользователь не подтвердит код.
     * Блокирующий вызов — вызывать из фонового потока.
     */
    static String pollForToken(Context c, String deviceCode, int intervalSec, long expiresInSec)
            throws Exception {
        long deadline = System.currentTimeMillis() + expiresInSec * 1000L;
        int interval = Math.max(intervalSec, 5);

        while (System.currentTimeMillis() < deadline) {
            Thread.sleep(interval * 1000L);
            JSONObject body = new JSONObject();
            body.put("client_id", clientId(c));
            body.put("device_code", deviceCode);
            body.put("grant_type", "urn:ietf:params:oauth:grant-type:device_code");

            String raw = postJson(TOKEN_URL, body.toString(), null);
            JSONObject res = new JSONObject(raw);

            if (res.has("access_token")) {
                String token = res.getString("access_token");
                saveToken(c, token);
                String login = whoAmI(token);
                Prefs.put(c, K_LOGIN, login);
                return login;
            }
            String error = res.optString("error", "");
            if ("authorization_pending".equals(error)) continue;
            if ("slow_down".equals(error)) { interval += 5; continue; }
            if ("expired_token".equals(error)) throw new Exception("Код истёк, начните заново");
            if ("access_denied".equals(error)) throw new Exception("Доступ отклонён");
            throw new Exception(res.optString("error_description", error));
        }
        throw new Exception("Время ожидания истекло");
    }

    static String whoAmI(String token) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(USER_URL).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            conn.setRequestProperty("User-Agent", UpdateManager.UA);
            int code = conn.getResponseCode();
            if (code != 200) return "";
            try (InputStream in = conn.getInputStream()) {
                JSONObject o = new JSONObject(read(in));
                return o.optString("login", "");
            }
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------ хранилище

    static void saveToken(Context c, String token) {
        try {
            SecretKey key = keystoreKey();
            byte[] iv = new byte[12];
            new SecureRandom().nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            byte[] enc = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            String packed = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
                    Base64.encodeToString(enc, Base64.NO_WRAP);
            Prefs.put(c, K_TOKEN, packed);
        } catch (Exception e) {
            Prefs.put(c, K_TOKEN, "");
        }
    }

    static String token(Context c) {
        String packed = Prefs.get(c, K_TOKEN, "");
        if (packed == null || packed.isEmpty()) return null;
        try {
            String[] parts = packed.split(":");
            if (parts.length != 2) return null;
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] enc = Base64.decode(parts[1], Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, keystoreKey(), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(enc), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    /** Токен нужен только для запросов к GitHub; остальные хосты его не получают. */
    static String bearerFor(Context c, String url) {
        if (url == null) return null;
        String u = url.toLowerCase();
        if (!u.contains("github.com") && !u.contains("githubusercontent.com")) return null;
        return token(c);
    }

    static void signOut(Context c) {
        Prefs.put(c, K_TOKEN, "");
        Prefs.put(c, K_LOGIN, "");
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
        }
    }

    private static SecretKey keystoreKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    // ---------------------------------------------------------------- HTTP

    private static String postJson(String url, String body, String bearer) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(20000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("User-Agent", UpdateManager.UA);
        if (bearer != null) conn.setRequestProperty("Authorization", "Bearer " + bearer);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
        return in == null ? "{}" : read(in);
    }

    private static String read(InputStream in) throws Exception {
        try (InputStream src = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = src.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
