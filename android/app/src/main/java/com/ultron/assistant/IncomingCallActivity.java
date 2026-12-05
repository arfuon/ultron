package com.ultron.assistant;

import android.animation.Animator;
import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.widget.Button;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONObject;

public class IncomingCallActivity extends AppCompatActivity {
    public static final String EXTRA_ANSWERED_REMINDER_JSON = "ultron_answered_reminder_json";
    private String alarmJson;
    private final List<Animator> animators = new ArrayList<>();
    private final BroadcastReceiver timeoutCloseReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (CallRingService.ACTION_CALL_TIMED_OUT.equals(intent != null ? intent.getAction() : null)) {
                finish();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON |
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        setContentView(R.layout.activity_incoming_call);
        startHudAnimations();
        bindIntent(getIntent());
    }

    @Override
    protected void onStart() {
        super.onStart();
        IntentFilter filter = new IntentFilter(CallRingService.ACTION_CALL_TIMED_OUT);
        ContextCompat.registerReceiver(
            this,
            timeoutCloseReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void onStop() {
        try {
            unregisterReceiver(timeoutCloseReceiver);
        } catch (Exception ignored) {}
        super.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        bindIntent(intent);
    }

    private void startHudAnimations() {
        stopHudAnimations();

        View outerRing = findViewById(R.id.hud_ring_outer_view);
        View innerRing = findViewById(R.id.hud_ring_inner_view);
        View pulseRing = findViewById(R.id.hud_pulse_glow);
        View coreContainer = findViewById(R.id.hud_core_container);

        if (outerRing != null) {
            ObjectAnimator rotOuter = ObjectAnimator.ofFloat(outerRing, View.ROTATION, 0f, 360f);
            rotOuter.setDuration(7500L);
            rotOuter.setRepeatCount(ValueAnimator.INFINITE);
            rotOuter.setInterpolator(new LinearInterpolator());
            rotOuter.start();
            animators.add(rotOuter);
        }

        if (innerRing != null) {
            ObjectAnimator rotInner = ObjectAnimator.ofFloat(innerRing, View.ROTATION, 360f, 0f);
            rotInner.setDuration(4800L);
            rotInner.setRepeatCount(ValueAnimator.INFINITE);
            rotInner.setInterpolator(new LinearInterpolator());
            rotInner.start();
            animators.add(rotInner);
        }

        if (pulseRing != null) {
            ObjectAnimator sx = ObjectAnimator.ofFloat(pulseRing, View.SCALE_X, 0.92f, 1.16f);
            ObjectAnimator sy = ObjectAnimator.ofFloat(pulseRing, View.SCALE_Y, 0.92f, 1.16f);
            ObjectAnimator alpha = ObjectAnimator.ofFloat(pulseRing, View.ALPHA, 0.85f, 0.1f);
            for (ObjectAnimator a : new ObjectAnimator[] { sx, sy, alpha }) {
                a.setRepeatCount(ValueAnimator.INFINITE);
                a.setRepeatMode(ValueAnimator.RESTART);
            }
            AnimatorSet pulseSet = new AnimatorSet();
            pulseSet.playTogether(sx, sy, alpha);
            pulseSet.setDuration(1400L);
            pulseSet.setInterpolator(new AccelerateDecelerateInterpolator());
            pulseSet.start();
            animators.add(pulseSet);
        }

        if (coreContainer != null) {
            ObjectAnimator cx = ObjectAnimator.ofFloat(coreContainer, View.SCALE_X, 0.97f, 1.04f);
            ObjectAnimator cy = ObjectAnimator.ofFloat(coreContainer, View.SCALE_Y, 0.97f, 1.04f);
            for (ObjectAnimator a : new ObjectAnimator[] { cx, cy }) {
                a.setRepeatCount(ValueAnimator.INFINITE);
                a.setRepeatMode(ValueAnimator.REVERSE);
            }
            AnimatorSet coreSet = new AnimatorSet();
            coreSet.playTogether(cx, cy);
            coreSet.setDuration(1100L);
            coreSet.setInterpolator(new AccelerateDecelerateInterpolator());
            coreSet.start();
            animators.add(coreSet);
        }

        int[] barIds = new int[] {
            R.id.wave_bar_1,
            R.id.wave_bar_2,
            R.id.wave_bar_3,
            R.id.wave_bar_4,
            R.id.wave_bar_5,
            R.id.wave_bar_6,
            R.id.wave_bar_7,
        };
        long[] durations = new long[] { 380L, 460L, 320L, 510L, 350L, 440L, 390L };
        for (int i = 0; i < barIds.length; i++) {
            View bar = findViewById(barIds[i]);
            if (bar == null) continue;
            ObjectAnimator wave = ObjectAnimator.ofFloat(bar, View.SCALE_Y, 0.35f, 1.25f);
            wave.setDuration(durations[i]);
            wave.setStartDelay(i * 65L);
            wave.setRepeatCount(ValueAnimator.INFINITE);
            wave.setRepeatMode(ValueAnimator.REVERSE);
            wave.setInterpolator(new AccelerateDecelerateInterpolator());
            wave.start();
            animators.add(wave);
        }
    }

    private void stopHudAnimations() {
        for (Animator a : animators) {
            try {
                a.cancel();
            } catch (Exception ignored) {}
        }
        animators.clear();
    }

    private void bindIntent(Intent intent) {
        alarmJson = intent != null ? intent.getStringExtra("alarmJson") : null;
        String title = "Scheduled Reminder";
        String id = "call_" + System.currentTimeMillis();
        String source = "manual";
        String dueAtIso = "";
        int retryAttempt = 0;

        try {
            if (alarmJson != null && !alarmJson.isEmpty()) {
                JSONObject obj = new JSONObject(alarmJson);
                id = obj.optString("id", id);
                title = obj.optString("title", title);
                source = obj.optString("source", source);
                dueAtIso = obj.optString("dueAtIso", "");
                retryAttempt = Math.max(0, obj.optInt("retryAttempt", 0));
            }
        } catch (Exception ignored) {}

        TextView titleView = findViewById(R.id.call_title);
        TextView timeView = findViewById(R.id.call_time);
        TextView sourceChip = findViewById(R.id.call_source_chip);
        TextView ringStateView = findViewById(R.id.call_ring_state);
        titleView.setText(title);
        timeView.setText("SIGNAL TIME // " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date()));
        if (sourceChip != null) {
            sourceChip.setText(
                "calendar".equalsIgnoreCase(source)
                    ? "CALENDAR INTERCEPT // PRIORITY BRIEFING"
                    : "NEURAL REMINDER // PRIORITY CALL"
            );
        }
        if (ringStateView != null) {
            ringStateView.setText(
                retryAttempt > 0
                    ? "RETRY CALL " + retryAttempt + "/2 // INCOMING TRANSMISSION"
                    : "INCOMING TRANSMISSION..."
            );
        }

        final String finalId = id;
        final String finalTitle = title;
        final String finalSource = source;
        final String finalDueAtIso = dueAtIso;

        Button btnAnswer = findViewById(R.id.btn_answer_call);
        Button btnSnooze = findViewById(R.id.btn_snooze_call);
        Button btnDecline = findViewById(R.id.btn_decline_call);

        btnAnswer.setOnClickListener((v) -> answerCall(finalId, finalTitle, finalSource, finalDueAtIso));
        btnSnooze.setOnClickListener((v) -> snoozeCall(finalId, finalTitle, finalSource));
        btnDecline.setOnClickListener((v) -> declineCall(finalId));

        if (intent != null && intent.getBooleanExtra("autoSnooze", false)) {
            snoozeCall(finalId, finalTitle, finalSource);
            return;
        }
        if (intent != null && intent.getBooleanExtra("autoAnswer", false)) {
            answerCall(finalId, finalTitle, finalSource, finalDueAtIso);
        }
    }

    private void stopServiceRing() {
        Intent stopIntent = new Intent(this, CallRingService.class);
        stopIntent.setAction(CallRingService.ACTION_STOP_RING);
        startService(stopIntent);
    }

    private void clearPendingRetriesAndNotifs(String id) {
        if (id == null || id.isEmpty()) return;
        AlarmScheduler.cancel(this, id);
        AlarmStore.removeAlarm(this, id);
        CallRingService.cancelMissedNotification(this, id);
    }

    private void answerCall(String id, String title, String source, String dueAtIso) {
        stopServiceRing();
        clearPendingRetriesAndNotifs(id);

        JSONObject reminderPayload = new JSONObject();
        try {
            String resolvedIso = dueAtIso;
            if (resolvedIso.isEmpty()) {
                SimpleDateFormat isoFmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                isoFmt.setTimeZone(TimeZone.getTimeZone("UTC"));
                resolvedIso = isoFmt.format(new Date());
            }
            reminderPayload.put("id", id);
            reminderPayload.put("title", title);
            reminderPayload.put("dueAtIso", resolvedIso);
            reminderPayload.put("leadMinutes", 0);
            reminderPayload.put("source", source);
        } catch (Exception ignored) {}

        String reminderJson = reminderPayload.toString();
        AlarmStore.setPendingAnswer(this, reminderJson);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null && km.isKeyguardLocked()) {
                km.requestDismissKeyguard(this, null);
            }
        }

        Intent mainIntent = new Intent(this, MainActivity.class);
        mainIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        mainIntent.putExtra(EXTRA_ANSWERED_REMINDER_JSON, reminderJson);
        startActivity(mainIntent);
        finish();
    }

    private void snoozeCall(String id, String title, String source) {
        stopServiceRing();
        clearPendingRetriesAndNotifs(id);
        long snoozeTriggerMs = System.currentTimeMillis() + 5 * 60_000L;
        try {
            JSONObject snooze = new JSONObject();
            snooze.put("id", "snooze_" + System.currentTimeMillis());
            snooze.put("title", title);
            snooze.put("dueAtIso", "");
            snooze.put("leadMinutes", 0);
            snooze.put("triggerAtMs", snoozeTriggerMs);
            snooze.put("source", source);
            snooze.put("retryAttempt", 0);
            AlarmStore.upsertAlarm(this, snooze);
            AlarmScheduler.schedule(this, snooze);
        } catch (Exception ignored) {}
        finish();
    }

    private void declineCall(String id) {
        stopServiceRing();
        clearPendingRetriesAndNotifs(id);
        finish();
    }

    @Override
    protected void onDestroy() {
        stopHudAnimations();
        super.onDestroy();
    }
}
