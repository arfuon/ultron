package com.ultron.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;

public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String alarmJson = intent.getStringExtra("alarmJson");
        if (alarmJson == null || alarmJson.isEmpty()) return;

        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = null;
        if (pm != null) {
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "ultron:alarm_receiver_wakelock"
            );
            wakeLock.acquire(10_000L);
        }

        try {
            JSONObject obj = new JSONObject(alarmJson);
            String id = obj.optString("id", "");
            if (!id.isEmpty()) {
                AlarmStore.removeAlarm(context, id);
            }
        } catch (Exception ignored) {}

        Intent serviceIntent = new Intent(context, CallRingService.class);
        serviceIntent.setAction(CallRingService.ACTION_START_RING);
        serviceIntent.putExtra("alarmJson", alarmJson);
        ContextCompat.startForegroundService(context, serviceIntent);

        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {}
        }
    }
}
