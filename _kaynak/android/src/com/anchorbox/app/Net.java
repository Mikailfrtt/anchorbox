package com.anchorbox.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Portalı bulma, kimlik ve küçük HTTP yardımcıları. Yalnızca Android'in kendi kütüphaneleri. */
final class Net {
    private Net() {}

    /** Telefonun dili Türkçe değilse yazılar İngilizce. */
    static final boolean TR = "tr".equals(java.util.Locale.getDefault().getLanguage());

    static String L(String tr, String en) { return TR ? tr : en; }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("gp", Context.MODE_PRIVATE); }

    static String base(Context c) { return prefs(c).getString("base", ""); }

    static void setBase(Context c, String b) { prefs(c).edit().putString("base", b).apply(); }

    /** Bu telefonun Aktar kimliği: sayfa (WebView) ve arka plan hizmeti aynı anahtarı kullanır, tek cihaz görünür. */
    static String key(Context c) {
        String k = prefs(c).getString("key", "");
        if (k.length() != 32) {
            byte[] b = new byte[16];
            new SecureRandom().nextBytes(b);
            StringBuilder s = new StringBuilder();
            for (byte x : b) s.append(String.format("%02x", x));
            k = s.toString();
            prefs(c).edit().putString("key", k).apply();
        }
        return k;
    }

    static String name(Context c) {
        String n = prefs(c).getString("name", "");
        if (n.isEmpty()) {
            String m = android.os.Build.MODEL == null ? "" : android.os.Build.MODEL.trim();
            n = m.isEmpty() ? Net.L("Android telefon", "Android phone") : m;
        }
        return n;
    }

    static void setName(Context c, String n) { prefs(c).edit().putString("name", n).apply(); }

    static HttpURLConnection open(String url, String method, int timeout) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(Math.min(timeout, 5000));
        c.setReadTimeout(timeout);
        c.setUseCaches(false);
        try {
            String ck = CookieManager.getInstance().getCookie(url);
            if (ck != null) c.setRequestProperty("Cookie", ck); // portal şifreliyse sayfadaki oturum kullanılır
        } catch (Throwable ignored) { }
        return c;
    }

    static String read(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        return new String(o.toByteArray(), StandardCharsets.UTF_8);
    }

    static JSONObject getJson(String url, int timeout) throws Exception {
        HttpURLConnection c = open(url, "GET", timeout);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            return new JSONObject(read(c.getInputStream()));
        } finally { c.disconnect(); }
    }

    /** Aktar yükleme durumu gibi cihaz anahtarı isteyen GET'ler. */
    static JSONObject getJsonKey(String url, String key) throws Exception {
        HttpURLConnection c = open(url, "GET", 15000);
        try {
            c.setRequestProperty("X-Gp-Key", key);
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            return new JSONObject(read(c.getInputStream()));
        } finally { c.disconnect(); }
    }

    static JSONObject postJson(String url, JSONObject body) throws Exception {
        HttpURLConnection c = open(url, "POST", 20000);
        try {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(b.length);
            try (OutputStream o = c.getOutputStream()) { o.write(b); }
            int code = c.getResponseCode();
            if (code != 200) {
                String msg = "";
                try { msg = read(c.getErrorStream()).trim(); } catch (Exception ignored) { }
                throw new IOException(msg.isEmpty() ? "HTTP " + code : msg);
            }
            return new JSONObject(read(c.getInputStream()));
        } finally { c.disconnect(); }
    }

    static boolean isPortal(String base, int timeout) {
        try {
            JSONObject j = getJson(base + "/api/info", timeout);
            String n = j.optString("name");
            return "Anchorbox".equals(n) || "Anchorbox".equals(n); // eski adla çalışan portal da bulunur
        } catch (Exception e) { return false; }
    }

    /** Portalı bulur: son çalışan adres → sabit ad (gemiportali.local) → bağlı olunan ağların taranması. */
    static String discover(Context ctx) {
        String saved = base(ctx);
        if (!saved.isEmpty() && isPortal(saved, 1500)) return saved;
        if (isPortal("http://anchorbox.local:8080", 2500)) return "http://anchorbox.local:8080";
        if (isPortal("http://gemiportali.local:8080", 1500)) return "http://gemiportali.local:8080";
        for (int[] ports : new int[][]{{8080}, {8081, 8082, 8083}}) {
            String hit = scan(ports);
            if (hit != null) return hit;
        }
        return null;
    }

    /** Telefonun bağlı olduğu her IPv4 ağında (/24) portalı arar; telefon hotspot ise kendi ağı da taranır. */
    private static String scan(int[] ports) {
        Set<String> prefixes = new LinkedHashSet<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        byte[] b = a.getAddress();
                        prefixes.add((b[0] & 255) + "." + (b[1] & 255) + "." + (b[2] & 255) + ".");
                    }
                }
            }
        } catch (Exception ignored) { }
        if (prefixes.isEmpty()) return null;
        List<String> cand = new ArrayList<>();
        for (String p : prefixes) for (int port : ports) for (int i = 1; i < 255; i++) cand.add("http://" + p + i + ":" + port);
        AtomicReference<String> found = new AtomicReference<>();
        ExecutorService ex = Executors.newFixedThreadPool(48);
        for (String u : cand) ex.execute(() -> { if (found.get() == null && isPortal(u, 900)) found.compareAndSet(null, u); });
        ex.shutdown();
        try { ex.awaitTermination(25, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        ex.shutdownNow();
        return found.get();
    }
}
