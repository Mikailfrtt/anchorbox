package com.anchorbox.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;

import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * Wi-Fi telsizi: portal (laptop) santraldir. Dinleme ayrı bir iş parçacığında sürekli akıştır ve ekran kilitliyken
 * de çalışır (uygulamanın arka plan hizmeti süreci canlı tutar). Konuşma, düğme basılıyken mikrofondan
 * 100 ms'lik parçalarla gönderilir. "Açık hat"ta mikrofon düğmeye basmadan açık kalır ve hattaki herkes aynı anda
 * konuşabilir: gelen sesler konuşan numarasına göre ayrı kuyruklarda tutulup karıştırılarak çalınır.
 * Ses: 16 kHz tek kanal, G.711 μ-law.
 */
final class Telsiz {
    private static final int RATE = 16000;
    private static volatile String channel = "";
    private static volatile Thread listener;
    private static volatile HttpURLConnection listenConn;
    private static volatile boolean talking;
    private static volatile int talkGen; // her basış yeni oturum: eski iş parçacığı yeni basışa karışmaz
    private static volatile String token = "";
    private static volatile long rxBytes, rxSent;
    private static volatile boolean lineMode; // şu anki konuşma açık hat mı

    // ---------- karıştırıcı: konuşan başına kuyruk, 20 ms'lik dilimlerle toplanıp çalınır ----------
    private static final int SLICE = RATE / 50, PRIME = RATE / 8; // 20 ms dilim, 125 ms ön tampon
    private static final class Q { final ArrayDeque<short[]> parts = new ArrayDeque<>(); short[] cur; int pos, avail; boolean primed; long last; }
    private static final Map<Integer, Q> mix = new HashMap<>();

    private static void enqueue(int id, short[] pcm) {
        synchronized (mix) {
            Q q = mix.get(id);
            if (q == null) { q = new Q(); mix.put(id, q); }
            if (q.avail > RATE * 2) { q.parts.clear(); q.cur = null; q.avail = 0; q.primed = false; } // 2 sn'den fazla birikti: gecikmeyi sıfırla
            q.parts.add(pcm); q.avail += pcm.length; q.last = System.currentTimeMillis();
            if (q.avail >= PRIME) q.primed = true;
        }
    }

    /** Bir dilimi tüm konuşanlardan toplar; kimse yoksa sessizlik. */
    private static void fill(short[] out) {
        int[] acc = new int[out.length];
        synchronized (mix) {
            long now = System.currentTimeMillis();
            for (Iterator<Map.Entry<Integer, Q>> it = mix.entrySet().iterator(); it.hasNext(); ) {
                Q q = it.next().getValue();
                if (!q.primed) { if (q.avail == 0 && now - q.last > 10000) it.remove(); continue; }
                for (int i = 0; i < out.length; i++) {
                    if (q.cur == null || q.pos >= q.cur.length) { q.cur = q.parts.poll(); q.pos = 0; if (q.cur == null) break; }
                    acc[i] += q.cur[q.pos++]; q.avail--;
                }
                if (q.avail <= 0) { q.avail = 0; q.primed = false; } // boşaldı: yeniden ön tamponla
            }
        }
        for (int i = 0; i < out.length; i++) out[i] = (short) Math.max(-32768, Math.min(32767, acc[i]));
    }

    interface Js { void call(String kind, String arg); }
    static volatile Js js;

    static String state() { return listener != null ? channel : ""; }

    private static String q(String s) { try { return URLEncoder.encode(s, "UTF-8"); } catch (Exception e) { return ""; } }

    // ---------- dinleme ----------
    static synchronized void start(Context c, String ch, String name) {
        stop();
        channel = ch;
        final Context app = c.getApplicationContext();
        Thread t = new Thread(() -> listenLoop(app, ch, name), "telsiz-dinle");
        listener = t;
        t.start();
    }

    static synchronized void stop() {
        Thread t = listener;
        listener = null;
        channel = "";
        try { if (listenConn != null) listenConn.disconnect(); } catch (Exception ignored) { }
        if (t != null) t.interrupt();
    }

