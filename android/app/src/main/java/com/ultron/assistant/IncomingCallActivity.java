package com.ultron.assistant;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONObject;

public class IncomingCallActivity extends AppCompatActivity {
    public static final String EXTRA_ANSWERED_REMINDER_JSON = "ultron_answered_reminder_json";
    private String alarmJson;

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
        bindIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        bindIntent(intent);
    }

    private void bindIntent(Intent intent) {
        alarmJson = intent != null ? intent.getStringExtra("alarmJson") : null;
        String title = "Scheduled Reminder";
        String id = "call_" + System.currentTimeMillis();
        String source = "manual";
        String dueAtIso = "";

        try {
            if (alarmJson != null && !alarmJson.isEmpty()) {
                JSONObject obj = new JSONObject(alarmJson);
                id = obj.optString("id", id);
                title = obj.optString("title", title);
                source = obj.optString("source", source);
                dueAtIso = obj.optString("dueAtIso", "");
            }
        } catch (Exception ignored) {}

        TextView titleView = findViewById(R.id.call_title);
        TextView timeView = findViewById(R.id.call_time);
        titleView.setText(title);
        timeView.setText(DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date()));

        final String finalId = id;
        final String finalTitle = title;
        final String finalSource = source;
        final String finalDueAtIso = dueAtIso;

        Button btnAnswer = findViewById(R.id.btn_answer_call);
        Button btnSnooze = findViewById(R.id.btn_snooze_call);
        Button btnDecline = findViewById(R.id.btn_decline_call);

        btnAnswer.setOnClickListener((v) -> answerCall(finalId, finalTitle, finalSource, finalDueAtIso));
        btnSnooze.setOnClickListener((v) -> snoozeCall(finalTitle, finalSource));
        btnDecline.setOnClickListener((v) -> declineCall());

        if (intent != null && intent.getBooleanExtra("autoAnswer", false)) {
            answerCall(finalId, finalTitle, finalSource, finalDueAtIso);
        }
    }

    private void stopServiceRing() {
        Intent stopIntent = new Intent(this, CallRingService.class);
        stopIntent.setAction(CallRingService.ACTION_STOP_RING);
        startService(stopIntent);
    }

    private void answerCall(String id, String title, String source, String dueAtIso) {
        stopServiceRing();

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

    private void snoozeCall(String title, String source) {
        stopServiceRing();
        long snoozeTriggerMs = System.currentTimeMillis() + 5 * 60_000L;
        try {
            JSONObject snooze = new JSONObject();
            snooze.put("id", "snooze_" + System.currentTimeMillis());
            snooze.put("title", title);
            snooze.put("dueAtIso", "");
            snooze.put("leadMinutes", 0);
            snooze.put("triggerAtMs", snoozeTriggerMs);
            snooze.put("source", source);
            AlarmStore.upsertAlarm(this, snooze);
            AlarmScheduler.schedule(this, snooze);
        } catch (Exception ignored) {}
        finish();
    }

    private void declineCall() {
        stopServiceRing();
        finish();
    }
}
