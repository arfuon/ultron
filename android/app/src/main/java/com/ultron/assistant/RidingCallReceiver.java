package com.ultron.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telephony.TelephonyManager;
import androidx.core.content.ContextCompat;

/**
 * Listens for phone call state changes while ULTRON Riding Mode is active
 * so ULTRON announces incoming callers by name and accepts/declines via voice.
 */
public class RidingCallReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(intent.getAction())) {
            return;
        }
        if (!AlarmStore.isRidingModeActive(context)) {
            return;
        }

        String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
        if (state == null) return;

        String incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER);

        Intent svcIntent = new Intent(context, BackgroundListenService.class);
        if (TelephonyManager.EXTRA_STATE_RINGING.equals(state)) {
            svcIntent.setAction(BackgroundListenService.ACTION_PHONE_RINGING);
            if (incomingNumber != null) {
                svcIntent.putExtra(BackgroundListenService.EXTRA_CALLER_NUMBER, incomingNumber);
            }
        } else if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)
                || TelephonyManager.EXTRA_STATE_IDLE.equals(state)) {
            if (!AlarmStore.isBgListenActive(context)) {
                return;
            }
            svcIntent.setAction(BackgroundListenService.ACTION_PHONE_ENDED);
        } else {
            return;
        }

        try {
            ContextCompat.startForegroundService(context, svcIntent);
        } catch (Exception ignored) {
            try {
                context.startService(svcIntent);
            } catch (Exception ignoredToo) {}
        }
    }
}