    private static void listenLoop(Context c, String ch, String name) {
        Thread me = Thread.currentThread();
        int min = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioTrack track = new AudioTrack(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
            new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            Math.max(min, RATE), AudioTrack.MODE_STREAM, 0);
        track.play();
        synchronized (mix) { mix.clear(); }
        Thread player = new Thread(() -> { // AudioTrack.write bekletir: çalma hızını o belirler
            short[] sl = new short[SLICE];
            while (listener == me) { fill(sl); if (track.write(sl, 0, sl.length) < 0) break; }
        }, "telsiz-cal");
        player.start();
        while (listener == me) {
            try {
                HttpURLConnection h = Net.open(Net.base(c) + "/api/telsiz/dinle?k=" + Net.key(c) + "&n=" + q(name) + "&c=" + q(ch), "GET", 15000);
                listenConn = h;
                h.setConnectTimeout(5000);
                h.setReadTimeout(15000); // sunucu 5 sn'de bir yoklama gönderir
                if (h.getResponseCode() != 200) throw new Exception("HTTP " + h.getResponseCode());
                DataInputStream in = new DataInputStream(h.getInputStream());
                byte[] hdr = new byte[5];
                while (listener == me) {
                    in.readFully(hdr);
                    int len = ((hdr[1] & 0xFF) << 24) | ((hdr[2] & 0xFF) << 16) | ((hdr[3] & 0xFF) << 8) | (hdr[4] & 0xFF);
                    if (len < 0 || len > 1 << 20) throw new Exception("bozuk çerçeve");
                    byte[] data = new byte[len];
                    in.readFully(data);
                    if (hdr[0] == 1 || (hdr[0] == 3 && len > 2)) {
                        int off = hdr[0] == 3 ? 2 : 0, id = hdr[0] == 3 ? ((data[0] & 0xFF) << 8) | (data[1] & 0xFF) : 0;
                        short[] pcm = new short[len - off];
                        for (int i = off; i < len; i++) pcm[i - off] = muDec(data[i]);
                        enqueue(id, pcm);
                        rxBytes += pcm.length;
                        long now = System.currentTimeMillis();
                        if (now - rxSent > 400) { rxSent = now; Js jj = js; if (jj != null) jj.call("rx", String.valueOf(rxBytes)); }
                    } else if (hdr[0] == 2) {
                        Js j = js;
                        String ev = new String(data, StandardCharsets.UTF_8);
                        if (j != null && !ev.contains("\"ping\"")) j.call("event", ev);
                    }
                }
            } catch (Exception e) {
                if (listener != me) break;
                try { Thread.sleep(2000); } catch (InterruptedException ie) { break; }
            }
        }
        try { player.join(500); } catch (InterruptedException ignored) { }
        try { track.stop(); track.release(); } catch (Exception ignored) { }
        Js j = js;
        if (j != null && listener == null) j.call("stopped", "");
    }

    // ---------- konuşma ----------
    static synchronized void press(Context c, String ch, String name) { begin(c, ch, name, false); }

    /** Açık hat: aç (true) ya da kapat (false). */
    static synchronized void line(Context c, String ch, String name, boolean on) {
        if (on) begin(c, ch, name, true); else release();
    }

    private static void begin(Context c, String ch, String name, boolean line) {
        if (talking) return;
        talking = true;
        lineMode = line;
        final int gen = ++talkGen;
        final Context app = c.getApplicationContext();
        new Thread(() -> talk(app, ch, name, gen, line), "telsiz-konus").start();
    }

    static synchronized void release() { talking = false; talkGen++; }

    private static boolean live(int gen) { return talking && talkGen == gen; }

    /** Ses testi: hoparlörden kısa bir ton (telefonun sesi açık mı?). */
    static void test() {
        new Thread(() -> {
            int n = RATE / 2;
            short[] pcm = new short[n];
            for (int i = 0; i < n; i++) pcm[i] = (short) (Math.sin(2 * Math.PI * 660 * i / RATE) * 9000 * Math.min(1, (n - i) / 800.0));
            AudioTrack t = new AudioTrack(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
                new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
                n * 2, AudioTrack.MODE_STATIC, 0);
            t.write(pcm, 0, n);
            t.play();
            try { Thread.sleep(700); } catch (InterruptedException ignored) { }
            t.release();
        }, "telsiz-test").start();
    }

