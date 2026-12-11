package com.anchorbox.app;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.MediaStore;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Fotoğraf yedeği: telefondaki yeni fotoğraflar (isteğe bağlı videolar) portala, laptoptaki
 * "Telefon Yedekleri/<cihaz>/<yıl-ay>/" klasörüne kopyalanır. Önce "var mı" diye sorulur; aynı dosya iki kez
 * gönderilmez. Telefondan hiçbir şey silinmez. Portaldan indirilen (Anchorbox klasöründeki) dosyalar geri gönderilmez.
 */
final class Backup {
    private static volatile boolean running;
    private static volatile int done, total;
    private static volatile String err = "";

    private static SharedPreferences p(Context c) { return Net.prefs(c); }

    static boolean permitted(Context c) {
        if (Build.VERSION.SDK_INT >= 33) {
            boolean img = c.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                || (Build.VERSION.SDK_INT >= 34 && c.checkSelfPermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED);
            return img;
        }
        return c.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    static String[] perms(boolean video) {
        if (Build.VERSION.SDK_INT >= 33) return video ? new String[]{Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO} : new String[]{Manifest.permission.READ_MEDIA_IMAGES};
        return new String[]{Manifest.permission.READ_EXTERNAL_STORAGE};
    }

    /** mode: new = bundan sonrakiler, 30 = son 30 gün, all = hepsi */
    static void set(Context c, boolean on, String mode) {
        SharedPreferences.Editor e = p(c).edit().putBoolean("bk_on", on);
        if (on) {
            long now = System.currentTimeMillis() / 1000;
            e.putLong("bk_since", "all".equals(mode) ? 0 : "30".equals(mode) ? now - 30L * 86400 : now);
        }
        e.apply();
        err = "";
    }

    static String state(Context c) {
        try {
            SharedPreferences s = p(c);
            return new JSONObject().put("on", s.getBoolean("bk_on", false)).put("video", s.getBoolean("bk_video", false))
                .put("running", running).put("done", done).put("total", total).put("count", s.getInt("bk_count", 0))
                .put("last", s.getLong("bk_last", 0)).put("err", err).put("perm", permitted(c))
                .put("folder", Net.L("Telefon Yedekleri", "Phone Backups")).toString();
        } catch (Exception e) { return "{}"; }
    }

    /** Açıksa ve çalışmıyorsa arka planda bir tur yedek alır. */
    static void kick(Context c) {
        final Context app = c.getApplicationContext();
        if (running || !p(app).getBoolean("bk_on", false) || Net.base(app).isEmpty()) return;
        if (!permitted(app)) { err = Net.L("Fotoğraflara erişim izni yok; Şimdi yedekle'ye dokunup izin ver", "No photo access; tap Back up now and allow it"); return; }
        running = true;
        new Thread(() -> {
            PowerManager.WakeLock wl = ((PowerManager) app.getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anchorbox:yedek");
            wl.acquire(60 * 60 * 1000L);
            try { run(app); } finally { running = false; if (wl.isHeld()) wl.release(); }
        }, "yedek").start();
    }

    private static final class Item { Uri uri; String name; long size, added, taken; }

    private static void run(Context c) {
        err = "";
        done = 0;
        total = 0;
        long since = p(c).getLong("bk_since", System.currentTimeMillis() / 1000);
        List<Item> items = new ArrayList<>();
        collect(c, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, since, items);
        if (p(c).getBoolean("bk_video", false)) collect(c, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, since, items);
        items.sort((a, b) -> Long.compare(a.added, b.added));
        total = items.size();
        String base = Net.base(c), key = Net.key(c), dev;
        try { dev = URLEncoder.encode(Net.name(c), "UTF-8"); } catch (Exception e) { dev = "Android"; }
        SimpleDateFormat ym = new SimpleDateFormat("yyyy-MM", Locale.US);
        long maxAdded = since;
        for (Item it : items) {
            try {
                String q = base + "/api/yedek?k=" + key + "&n=" + dev + "&f=" + URLEncoder.encode(it.name, "UTF-8")
                    + "&d=" + ym.format(new Date(it.taken > 0 ? it.taken : it.added * 1000)) + "&s=" + it.size + "&m=" + it.taken;
                HttpURLConnection g = Net.open(q, "GET", 10000);
                int code = g.getResponseCode();
                String body = Net.read(code >= 400 ? g.getErrorStream() : g.getInputStream());
                g.disconnect();
                if (code == 403) { err = Net.L("Portal yedeğe izin vermiyor (şifre ya da yükleme kapalı)", "The portal refused the backup (password or uploads off)"); break; }
                if (code != 200) throw new Exception("HTTP " + code);
                if (!new JSONObject(body).optBoolean("have")) {
                    HttpURLConnection h = Net.open(q, "POST", 120000);
                    h.setDoOutput(true);
                    h.setFixedLengthStreamingMode(it.size);
                    h.setRequestProperty("Content-Type", "application/octet-stream");
                    try (InputStream in = c.getContentResolver().openInputStream(it.uri); OutputStream o = h.getOutputStream()) {
                        byte[] b = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(b)) > 0) o.write(b, 0, n);
                    }
                    int pc = h.getResponseCode();
                    h.disconnect();
                    if (pc == 507) { err = Net.L("Laptopta yer kalmadı; yedek durdu", "The laptop is out of space; backup stopped"); break; }
                    if (pc != 200) throw new Exception("HTTP " + pc);
                    p(c).edit().putInt("bk_count", p(c).getInt("bk_count", 0) + 1).apply();
                }
                done++;
                maxAdded = Math.max(maxAdded, it.added);
                p(c).edit().putLong("bk_since", maxAdded).putLong("bk_last", System.currentTimeMillis()).apply();
            } catch (Exception e) {
                err = Net.L("Bağlantı kesildi; sonra kaldığı yerden sürer", "Connection lost; it will resume later");
                break;
            }
        }
        if (err.isEmpty()) p(c).edit().putLong("bk_last", System.currentTimeMillis()).apply();
    }

    private static void collect(Context c, Uri coll, long since, List<Item> out) {
        boolean q = Build.VERSION.SDK_INT >= 29;
        String[] proj = {MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_ADDED, "datetaken", q ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA};
        try (Cursor cur = c.getContentResolver().query(coll, proj, MediaStore.MediaColumns.DATE_ADDED + ">=?", new String[]{String.valueOf(since)}, MediaStore.MediaColumns.DATE_ADDED + " ASC")) {
            if (cur == null) return;
            while (cur.moveToNext()) {
                String path = cur.getString(5);
                if (path != null && path.contains("Anchorbox")) continue; // portaldan inenler geri gönderilmez
                Item it = new Item();
                it.uri = ContentUris.withAppendedId(coll, cur.getLong(0));
                it.name = cur.getString(1);
                it.size = cur.getLong(2);
                it.added = cur.getLong(3);
                it.taken = cur.getLong(4);
                if (it.name == null || it.size <= 0) continue;
                out.add(it);
            }
        } catch (Exception ignored) { }
    }
}
