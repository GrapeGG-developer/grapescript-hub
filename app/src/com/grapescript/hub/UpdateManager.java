package com.grapescript.hub;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** Networking + APK download / integrity check. Framework only. */
public final class UpdateManager {

    public static final String UA = "GrapeScriptHub/1.0 (Android)";

    public interface Progress {
        void onProgress(int percent, long done, long total);
    }

    public interface Cancel {
        boolean isCancelled();
    }

    private UpdateManager() {}

    /** Downloads a small text resource (manifest / content JSON) as UTF-8. */
    public static String fetch(String url, int connectMs, int readMs) throws IOException {
        return fetch(url, connectMs, readMs, null);
    }

    /** То же, но с Bearer-токеном (приватные репозитории GitHub). */
    public static String fetch(String url, int connectMs, int readMs, String bearer)
            throws IOException {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(connectMs);
            c.setReadTimeout(readMs);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept", "application/json, */*");
            if (bearer != null && !bearer.isEmpty()) {
                c.setRequestProperty("Authorization", "Bearer " + bearer);
            }
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toString("UTF-8");
            }
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Универсальный запрос с любым методом. Возвращает {код, тело} даже для 4xx/5xx,
     * чтобы вызывающий код видел 404 и мог сам решить, пробовать ли зеркало.
     */
    public static String[] request(String url, String method, String body,
                                   String bearer, int connectMs, int readMs) throws IOException {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(connectMs);
            c.setReadTimeout(readMs);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept", "application/json, text/plain, */*");
            if (bearer != null && !bearer.isEmpty()) {
                c.setRequestProperty("Authorization", "Bearer " + bearer);
            }
            if (method != null && !"GET".equalsIgnoreCase(method)) {
                c.setRequestMethod(method.toUpperCase());
                if (!"HEAD".equalsIgnoreCase(method)) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    byte[] data = (body == null ? "" : body).getBytes("UTF-8");
                    c.setFixedLengthStreamingMode(data.length);
                    try (java.io.OutputStream out = c.getOutputStream()) {
                        out.write(data);
                    }
                }
            }
            int code = c.getResponseCode();
            InputStream in = (code >= 200 && code < 400) ? c.getInputStream() : c.getErrorStream();
            String text = "";
            if (in != null) {
                try (InputStream src = in) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = src.read(buf)) > 0) out.write(buf, 0, n);
                    text = out.toString("UTF-8");
                }
            }
            return new String[]{String.valueOf(code), text};
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Streams a file to dest, reporting progress. Verifies SHA-256 when provided.
     * Writes to a .part file first so a broken download never replaces a good one.
     */
    public static File download(String url, File dest, String expectedSha256,
                               Progress progress, Cancel cancel) throws IOException {
        File part = new File(dest.getAbsolutePath() + ".part");
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", UA);
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new IOException("HTTP " + code);
            long total = c.getContentLength();
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();

            MessageDigest md;
            try {
                md = MessageDigest.getInstance("SHA-256");
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IOException("SHA-256 недоступен", e);
            }
            long done = 0;
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (cancel != null && cancel.isCancelled()) throw new IOException("cancelled");
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    if (progress != null) {
                        int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        progress.onProgress(pct, done, total);
                    }
                }
                out.flush();
            } catch (Exception e) {
                if (e instanceof IOException) throw (IOException) e;
                throw new IOException(e);
            }

            if (expectedSha256 != null && !expectedSha256.isEmpty()) {
                String actual = toHex(md.digest());
                if (!actual.equalsIgnoreCase(expectedSha256.trim())) {
                    part.delete();
                    throw new IOException("SHA-256 mismatch: " + actual);
                }
            }
            if (dest.exists()) dest.delete();
            if (!part.renameTo(dest)) throw new IOException("cannot finalise download");
            return dest;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    public static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(f)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        return toHex(md.digest());
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            String h = Integer.toHexString(b & 0xff);
            if (h.length() == 1) sb.append('0');
            sb.append(h);
        }
        return sb.toString();
    }
}