    private static void talk(Context c, String ch, String name, int gen, boolean line) {
        String base = Net.base(c);
        AudioRecord rec = null;
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        try {
            JSONObject r = post(base + "/api/telsiz/" + (line ? "hat" : "bas") + "?k=" + Net.key(c) + "&n=" + q(name) + "&c=" + q(ch), null);
            if (r == null) { talking = false; Js j = js; if (j != null) j.call("err", Net.L("Bağlanılamadı", "Couldn't connect")); return; }
            if (r.has("busy")) { talking = false; Js j = js; if (j != null) j.call("busy", r.optString("busy")); return; }
            if (r.has("full")) { talking = false; Js j = js; if (j != null) j.call("err", Net.L("Açık hat dolu", "Open line is full")); return; }
            if (!live(gen)) { post(base + "/api/telsiz/birak?t=" + r.optString("token"), new byte[0]); return; }
            token = r.optString("token");
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
            // yankı ve gürültü önleme (açık hatta hoparlörden gelen ses mikrofona geri dönmesin)
            try { if (AcousticEchoCanceler.isAvailable()) { aec = AcousticEchoCanceler.create(rec.getAudioSessionId()); if (aec != null) aec.setEnabled(true); } } catch (Exception ignored) { }
            try { if (NoiseSuppressor.isAvailable()) { ns = NoiseSuppressor.create(rec.getAudioSessionId()); if (ns != null) ns.setEnabled(true); } } catch (Exception ignored) { }
            rec.startRecording();
            short[] buf = new short[RATE / 10]; // 100 ms
            while (live(gen)) {
                int n = rec.read(buf, 0, buf.length);
                if (n <= 0) continue;
                byte[] mu = new byte[n];
                for (int i = 0; i < n; i++) mu[i] = muEnc(buf[i]);
                post(base + "/api/telsiz/ses?t=" + token, mu);
            }
        } catch (SecurityException se) {
            Js j = js; if (j != null) j.call("err", Net.L("Mikrofon izni yok", "No microphone permission"));
        } catch (Exception e) {
            Js j = js; if (j != null) j.call("err", Net.L("Konuşma gönderilemedi", "Couldn't send audio"));
        } finally {
            if (talkGen == gen) { talking = false; Js j = js; if (j != null) j.call("ended", line ? "hat" : "bas"); }
            if (aec != null) aec.release();
            if (ns != null) ns.release();
            if (rec != null) { try { rec.stop(); } catch (Exception ignored) { } rec.release(); }
            String tk = token;
            if (!tk.isEmpty()) { try { post(base + "/api/telsiz/birak?t=" + tk, new byte[0]); } catch (Exception ignored) { } }
            if (tk.equals(token)) token = "";
        }
    }

    // ---------- sesli mesaj (en fazla 60 sn kaydedilir, sonra tek seferde gönderilir) ----------
    private static volatile boolean vmRec;
    private static volatile java.io.ByteArrayOutputStream vmBuf;
    private static volatile Thread vmThread;

    static synchronized boolean vmStart() {
        if (vmRec || talking) return false;
        vmRec = true;
        final java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
        vmBuf = buf;
        Thread t = new Thread(() -> {
            AudioRecord rec = null;
            try {
                int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
                rec.startRecording();
                short[] s = new short[RATE / 10];
                while (vmRec && buf.size() < RATE * 60) {
                    int n = rec.read(s, 0, s.length);
                    if (n <= 0) continue;
                    byte[] mu = new byte[n];
                    for (int i = 0; i < n; i++) mu[i] = muEnc(s[i]);
                    buf.write(mu, 0, n);
                }
            } catch (SecurityException se) {
                vmRec = false;
                Js j = js; if (j != null) j.call("vmerr", Net.L("Mikrofon izni yok", "No microphone permission"));
            } catch (Exception e) {
                vmRec = false;
                Js j = js; if (j != null) j.call("vmerr", Net.L("Kayıt başlatılamadı", "Couldn't start recording"));
            } finally {
                if (rec != null) { try { rec.stop(); } catch (Exception ignored) { } rec.release(); }
            }
        }, "telsiz-not");
        vmThread = t;
        t.start();
        return true;
    }

