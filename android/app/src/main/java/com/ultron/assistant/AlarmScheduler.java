package com.ultron.assistant;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.List;
import org.json.JSONObject;

public final class AlarmScheduler {
    private AlarmScheduler() {}

    public static int requestCodeForId(String id) {
        if (id == null) return 1;
        int code = id.hashCode() & 0x7FFFFFFF;
        return code == 0 ? 1 : code;
    }

    public static boolean canScheduleExact(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        return am.canScheduleExactAlarms();
    }

    public static boolean schedule(Context context, JSONObject alarm) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null || alarm == null) return false;

        String id = alarm.optString("id", "");
        long triggerAtMs = alarm.optLong("triggerAtMs", -1L);
        if (id.isEmpty() || triggerAtMs <= System.currentTimeMillis() - 10_000L) {
            return false;
        }
        long safeTriggerMs = Math.max(System.currentTimeMillis() + 500L, triggerAtMs);

        Intent receiverIntent = new Intent(context, AlarmReceiver.class);
        receiverIntent.putExtra("alarmJson", alarm.toString());

        int reqCode = requestCodeForId(id);
        PendingIntent firePi = PendingIntent.getBroadcast(
            context,
            reqCode,
            receiverIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent showIntent = new Intent(context, MainActivity.class);
        showIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent showPi = PendingIntent.getActivity(
            context,
            reqCode,
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        try {
            if (canScheduleExact(context)) {
                AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(safeTriggerMs, showPi);
                am.setAlarmClock(info, firePi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, safeTriggerMs, firePi);
            }
            return true;
        } catch (SecurityException ex) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, safeTriggerMs, firePi);
            return true;
        }
    }

    public static void cancel(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(context, AlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            context,
            requestCodeForId(id),
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    public static void rescheduleAllFromStore(Context context) {
        List<JSONObject> stored = AlarmStore.getAlarms(context);
        long now = System.currentTimeMillis();
        for (JSONObject alarm : stored) {
            long triggerAtMs = alarm.optLong("triggerAtMs", -1L);
            if (triggerAtMs > now - 10_000L) {
                schedule(context, alarm);
            }
        }
    }
}
