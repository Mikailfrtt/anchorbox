package com.anchorbox.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Nöbet hatırlatmaları: sayfa listeyi verir ({id, at, title, text, repeat}); her biri zamanında bildirim olur ve
 * "repeat" varsa ertesi güne kurulur. Telefon yeniden açılınca (BOOT_COMPLETED) liste yeniden kurulur.
 * Ayrıca portal bağlantısı gerekmez: hatırlatma telefonun kendi saatine göre çalar.
 */
public class Alarms extends BroadcastReceiver {
    static final String CH = "nobet";
    private static final int MAX = 24;

    static void set(Context c, String json) {
        Net.prefs(c).edit().putString("alarms", json == null ? "[]" : json).apply();
        schedule(c);
    }

    /** Kayıtlı listeyi kurar; geçmişte kalanlar tekrar aralığı kadar ileri alınır. */
    static void schedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        for (int i = 0; i < MAX; i++) am.cancel(pi(c, i, null));
        try {
            JSONArray a = new JSONArray(Net.prefs(c).getString("alarms", "[]"));
            long now = System.currentTimeMillis();
            for (int i = 0; i < a.length() && i < MAX; i++) {
                JSONObject o = a.getJSONObject(i);
                long at = o.optLong("at"), rep = o.optLong("repeat");
                while (rep > 0 && at < now) at += rep;
                if (at < now) continue;
                o.put("at", at);
                PendingIntent p = pi(c, i, o.toString());
                if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
                else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
            }
        } catch (Exception ignored) { }
    }

    private static PendingIntent pi(Context c, int i, String data) {
        Intent it = new Intent(c, Alarms.class).setAction("anchorbox.alarm." + i);
        if (data != null) it.putExtra("d", data);
        return PendingIntent.getBroadcast(c, 900 + i, it, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override public void onReceive(Context c, Intent it) {
        String a = it.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || "android.intent.action.MY_PACKAGE_REPLACED".equals(a)) { schedule(c); return; }
        try {
            JSONObject o = new JSONObject(it.getStringExtra("d"));
            notify(c, o.optString("id").hashCode(), o.optString("title"), o.optString("text"), "#/gemi/nobet");
        } catch (Exception ignored) { }
        schedule(c); // tekrarlayanı ertesi güne kur
    }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH) == null) {
            NotificationChannel ch = new NotificationChannel(CH, Net.L("Nöbet ve gemi duyuruları", "Watch and ship announcements"), NotificationManager.IMPORTANCE_HIGH);
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 300, 150, 300, 150, 300});
            nm.createNotificationChannel(ch);
        }
    }

    static void notify(Context c, int id, String title, String text, String hash) {
        channel(c);
        Intent i = new Intent(c, MainActivity.class).putExtra("hash", hash).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(c, hash.hashCode() ^ id, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        b.setSmallIcon(android.R.drawable.ic_popup_reminder).setColor(0xFFE0B45A).setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(open).setAutoCancel(true).setCategory(Notification.CATEGORY_REMINDER)
            .setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL).setVisibility(Notification.VISIBILITY_PUBLIC);
        c.getSystemService(NotificationManager.class).notify(id, b.build());
    }
}
