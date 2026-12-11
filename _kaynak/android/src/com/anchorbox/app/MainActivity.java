package com.anchorbox.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Portalı uygulama penceresinde açar. Portal bulunamazsa bekleme ekranı ve çevrimdışı Net.L("İndirdiklerim", "My downloads") gösterilir. */
public class MainActivity extends Activity {
    static final int BG = 0xFF070D18, CARD = 0xFF0F1A2D, GOLD = 0xFFE0B45A, TX = 0xFFEAF0F9, TX2 = 0xFFADBCD2;
    private FrameLayout root;
    private WebView web;
    private LinearLayout panel;
    private View fullView;
    private ValueCallback<Uri[]> fileCb;
    private String pendingHash;
    private volatile boolean searching;
    static volatile MainActivity inst;
    /** Müzik çalıyorsa uygulama arka plana geçince sayfa duraklatılmaz (müzik kesilmesin). */
    private volatile boolean audioOn;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        inst = this;
        Telsiz.js = (kind, arg) -> runOnUiThread(() -> web.evaluateJavascript("window.TZcb&&TZcb(" + jsStr(kind) + "," + jsStr(arg) + ")", null));
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        setupWeb();
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.setBackgroundColor(BG);
        sv.addView(panel);
        root.addView(sv, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        pendingHash = getIntent().getStringExtra("hash");
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2);
        find();
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String h = i.getStringExtra("hash");
        if (h != null && web.getUrl() != null && web.getUrl().startsWith("http")) web.evaluateJavascript("location.hash=" + jsStr(h), null);
        else pendingHash = h;
    }

    @Override protected void onResume() { super.onResume(); PortalService.uiVisible = true; web.onResume(); Backup.kick(this); }

    @Override protected void onPause() { PortalService.uiVisible = false; if (!audioOn) web.onPause(); super.onPause(); }

    @Override protected void onDestroy() {
        if (inst == this) { inst = null; Telsiz.js = null; Telsiz.stop(); }
        if (audioOn) { audioOn = false; PortalService.media(false, "", ""); }
        super.onDestroy();
    }

    /** Bildirimden / kilit ekranından / kulaklık düğmesinden gelen müzik komutu sayfaya iletilir. */
    void mediaCmd(String cmd) {
        runOnUiThread(() -> web.evaluateJavascript("window.GPMedia&&GPMedia(" + jsStr(cmd) + ")", null));
    }

    @Override public void onBackPressed() {
        if (fullView != null) { exitFull(); return; }
        if (panel.getParent() instanceof View && ((View) panel.getParent()).getVisibility() == View.VISIBLE) { super.onBackPressed(); return; }
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); // bağlantı arka planda sürsün
    }

    // ---------- Portalı bulma ----------

    private void find() {
        if (searching) return;
        searching = true;
        showPanel(Net.L("Portal aranıyor…", "Looking for the portal…"), Net.L("Laptoptaki Anchorbox'na bağlanılıyor. Telefon laptopla aynı Wi-Fi'de ya da hotspot'ta olmalı.", "Connecting to Anchorbox on the laptop. The phone must be on the same Wi-Fi or hotspot as the laptop."), false);
        new Thread(() -> {
            String base = Net.discover(this);
            runOnUiThread(() -> {
                searching = false;
                if (base != null) open(base);
                else showPanel(Net.L("Portal bulunamadı", "Portal not found"), Net.L("Laptopta Anchorbox açık mı? Telefon laptopla aynı Wi-Fi'ye ya da hotspot'a bağlı mı?\n\nLaptop yokken indirdiğin filmleri ve dosyaları aşağıdan açabilirsin.", "Is Anchorbox open on the laptop? Is the phone on the same Wi-Fi or hotspot as the laptop?\n\nFilms and files you downloaded can be opened below without the laptop."), true);
            });
        }).start();
    }

    private void open(String base) {
        Net.setBase(this, base);
        hidePanel();
        String h = pendingHash == null ? "" : pendingHash;
        pendingHash = null;
        web.loadUrl(base + "/" + h);
        PortalService.start(this);
    }

    private void showPanel(String title, String msg, boolean actions) {
        panel.removeAllViews();
        int p = dp(24);
        panel.setPadding(p, dp(70), p, p);
        TextView logo = new TextView(this);
        logo.setText("⚓");
        logo.setTextSize(44);
        logo.setTextColor(0xFF1B1405);
        logo.setGravity(Gravity.CENTER);
        GradientDrawable g = new GradientDrawable();
        g.setColor(GOLD);
        g.setCornerRadius(dp(26));
        logo.setBackground(g);
        panel.addView(logo, new LinearLayout.LayoutParams(dp(84), dp(84)));
        panel.addView(text(title, 22, TX, true, dp(20)));
        panel.addView(text(msg, 15, TX2, false, dp(10)));
        if (actions) {
            panel.addView(button(Net.L("Tekrar dene", "Try again"), true, v -> find()));
            panel.addView(button(Net.L("Adresi elle yaz", "Enter address manually"), false, v -> askAddress()));
            panel.addView(button(Net.L("İndirdiklerim (çevrimdışı)", "My downloads (offline)"), false, v -> showOffline()));
        }
        ((View) panel.getParent()).setVisibility(View.VISIBLE);
    }

    private void hidePanel() { ((View) panel.getParent()).setVisibility(View.GONE); }

    private void askAddress() {
        EditText e = new EditText(this);
        e.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        e.setHint(Net.L("örn. 192.168.1.104:8080", "e.g. 192.168.1.104:8080"));
        e.setText(Net.base(this).replace("http://", ""));
        new AlertDialog.Builder(this).setTitle(Net.L("Portal adresi", "Portal address")).setMessage(Net.L("Laptoptaki portalın 'Telefonla bağlan' ekranındaki adres", "The address shown on the laptop's 'Connect phone' screen")).setView(e)
            .setPositiveButton(Net.L("Bağlan", "Connect"), (d, w) -> {
                String s = e.getText().toString().trim();
                if (s.isEmpty()) return;
                if (!s.startsWith("http")) s = "http://" + s;
                if (s.endsWith("/")) s = s.substring(0, s.length() - 1);
                String u = s;
                new Thread(() -> {
                    boolean ok = Net.isPortal(u, 3000);
                    runOnUiThread(() -> { if (ok) open(u); else Toast.makeText(this, Net.L("Bu adreste portal yok", "No portal at this address"), Toast.LENGTH_LONG).show(); });
                }).start();
            }).setNegativeButton(Net.L("Vazgeç", "Cancel"), null).show();
    }

    // ---------- Çevrimdışı: telefona indirilenler ----------

    void showOffline() {
        panel.removeAllViews();
        int p = dp(20);
        panel.setPadding(p, dp(40), p, p);
        panel.addView(text(Net.L("İndirdiklerim", "My downloads"), 22, TX, true, 0));
        panel.addView(text(Net.L("Anchorbox'ndan telefona indirdiğin dosyalar. Laptop yokken de açılır.", "Files you downloaded from Anchorbox. They open without the laptop too."), 14, TX2, false, dp(6)));
        List<Object[]> items = listDownloads();
        if (items.isEmpty()) panel.addView(text(Net.L("Henüz indirilen dosya yok. Portalda bir filmin oynatıcısındaki \"İndir\" düğmesiyle telefona indirebilirsin.", "Nothing downloaded yet. Use the \"Download\" button in a film's player to save it to the phone."), 14, TX2, false, dp(20)));
        for (Object[] it : items) {
            Uri u = (Uri) it[1];
            String mime = (String) it[2];
            Button bt = button((String) it[0], false, v -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                catch (ActivityNotFoundException e) { Toast.makeText(this, Net.L("Bu dosyayı açacak uygulama yok", "No app can open this file"), Toast.LENGTH_LONG).show(); }
            });
            bt.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            panel.addView(bt);
        }
        panel.addView(button(Net.L("Portala dön", "Back to portal"), true, v -> find()));
        ((View) panel.getParent()).setVisibility(View.VISIBLE);
    }

    /** [ad, uri, mime] — Android 10+ MediaStore'dan, öncesinde klasörlerden. */
    private List<Object[]> listDownloads() {
        List<Object[]> out = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 29) {
            Uri coll = MediaStore.Files.getContentUri("external");
            String[] proj = {MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.MIME_TYPE};
            try (Cursor c = getContentResolver().query(coll, proj, MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?", new String[]{"%Anchorbox%"},
                MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
                while (c != null && c.moveToNext())
                    out.add(new Object[]{c.getString(1), ContentUris.withAppendedId(coll, c.getLong(0)), c.getString(2) == null ? "*/*" : c.getString(2)});
            } catch (Exception ignored) { }
        } else {
            for (String d : Arrays.asList(Environment.DIRECTORY_MOVIES, Environment.DIRECTORY_PICTURES, Environment.DIRECTORY_MUSIC, Environment.DIRECTORY_DOWNLOADS)) {
                File[] fs = new File(Environment.getExternalStoragePublicDirectory(d), "Anchorbox").listFiles();
                if (fs != null) for (File f : fs) out.add(new Object[]{f.getName(), Uri.fromFile(f), "*/*"});
            }
        }
        return out;
    }

    // ---------- WebView ----------

    private void setupWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " AnchorboxApp/" + verName());
        web.addJavascriptInterface(new Bridge(), "GPApp");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String sc = u.getScheme() == null ? "" : u.getScheme();
                String base = Net.base(MainActivity.this);
                if ((sc.equals("http") || sc.equals("https")) && u.toString().startsWith(base)) return false;
                try {
                    Intent i = sc.equals("intent") ? Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, u);
                    startActivity(i); // VLC'de aç, dış bağlantılar
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, Net.L("Bunu açacak uygulama yok (VLC kurulu mu?)", "No app can open this (is VLC installed?)"), Toast.LENGTH_LONG).show();
                }
                return true;
            }

            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) find(); // laptop kapandı ya da ağ değişti
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
                String[] acc = p.getAcceptTypes();
                String t = acc.length > 0 && !acc[0].isEmpty() ? acc[0] : "*/*";
                i.setType(t.contains(",") ? "*/*" : t);
                if (t.contains("image") && t.contains("video")) i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"}).setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(Intent.createChooser(i, Net.L("Dosya seç", "Choose file")), 7); } catch (Exception e) { fileCb = null; return false; }
                return true;
            }

            @Override public void onShowCustomView(View view, CustomViewCallback cb) { // tam ekran video
                fullView = view;
                root.addView(view, new FrameLayout.LayoutParams(-1, -1));
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }

            @Override public void onHideCustomView() { exitFull(); }
        });
        web.setDownloadListener((url, ua, disp, mime, len) -> {
            String name = fileName(disp, url);
            PortalService svc = PortalService.inst;
            boolean ok = svc != null ? svc.download(url, name, mime) : false;
            if (svc == null) Toast.makeText(this, Net.L("Bağlantı hazırlanıyor, birazdan tekrar dene", "Connecting, try again in a moment"), Toast.LENGTH_LONG).show();
            else if (ok) Toast.makeText(this, name + Net.L(" telefona indiriliyor (", " is downloading to the phone (") + label(PortalService.dirFor(name, mime)) + ")", Toast.LENGTH_LONG).show();
        });
    }

    private void exitFull() {
        if (fullView == null) return;
        root.removeView(fullView);
        fullView = null;
        getWindow().getDecorView().setSystemUiVisibility(0);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req != 7 || fileCb == null) { super.onActivityResult(req, res, data); return; }
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                out = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) out = new Uri[]{data.getData()};
        }
        fileCb.onReceiveValue(out);
        fileCb = null;
    }

    /** Sayfanın kullandığı köprü: aynı cihaz kimliği, ad, çevrimdışı ekran. */
    class Bridge {
        @JavascriptInterface public String key() { return Net.key(MainActivity.this); }
        @JavascriptInterface public String name() { return Net.name(MainActivity.this); }
        @JavascriptInterface public void setName(String n) { if (n != null && !n.trim().isEmpty()) Net.setName(MainActivity.this, n.trim()); }
        @JavascriptInterface public void offline() { runOnUiThread(MainActivity.this::showOffline); }
        @JavascriptInterface public String version() { return verName(); }
        @JavascriptInterface public int versionCode() { return verCode(); }
        @JavascriptInterface public String lang() { return Net.TR ? "tr" : "en"; }
        /** Wi-Fi telsizi: dinleme arka planda sürer; konuşma düğme basılıyken mikrofondan gider. */
        @JavascriptInterface public void tzStart(String ch, String name) { Net.prefs(MainActivity.this).edit().putString("tzname", name).apply(); Telsiz.start(MainActivity.this, ch, name); }
        @JavascriptInterface public void tzStop() { Telsiz.stop(); }
        @JavascriptInterface public String tzState() { return Telsiz.state(); }
        @JavascriptInterface public void tzPress() {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 3));
                Telsiz.js.call("err", Net.L("Mikrofon izni gerekiyor; izin verip tekrar bas", "Microphone permission needed; allow it and press again"));
                Telsiz.js.call("ended", "bas");
                return;
            }
            String ch = Telsiz.state();
            if (ch.isEmpty()) return;
            Telsiz.press(MainActivity.this, ch, Net.name(MainActivity.this));
        }
        @JavascriptInterface public void tzRelease() { Telsiz.release(); }
        @JavascriptInterface public void tzTest() { Telsiz.test(); }
        @JavascriptInterface public boolean vmStart() {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 3));
                Telsiz.js.call("err", Net.L("Mikrofon izni gerekiyor; izin verip tekrar dokun", "Microphone permission needed; allow it and tap again"));
                return false;
            }
            return Telsiz.vmStart();
        }
        @JavascriptInterface public void vmStop(boolean send, String to, String ch, String name) { Telsiz.vmStop(MainActivity.this, send, to, ch, name); }
        /** Nöbet hatırlatmaları: [{id, at, title, text, repeat}] */
        @JavascriptInterface public void alarms(String json) {
            Alarms.set(MainActivity.this, json);
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !"[]".equals(json))
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 5));
        }
        /** Fotoğraf yedeği */
        @JavascriptInterface public String bkState() { return Backup.state(MainActivity.this); }
        @JavascriptInterface public void bkSet(boolean on, String mode) {
            Backup.set(MainActivity.this, on, mode);
            if (on) bkNow();
        }
        @JavascriptInterface public void bkVideo(boolean on) { Net.prefs(MainActivity.this).edit().putBoolean("bk_video", on).apply(); }
        @JavascriptInterface public void bkNow() {
            if (!Backup.permitted(MainActivity.this)) { runOnUiThread(() -> requestPermissions(Backup.perms(Net.prefs(MainActivity.this).getBoolean("bk_video", false)), 6)); return; }
            Backup.kick(MainActivity.this);
        }
        @JavascriptInterface public void tzLine(boolean on) {
            if (!on) { Telsiz.release(); return; }
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 3));
                Telsiz.js.call("err", Net.L("Mikrofon izni gerekiyor; izin verip tekrar dokun", "Microphone permission needed; allow it and tap again"));
                Telsiz.js.call("ended", "hat");
                return;
            }
            String ch = Telsiz.state();
            if (ch.isEmpty()) { Telsiz.js.call("ended", "hat"); return; }
            Telsiz.line(MainActivity.this, ch, Net.name(MainActivity.this), true);
        }
        /** Sayfadaki müzik çaların durumu: çalıyor mu, parça adı, albüm. Boş ad = çalar kapatıldı. */
        @JavascriptInterface public void media(boolean playing, String title, String sub) {
            audioOn = playing;
            PortalService.media(playing, title, sub);
        }
    }

    // ---------- yardımcılar ----------

    @SuppressWarnings("deprecation")
    int verCode() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; } catch (Exception e) { return 1; } }

    String verName() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "1"; } }

    /** Content-Disposition'dan dosya adı (RFC 5987 filename*=UTF-8''… dahil). */
    static String fileName(String disp, String url) {
        try {
            if (disp != null) {
                int i = disp.toLowerCase().indexOf("filename*=");
                if (i >= 0) {
                    String v = disp.substring(i + 10).split(";")[0].trim();
                    int q = v.indexOf("''");
                    return URLDecoder.decode(q >= 0 ? v.substring(q + 2) : v, "UTF-8");
                }
                i = disp.toLowerCase().indexOf("filename=");
                if (i >= 0) return disp.substring(i + 9).split(";")[0].trim().replace("\"", "");
            }
            String p = Uri.parse(url).getLastPathSegment();
            return p == null ? "dosya" : p;
        } catch (Exception e) { return "dosya"; }
    }

    static String label(String dir) {
        if (Environment.DIRECTORY_PICTURES.equals(dir)) return Net.L("Galeri", "Gallery");
        if (Environment.DIRECTORY_MOVIES.equals(dir)) return Net.L("Galeri / Filmler", "Gallery / Movies");
        if (Environment.DIRECTORY_MUSIC.equals(dir)) return Net.L("Müzik", "Music");
        return Net.L("İndirilenler", "Downloads");
    }

    static String jsStr(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(String s, int sp, int color, boolean bold, int top) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        t.setLineSpacing(0, 1.2f);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = top;
        t.setLayoutParams(lp);
        return t;
    }

    private Button button(String s, boolean primary, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(primary ? 0xFF1B1405 : TX);
        GradientDrawable g = new GradientDrawable();
        g.setColor(primary ? GOLD : CARD);
        g.setCornerRadius(dp(15));
        if (!primary) g.setStroke(dp(1), 0x3D94B2E6);
        b.setBackground(g);
        b.setOnClickListener(l);
        b.setPadding(dp(18), 0, dp(18), 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(52));
        lp.topMargin = dp(12);
        b.setLayoutParams(lp);
        return b;
    }
}
