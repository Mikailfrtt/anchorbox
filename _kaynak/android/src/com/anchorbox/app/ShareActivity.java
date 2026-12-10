package com.anchorbox.app;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** Paylaş → Anchorbox: dosyalar ve/veya yazı, seçilen cihaza (telefon, laptop ya da LocalSend cihazı) gönderilir. */
public class ShareActivity extends Activity {
    private final List<Uri> uris = new ArrayList<>();
    private String text;
    private LinearLayout box, list;
    private TextView status;
    private final List<File> files = new ArrayList<>();
    private final List<String> names = new ArrayList<>();
    private volatile boolean ready;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent in = getIntent();
        if (Intent.ACTION_SEND.equals(in.getAction())) {
            Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(in.getAction())) {
            ArrayList<Uri> us = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (us != null) uris.addAll(us);
        }
        CharSequence t = in.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (uris.isEmpty() && t != null) text = t.toString();

        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = dp(20);
        box.setPadding(p, p, p, p);
        box.setBackgroundColor(MainActivity.CARD);
        TextView h = new TextView(this);
        h.setText(Net.L("Kime gönderilsin?", "Send to whom?"));
        h.setTextSize(19);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        h.setTextColor(MainActivity.TX);
        box.addView(h);
        status = new TextView(this);
        status.setTextColor(MainActivity.TX2);
        status.setTextSize(14);
        status.setPadding(0, dp(6), 0, dp(6));
        box.addView(status);
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        ScrollView sv = new ScrollView(this);
        sv.addView(list);
        box.addView(sv, new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(box, new ViewGroup.LayoutParams(dp(330), ViewGroup.LayoutParams.WRAP_CONTENT));

        if (Net.base(this).isEmpty()) {
            status.setText(Net.L("Önce Anchorbox uygulamasını bir kez açıp laptoptaki portala bağlan.", "Open the Anchorbox app once and connect to the portal on the laptop first."));
            return;
        }
        if (uris.isEmpty() && text == null) { status.setText(Net.L("Gönderilecek bir şey yok.", "Nothing to send.")); return; }
        PortalService.start(this);
        status.setText(uris.isEmpty() ? Net.L("Yazı gönderilecek.", "Text will be sent.") : Net.L("Dosyalar hazırlanıyor…", "Preparing files…"));
        new Thread(this::prepare).start();
        PortalService.devsListener = this::drawDevs;
        drawDevs();
    }

    @Override protected void onDestroy() {
        if (PortalService.devsListener != null) PortalService.devsListener = null;
        super.onDestroy();
    }

    /** Paylaşılan dosyalar uygulama önbelleğine kopyalanır: Android izni bu ekran kapanınca biter, yükleme ise kabulü bekler. */
    private void prepare() {
        File dir = new File(getCacheDir(), "paylas/" + System.currentTimeMillis());
        dir.mkdirs();
        long total = 0;
        try {
            for (Uri u : uris) {
                String name = "dosya";
                try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
                }
                File f = new File(dir, files.size() + "_" + name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                try (InputStream in = getContentResolver().openInputStream(u); OutputStream o = new FileOutputStream(f)) {
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                }
                files.add(f);
                names.add(name);
                total += f.length();
            }
            long tot = total;
            runOnUiThread(() -> status.setText(files.size() + Net.L(" dosya · ", " files · ") + PortalService.size(tot)));
            ready = true;
        } catch (Exception e) {
            runOnUiThread(() -> status.setText(Net.L("Dosya okunamadı: ", "Could not read file: ") + e.getMessage()));
        }
        if (uris.isEmpty()) ready = true;
    }

    private void drawDevs() {
        list.removeAllViews();
        List<JSONObject> ds;
        synchronized (PortalService.devs) { ds = new ArrayList<>(PortalService.devs); }
        if (ds.isEmpty()) {
            TextView t = new TextView(this);
            t.setText(Net.L("Yakındaki cihazlar aranıyor… Laptopta portal açık, diğer telefonlarda da portal açık olmalı.", "Looking for nearby devices… The portal must be open on the laptop and on the other phones."));
            t.setTextColor(MainActivity.TX2);
            t.setPadding(0, dp(10), 0, dp(10));
            list.addView(t);
            return;
        }
        for (JSONObject d : ds) {
            String via = d.optString("via");
            String sub = via.equals("localsend") ? "LocalSend" : via.equals("laptop") ? Net.L("Laptop · Gelen Dosyalar", "Laptop · Incoming files") : (d.optString("kind").equals("mobile") ? Net.L("Telefon", "Phone") : Net.L("Bilgisayar", "Computer"));
            Button b = new Button(this);
            b.setText(d.optString("name") + "\n" + sub);
            b.setAllCaps(false);
            b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            b.setTextColor(MainActivity.TX);
            GradientDrawable g = new GradientDrawable();
            g.setColor(0xFF15233A);
            g.setCornerRadius(dp(14));
            b.setBackground(g);
            b.setPadding(dp(16), dp(8), dp(16), dp(8));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = dp(8);
            b.setLayoutParams(lp);
            b.setOnClickListener(v -> send(d.optString("id"), d.optString("name")));
            list.addView(b);
        }
    }

    private void send(String id, String name) {
        if (!ready) { Toast.makeText(this, Net.L("Dosyalar hâlâ hazırlanıyor…", "Files are still being prepared…"), Toast.LENGTH_SHORT).show(); return; }
        PortalService svc = PortalService.inst;
        if (svc == null) { Toast.makeText(this, Net.L("Bağlantı hazırlanıyor, birazdan tekrar dene", "Connecting, try again in a moment"), Toast.LENGTH_SHORT).show(); return; }
        status.setText(Net.L("Gönderiliyor…", "Sending…"));
        new Thread(() -> {
            try {
                svc.share(files, names, text, id);
                runOnUiThread(() -> {
                    Toast.makeText(this, files.isEmpty() ? Net.L("Mesaj gönderildi: ", "Message sent: ") + name : name + Net.L(" kabul edince yükleme başlayacak (bildirimden izleyebilirsin)", ": upload starts when they accept (see the notification)"), Toast.LENGTH_LONG).show();
                    finish();
                });
            } catch (Exception e) {
                runOnUiThread(() -> status.setText(Net.L("Gönderilemedi: ", "Could not send: ") + e.getMessage()));
            }
        }).start();
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
