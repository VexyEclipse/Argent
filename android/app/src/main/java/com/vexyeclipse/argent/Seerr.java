package com.vexyeclipse.argent;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Jellyseerr, for the page: it sends no CORS headers, so the page can't call it itself.
 * Answers come as "seerrReply" events. Each Argent account's session cookie is kept in the
 * app's own storage and never reaches the page. Only the few pages Argent uses can be
 * asked for. The desktop app's twin is electron/seerr.cjs.
 */
final class Seerr {
    private static final Pattern PAGES = Pattern.compile(
            "/api/v1/(?:status|search|request|auth/(?:me|logout|jellyfin|jellyfin/quickconnect/(?:initiate|check|authenticate))|(?:movie|tv)/\\d{1,10})(?:\\?[^#\\s]{0,600})?");
    private static final Pattern USER = Pattern.compile("[A-Za-z0-9-]{1,64}");
    private static final int TIMEOUT_MS = 20_000;
    /** A series' page with a long cast runs to a few hundred kB. */
    private static final int LONGEST = 8 * 1024 * 1024;

    private static final ExecutorService requests = Executors.newFixedThreadPool(2);

    private Seerr() {}

    static void call(Context context, String requestId, String json) {
        Context app = context.getApplicationContext();
        requests.execute(() -> {
            JSONObject reply = new JSONObject();
            try {
                reply.put("type", "seerrReply").put("requestId", requestId);
                try {
                    send(app, new JSONObject(json), reply);
                    reply.put("ok", true);
                } catch (Exception e) {
                    reply.put("ok", false);
                }
            } catch (JSONException ignored) {
                // never
            }
            MainActivity.sendEvent(reply);
        });
    }

    private static void send(Context context, JSONObject request, JSONObject reply) throws Exception {
        String path = request.getString("path");
        String user = request.getString("userId");
        String method = request.getString("method");
        URL address = new URL(request.getString("address"));
        boolean web = "http".equals(address.getProtocol()) || "https".equals(address.getProtocol());
        if (!web || address.getUserInfo() != null || address.getQuery() != null) throw new IllegalArgumentException("Invalid address");
        if (!PAGES.matcher(path).matches() || !USER.matcher(user).matches() || !("GET".equals(method) || "POST".equals(method))) throw new IllegalArgumentException("Invalid request");

        SharedPreferences cookies = context.getSharedPreferences("seerr", Context.MODE_PRIVATE);
        String base = address.toString().replaceAll("/+$", "");
        String key = user.toLowerCase(Locale.ROOT) + "|" + base;
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        try {
            c.setRequestMethod(method);
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            // A redirect could carry the cookie to another address.
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", "application/json");
            String cookie = cookies.getString(key, null);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            if (request.has("body")) {
                byte[] body = request.getString("body").getBytes(StandardCharsets.UTF_8);
                c.setRequestProperty("Content-Type", "application/json");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                c.getOutputStream().write(body);
            }
            int status = c.getResponseCode();
            String session = sessionCookie(c);
            if (session != null) cookies.edit().putString(key, session).apply();
            else if (path.equals("/api/v1/auth/logout") && status < 300) cookies.edit().remove(key).apply();
            reply.put("status", status).put("body", read(status >= 400 ? c.getErrorStream() : c.getInputStream()));
        } finally {
            c.disconnect();
        }
    }

    /** "connect.sid=…", when the answer sets it. */
    private static String sessionCookie(HttpURLConnection c) {
        for (Map.Entry<String, List<String>> header : c.getHeaderFields().entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(header.getKey())) continue;
            for (String value : header.getValue()) if (value.startsWith("connect.sid=")) return value.split(";", 2)[0];
        }
        return null;
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream body = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            for (int n; (n = body.read(buffer)) > 0; ) {
                if (out.size() + n > LONGEST) throw new IOException("Too long an answer");
                out.write(buffer, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