    static void vmStop(Context c, boolean send, String to, String ch, String name) {
        vmRec = false;
        final Thread t = vmThread;
        final java.io.ByteArrayOutputStream buf = vmBuf;
        vmBuf = null;
        if (!send || buf == null) return;
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            try { if (t != null) t.join(1500); } catch (InterruptedException ignored) { }
            byte[] b = buf.toByteArray();
            Js j = js;
            if (b.length < RATE / 2) { if (j != null) j.call("vmerr", Net.L("Kayıt çok kısa", "Recording too short")); return; }
            try {
                HttpURLConnection h = Net.open(Net.base(app) + "/api/telsiz/not?k=" + Net.key(app) + "&n=" + q(name) + "&c=" + q(ch) + "&to=" + q(to), "POST", 20000);
                h.setDoOutput(true);
                h.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = h.getOutputStream()) { o.write(b); }
                int code = h.getResponseCode();
                h.disconnect();
                if (j != null) { if (code == 200) j.call("vmsent", String.valueOf(b.length / (RATE / 10) / 10.0)); else j.call("vmerr", Net.L("Gönderilemedi (", "Couldn't send (") + code + ")"); }
            } catch (Exception e) {
                if (j != null) j.call("vmerr", Net.L("Gönderilemedi; portala bağlı mısın?", "Couldn't send; are you connected to the portal?"));
            }
        }, "telsiz-not-gonder").start();
    }

    /** POST: gövde null ise boş JSON yanıtı okunur; 409 → {"busy":ad}. */
    private static JSONObject post(String url, byte[] body) throws Exception {
        HttpURLConnection h = Net.open(url, "POST", 5000); // portal şifreliyse oturum çerezi de gider
        h.setConnectTimeout(3000);
        h.setReadTimeout(5000);
        h.setDoOutput(true);
        byte[] b = body == null ? new byte[0] : body;
        h.setFixedLengthStreamingMode(b.length);
        try (OutputStream o = h.getOutputStream()) { o.write(b); }
        int code = h.getResponseCode();
        InputStream in = code >= 400 ? h.getErrorStream() : h.getInputStream();
        String s = "";
        if (in != null) { java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(); byte[] t = new byte[4096]; int n; while ((n = in.read(t)) > 0) bo.write(t, 0, n); s = new String(bo.toByteArray(), StandardCharsets.UTF_8); in.close(); }
        h.disconnect();
        if (body == null) {
            if (code == 200) return new JSONObject(s.isEmpty() ? "{}" : s);
            if (code == 409) { JSONObject o = s.trim().startsWith("{") ? new JSONObject(s) : new JSONObject(); if (!o.has("busy")) o.put("full", true); return o; }
            return null;
        }
        if (code == 410) talking = false; // konuşma süresi doldu
        return null;
    }

    // ---------- G.711 μ-law ----------
    static byte muEnc(short pcm) {
        int s = pcm, sign = (s >> 8) & 0x80;
        if (sign != 0) s = -s;
        if (s > 32635) s = 32635;
        s += 0x84;
        int exp = 7;
        for (int m = 0x4000; (s & m) == 0 && exp > 0; exp--, m >>= 1) { }
        int mant = (s >> (exp + 3)) & 0x0F;
        return (byte) (~(sign | (exp << 4) | mant));
    }

    static short muDec(byte b) {
        int u = ~b & 0xFF, sign = u & 0x80, exp = (u >> 4) & 7, mant = u & 0x0F;
        int s = (((mant << 3) + 0x84) << exp) - 0x84;
        return (short) (sign != 0 ? -s : s);
    }
}
