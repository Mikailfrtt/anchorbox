package com.anchorbox.app;

import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.CookieManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Arka plan bağlantısı: portalın Aktar olaylarını dinler. Uygulama kapalı ya da ekran kilitliyken gelen
 * dosyalar için bildirim gösterir; kabul edilen dosyaları telefona (Galeri / İndirilenler) kaydeder;
 * Paylaş menüsünden gönderilenleri, alıcı kabul edince yükler (kopan yükleme kaldığı yerden sürer).
 */
public class PortalService extends Service {
    static final String A_START = "baslat", A_STOP = "durdur", A_ACCEPT = "kabul", A_REJECT = "ret", A_MEDIA = "medya";
    static final String CH_LINK = "baglanti", CH_IN = "gelen", CH_XFER = "aktarim", CH_MEDIA = "muzik";
    static final int N_FG = 1, N_MEDIA = 2;

    static volatile PortalService inst;
    static volatile boolean uiVisible;
    static final List<JSONObject> devs = new ArrayList<>();
    static volatile Runnable devsListener;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, JSONObject> trs = new HashMap<>();
    private final Set<String> notified = new HashSet<>(), uploading = new HashSet<>();
    private final Map<String, List<File>> outFiles = new HashMap<>();
    private volatile boolean running;
    private volatile boolean connected;
    private Thread sse;
    private HttpURLConnection sseConn;
    private WifiManager.WifiLock wifiLock;
    private PowerManager.WakeLock wakeLock, mediaLock;
    private MediaSession session;
    private boolean mPlaying;
    private String mTitle = "", mSub = "";

    static void start(Context c) {
        Intent i = new Intent(c, PortalService.class).setAction(A_START);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        inst = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH_LINK, Net.L("Portal bağlantısı", "Portal connection"), NotificationManager.IMPORTANCE_MIN));
            NotificationChannel in = new NotificationChannel(CH_IN, Net.L("Gelen dosya ve mesajlar", "Incoming files and messages"), NotificationManager.IMPORTANCE_HIGH);
            in.enableVibration(true);
            nm.createNotificationChannel(in);
            nm.createNotificationChannel(new NotificationChannel(CH_XFER, Net.L("Aktarım ilerlemesi", "Transfer progress"), NotificationManager.IMPORTANCE_LOW));
            NotificationChannel mu = new NotificationChannel(CH_MEDIA, Net.L("Müzik", "Music"), NotificationManager.IMPORTANCE_LOW);
            mu.setShowBadge(false);
            nm.createNotificationChannel(mu);
        }
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "anchorbox:wifi");
            wifiLock.setReferenceCounted(false);
        }
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anchorbox:aktar");
        wakeLock.setReferenceCounted(false);
        mediaLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anchorbox:muzik");
        mediaLock.setReferenceCounted(false);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? A_START : String.valueOf(intent.getAction());
        startFg();
        if (A_STOP.equals(a)) { stopSelf(); return START_NOT_STICKY; }
        if (A_MEDIA.equals(a)) { sendCmd(intent.getStringExtra("cmd")); return START_STICKY; }
        if (A_ACCEPT.equals(a) || A_REJECT.equals(a)) {
            String id = intent.getStringExtra("id");
            boolean ok = A_ACCEPT.equals(a);
            getSystemService(NotificationManager.class).cancel(id.hashCode());
            new Thread(() -> answer(id, ok)).start();
        }
        if (!running) {
            running = true;
            new Thread(() -> { while (running) { sleep(30 * 60 * 1000L); if (running && connected) Backup.kick(this); } }, "yedek-zamanlayici").start();
            if (wifiLock != null) wifiLock.acquire();
            sse = new Thread(this::loop, "gp-sse");
            sse.start();
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        running = false;
        inst = null;
        try { if (sseConn != null) sseConn.disconnect(); } catch (Exception ignored) { }
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        if (wakeLock.isHeld()) wakeLock.release();
        if (mediaLock.isHeld()) mediaLock.release();
        if (session != null) session.release();
        getSystemService(NotificationManager.class).cancel(N_MEDIA);
        super.onDestroy();
    }

    private void startFg() {
        Notification n = fgNote();
        if (Build.VERSION.SDK_INT >= 29) {
            int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
            if (mPlaying) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            try { startForeground(N_FG, n, type); }
            catch (Exception e) { startForeground(N_FG, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); }
        } else startForeground(N_FG, n);
    }

    // ---------- Müzik: arka planda çalma, bildirim ve kilit ekranı denetimi ----------

    static void media(boolean playing, String title, String sub) {
        PortalService s = inst;
        if (s != null) s.main.post(() -> s.setMedia(playing, title, sub));
    }

    private void sendCmd(String cmd) {
        MainActivity a = MainActivity.inst;
        if (a != null && cmd != null) a.mediaCmd(cmd);
    }

    private void setMedia(boolean playing, String title, String sub) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        boolean was = mPlaying;
        if (title == null || title.isEmpty()) {         // çalar kapatıldı
            mPlaying = false;
            if (session != null) session.setActive(false);
            nm.cancel(N_MEDIA);
            if (mediaLock.isHeld()) mediaLock.release();
            if (was) startFg();
            return;
        }
        mPlaying = playing; mTitle = title; mSub = sub == null ? "" : sub;
        if (session == null) {
            session = new MediaSession(this, "anchorbox");
            session.setCallback(new MediaSession.Callback() {
                @Override public void onPlay() { sendCmd("play"); }
                @Override public void onPause() { sendCmd("pause"); }
                @Override public void onSkipToNext() { sendCmd("next"); }
                @Override public void onSkipToPrevious() { sendCmd("prev"); }
                @Override public void onStop() { sendCmd("stop"); }
            });
        }
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, mTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, mSub)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, mSub).build());
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP)
            .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f).build());
        session.setActive(true);
        Notification n = builder(CH_MEDIA)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(mTitle)
            .setContentText(mSub)
            .setContentIntent(openApp("#/muzik"))
            .setDeleteIntent(mediaPI("stop", 13))
            .setOngoing(playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, Net.L("Önceki", "Previous"), mediaPI("prev", 10)).build())
            .addAction(new Notification.Action.Builder(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? Net.L("Durdur", "Pause") : Net.L("Çal", "Play"), mediaPI(playing ? "pause" : "play", 11)).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, Net.L("Sonraki", "Next"), mediaPI("next", 12)).build())
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
            .build();
        nm.notify(N_MEDIA, n);
        if (playing) mediaLock.acquire(4 * 3600 * 1000L); else if (mediaLock.isHeld()) mediaLock.release();
        if (playing != was) startFg();   // çalarken hizmet "medya oynatma" türüne de girer: sistem arka planda kapatmaz
    }

    private PendingIntent mediaPI(String cmd, int req) {
        return PendingIntent.getService(this, req, new Intent(this, PortalService.class).setAction(A_MEDIA).putExtra("cmd", cmd),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification fgNote() {
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, PortalService.class).setAction(A_STOP), PendingIntent.FLAG_IMMUTABLE);
        return builder(CH_LINK)
            .setContentTitle(connected ? Net.L("Anchorbox'na bağlı", "Connected to Anchorbox") : Net.L("Anchorbox'na bağlanıyor…", "Connecting to Anchorbox…"))
            .setContentText(connected ? Net.L("Telefona dosya gönderilebilir; kilitliyken de bildirim gelir.", "Files can be sent to this phone; you get notified even when it's locked.") : Net.L("Laptopla aynı ağda olduğunda bağlanır.", "Connects when on the same network as the laptop."))
            .setContentIntent(openApp("#/aktar"))
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, Net.L("Kapat", "Turn off"), stop).build())
            .build();
    }

    private Notification.Builder builder(String ch) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.stat_sys_download_done).setColor(0xFFE0B45A);
    }

    PendingIntent openApp(String hash) {
        Intent i = new Intent(this, MainActivity.class).putExtra("hash", hash).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, hash.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void setConnected(boolean c) {
        if (connected == c) return;
        connected = c;
        getSystemService(NotificationManager.class).notify(N_FG, fgNote());
    }

    // ---------- Olay akışı (Server-Sent Events) ----------

    private void loop() {
        int wait = 2000;
        while (running) {
            String base = Net.base(this);
            if (base.isEmpty()) { sleep(5000); continue; }
            try {
                String u = base + "/api/aktar/events?k=" + Net.key(this) + "&n=" + URLEncoder.encode(Net.name(this), "UTF-8") + "&t=mobile";
                HttpURLConnection c = Net.open(u, "GET", 60000); // sunucu 20 sn'de bir canlılık satırı yollar
                sseConn = c;
                if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
                setConnected(true);
                wait = 2000;
                BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                String line, ev = null;
                StringBuilder data = new StringBuilder();
                while (running && (line = r.readLine()) != null) {
                    if (line.isEmpty()) {
                        if (ev != null && data.length() > 0) handle(ev, data.toString());
                        ev = null;
                        data.setLength(0);
                    } else if (line.startsWith("event:")) ev = line.substring(6).trim();
                    else if (line.startsWith("data:")) data.append(line.substring(5).trim());
                }
            } catch (Exception ignored) { }
            setConnected(false);
            if (!running) break;
            sleep(wait);
            wait = Math.min(wait * 2, 30000);
            if (wait >= 16000 && !Net.isPortal(Net.base(this), 1500)) { // laptopun adresi değişmiş olabilir
                String b = Net.discover(this);
                if (b != null) Net.setBase(this, b);
            }
        }
    }

    private static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }

    private void handle(String ev, String data) {
        try {
            switch (ev) {
                case "hello": {
                    JSONObject h = new JSONObject(data);
                    setDevs(h.optJSONArray("devs"));
                    JSONArray a = h.optJSONArray("trs");
                    for (int i = 0; a != null && i < a.length(); i++) process(a.getJSONObject(i), false);
                    break;
                }
                case "devs": setDevs(new JSONArray(data)); break;
                case "offer": process(new JSONObject(data), true); break;
                case "tr": process(new JSONObject(data), false); break;
                case "anons": {
                    JSONObject a = new JSONObject(data);
                    Alarms.notify(this, (int) (a.optLong("id") & 0x7fffffff), Net.L("Anons", "Announcement"), a.optString("text"), "#/gemi/anons");
                    break;
                }
                case "vm": {
                    JSONObject v = new JSONObject(data);
                    String to = v.optString("to"), me = Net.name(this), from = v.optString("from");
                    if (from.equals(me)) break;
                    if (to.isEmpty() || to.equalsIgnoreCase(me) || to.equalsIgnoreCase(Net.prefs(this).getString("tzname", "")))
                        Alarms.notify(this, v.optString("id").hashCode(), from + Net.L(" sesli mesaj bıraktı", " left a voice message"),
                            (to.isEmpty() ? Net.L("Kanala · ", "To the channel · ") : "") + Math.round(v.optDouble("secs")) + Net.L(" sn · dinlemek için dokun", " s · tap to listen"), "#/telsiz");
                    break;
                }
                case "gemi": {
                    JSONObject g = new JSONObject(data);
                    int d = g.optInt("delta");
                    String amt = (Math.abs(d) % 60 == 0 ? (Math.abs(d) / 60) + Net.L(" saat", " h") : Math.abs(d) + Net.L(" dakika", " min")) + (d > 0 ? Net.L(" ileri", " forward") : Net.L(" geri", " back"));
                    if ("clock.add".equals(g.optString("t"))) {
                        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("d MMM HH:mm", java.util.Locale.getDefault());
                        Alarms.notify(this, 77001, Net.L("Saat değişimi: ", "Clock change: ") + amt, f.format(new java.util.Date(g.optLong("at") * 1000)) + Net.L(" (telefon saatiyle)", " (phone time)") + (g.optString("note").isEmpty() ? "" : " · " + g.optString("note")), "#/gemi/saat");
                    } else if ("clock.done".equals(g.optString("t"))) {
                        Alarms.notify(this, 77002, Net.L("Gemi saati ", "Ship time set ") + amt + Net.L(" alındı", ""), Net.L("Telefonunun saatini de ayarlamayı unutma", "Remember to adjust your phone's clock"), "#/gemi/saat");
                    }
                    break;
                }
            }
        } catch (Exception ignored) { }
    }

    private void setDevs(JSONArray a) {
        synchronized (devs) {
            devs.clear();
            for (int i = 0; a != null && i < a.length(); i++) devs.add(a.optJSONObject(i));
        }
        Runnable l = devsListener;
        if (l != null) main.post(l);
    }

    private synchronized void process(JSONObject t, boolean isOffer) {
        String id = t.optString("id");
        trs.put(id, t);
        if ("in".equals(t.optString("role"))) {
            JSONObject my = t.optJSONObject("my");
            if (my == null || my.optBoolean("hidden")) return;
            String st = my.optString("state");
            JSONArray files = t.optJSONArray("files");
            int n = files == null ? 0 : files.length();
            if ("bekliyor".equals(st) && n > 0) {
                if (!uiVisible && notified.add(id)) notifyOffer(t, n);
            } else {
                getSystemService(NotificationManager.class).cancel(id.hashCode()); // başka yerden cevaplandı
                if (n == 0 && "bitti".equals(st) && isOffer && !uiVisible && notified.add(id)) notifyText(t);
                if (my.has("token") && n > 0 && !t.optBoolean("laptop")) saveDone(t, my.optString("token"));
            }
        } else if ("out".equals(t.optString("role")) && outFiles.containsKey(id) && !uploading.contains(id)) {
            JSONArray rc = t.optJSONArray("recv");
            String state = t.optString("state");
            if ("iptal".equals(state) || "hata".equals(state)) { dropOut(id); return; }
            for (int i = 0; rc != null && i < rc.length(); i++) {
                String s = rc.optJSONObject(i).optString("state");
                if (s.equals("kabul") || s.equals("gonderiliyor") || s.equals("bitti")) {
                    uploading.add(id);
                    new Thread(() -> upload(id), "gp-yukle").start();
                    break;
                }
            }
        }
    }

    private void notifyOffer(JSONObject t, int n) {
        String id = t.optString("id");
        long total = 0;
        JSONArray f = t.optJSONArray("files");
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < n; i++) {
            JSONObject x = f.optJSONObject(i);
            total += x.optLong("size");
            if (i < 3) names.append(i > 0 ? ", " : "").append(x.optString("name"));
        }
        if (n > 3) names.append(Net.L(" ve " + (n - 3) + " dosya daha", " and " + (n - 3) + " more"));
        PendingIntent ok = PendingIntent.getService(this, ("k" + id).hashCode(), new Intent(this, PortalService.class).setAction(A_ACCEPT).putExtra("id", id), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent no = PendingIntent.getService(this, ("r" + id).hashCode(), new Intent(this, PortalService.class).setAction(A_REJECT).putExtra("id", id), PendingIntent.FLAG_IMMUTABLE);
        Notification nt = builder(CH_IN)
            .setContentTitle(Net.L(t.optString("from_name") + " " + n + " dosya göndermek istiyor", t.optString("from_name") + " wants to send " + n + (n == 1 ? " file" : " files")))
            .setContentText(size(total) + " · " + names)
            .setStyle(new Notification.BigTextStyle().bigText(size(total) + "\n" + names))
            .setContentIntent(openApp("#/aktar"))
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH)
            .setDefaults(Notification.DEFAULT_ALL)
            .addAction(new Notification.Action.Builder(null, Net.L("Reddet", "Decline"), no).build())
            .addAction(new Notification.Action.Builder(null, Net.L("Kabul et", "Accept"), ok).build())
            .build();
        getSystemService(NotificationManager.class).notify(id.hashCode(), nt);
    }

    private void notifyText(JSONObject t) {
        String text = t.optString("text");
        Notification nt = builder(CH_IN)
            .setContentTitle(t.optString("from_name") + Net.L(" mesaj gönderdi", " sent a message"))
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(openApp("#/aktar"))
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH)
            .setDefaults(Notification.DEFAULT_ALL)
            .build();
        getSystemService(NotificationManager.class).notify(t.optString("id").hashCode(), nt);
    }

    private void answer(String id, boolean accept) {
        try {
            JSONObject body = new JSONObject().put("k", Net.key(this)).put("id", id).put("accept", accept);
            JSONObject v = Net.postJson(Net.base(this) + "/api/aktar/answer", body);
            process(v, false);
        } catch (Exception e) {
            toast(Net.L("Cevap gönderilemedi: ", "Could not answer: ") + e.getMessage());
        }
    }

    // ---------- Gelen dosyaları telefona kaydetme ----------

    /** Tamamlanan her dosya bir kez indirilir: foto → Resimler, video → Filmler, ses → Müzik, diğer → İndirilenler (Anchorbox klasörü). */
    private void saveDone(JSONObject t, String token) {
        JSONArray files = t.optJSONArray("files");
        Set<String> done = new HashSet<>(Net.prefs(this).getStringSet("indirilen", new HashSet<>()));
        boolean changed = false;
        for (int i = 0; files != null && i < files.length(); i++) {
            JSONObject f = files.optJSONObject(i);
            String k = t.optString("id") + ":" + i;
            if (!f.optBoolean("done") || done.contains(k)) continue;
            String url = Net.base(this) + "/api/aktar/dl?id=" + t.optString("id") + "&f=" + i + "&t=" + token;
            if (download(url, f.optString("name"), f.optString("type"))) { done.add(k); changed = true; }
        }
        if (changed) {
            if (done.size() > 2000) done.clear();
            Net.prefs(this).edit().putStringSet("indirilen", done).apply();
        }
    }

    static String dirFor(String name, String type) {
        String t = type == null ? "" : type;
        String n = name.toLowerCase();
        if (t.startsWith("image/") || n.matches(".*\\.(jpe?g|png|gif|webp|heic|heif)$")) return Environment.DIRECTORY_PICTURES;
        if (t.startsWith("video/") || n.matches(".*\\.(mp4|m4v|mkv|mov|webm|avi)$")) return Environment.DIRECTORY_MOVIES;
        if (t.startsWith("audio/") || n.matches(".*\\.(mp3|m4a|aac|flac|wav|ogg|opus)$")) return Environment.DIRECTORY_MUSIC;
        return Environment.DIRECTORY_DOWNLOADS;
    }

    boolean download(String url, String name, String type) {
        try {
            String base = name.contains("/") ? name.substring(name.lastIndexOf('/') + 1) : name;
            base = base.replaceAll("[\\\\/:*?\"<>|]", "_");
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String ck = CookieManager.getInstance().getCookie(url);
            if (ck != null) r.addRequestHeader("Cookie", ck);
            r.setTitle(base);
            r.setDescription("Anchorbox");
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(dirFor(base, type), "Anchorbox/" + base);
            if (Build.VERSION.SDK_INT < 29) r.allowScanningByMediaScanner();
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
            return true;
        } catch (Exception e) {
            toast(Net.L("İndirilemedi: ", "Download failed: ") + e.getMessage());
            return false;
        }
    }

    // ---------- Paylaş menüsünden gönderme ----------

    /** Paylaşılan dosyalar (önce uygulama önbelleğine kopyalanmış) ve/veya yazı seçilen cihaza teklif edilir. */
    void share(List<File> files, List<String> names, String text, String to) throws Exception {
        JSONArray fa = new JSONArray();
        for (int i = 0; i < files.size(); i++) fa.put(new JSONObject().put("name", names.get(i)).put("size", files.get(i).length()).put("type", ""));
        JSONObject body = new JSONObject().put("k", Net.key(this)).put("to", new JSONArray().put(to)).put("files", fa).put("text", text == null ? "" : text);
        JSONObject r = Net.postJson(Net.base(this) + "/api/aktar/offer", body);
        String id = r.getString("id");
        if (!files.isEmpty()) synchronized (this) {
            outFiles.put(id, files);
            JSONObject t = trs.get(id);
            if (t != null) process(t, false);
        }
    }

    private synchronized void dropOut(String id) {
        List<File> fs = outFiles.remove(id);
        if (fs != null) for (File f : fs) f.delete();
        getSystemService(NotificationManager.class).cancel(("u" + id).hashCode());
    }

    private void upload(String id) {
        List<File> files;
        synchronized (this) { files = outFiles.get(id); }
        if (files == null) return;
        wakeLock.acquire(6 * 3600 * 1000L);
        NotificationManager nm = getSystemService(NotificationManager.class);
        int nid = ("u" + id).hashCode();
        long total = 0, before = 0;
        for (File f : files) total += f.length();
        try {
            for (int i = 0; i < files.size(); i++) {
                File f = files.get(i);
                for (int tries = 0; ; tries++) {
                    try {
                        JSONObject st = Net.getJsonKey(Net.base(this) + "/api/aktar/up?id=" + id + "&f=" + i, Net.key(this));
                        if (st.optBoolean("done")) break;
                        put(id, i, f, st.optLong("got"), before, total, nm, nid);
                        break;
                    } catch (Exception e) {
                        if (tries >= 10) throw e;
                        sleep(Math.min(30000, 2000L * (tries + 1)));
                    }
                }
                before += f.length();
            }
            nm.cancel(nid);
            dropOut(id);
        } catch (Exception e) {
            nm.notify(nid, builder(CH_XFER).setContentTitle(Net.L("Gönderim durdu", "Sending stopped")).setContentText(String.valueOf(e.getMessage())).setAutoCancel(true).build());
        } finally {
            synchronized (this) { uploading.remove(id); }
            if (wakeLock.isHeld()) wakeLock.release();
        }
    }

    private void put(String id, int i, File f, long off, long before, long total, NotificationManager nm, int nid) throws Exception {
        HttpURLConnection c = Net.open(Net.base(this) + "/api/aktar/up?id=" + id + "&f=" + i + "&off=" + off, "PUT", 60000);
        try {
            c.setDoOutput(true);
            c.setRequestProperty("X-Gp-Key", Net.key(this));
            c.setFixedLengthStreamingMode(f.length() - off);
            byte[] buf = new byte[256 * 1024];
            long sent = off, lastNote = 0;
            try (InputStream in = new FileInputStream(f); OutputStream o = c.getOutputStream()) {
                long skip = off;
                while (skip > 0) { long s = in.skip(skip); if (s <= 0) break; skip -= s; }
                int n;
                while ((n = in.read(buf)) > 0) {
                    o.write(buf, 0, n);
                    sent += n;
                    long now = System.currentTimeMillis();
                    if (now - lastNote > 700) {
                        lastNote = now;
                        int pct = (int) (100 * (before + sent) / Math.max(1, total));
                        nm.notify(nid, builder(CH_XFER).setContentTitle(Net.L("Gönderiliyor", "Sending")).setContentText(f.getName() + " · %" + pct)
                            .setProgress(100, pct, false).setOngoing(true).setOnlyAlertOnce(true).build());
                    }
                }
            }
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
        } finally { c.disconnect(); }
    }

    // ---------- yardımcılar ----------

    void toast(String m) { main.post(() -> android.widget.Toast.makeText(this, m, android.widget.Toast.LENGTH_LONG).show()); }

    static String size(long b) {
        if (b >= 1L << 30) return String.format("%.1f GB", b / 1073741824.0);
        if (b >= 1L << 20) return String.format("%.1f MB", b / 1048576.0);
        if (b >= 1024) return (b >> 10) + " KB";
        return b + " B";
    }
}
