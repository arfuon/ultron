package com.ultron.assistant;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

@CapacitorPlugin(name = "UltronAlarm")
public class UltronAlarmPlugin extends Plugin {
    private static final int REQ_CODE_PERMS = 9101;

    @PluginMethod
    public void scheduleCallAlarm(PluginCall call) {
        String id = call.getString("id", "");
        String title = call.getString("title", "Scheduled Reminder");
        long triggerAtMs = call.getLong("triggerAtMs", -1L);
        if (id == null || id.isEmpty() || triggerAtMs <= 0L) {
            JSObject ret = new JSObject();
            ret.put("scheduled", false);
            call.resolve(ret);
            return;
        }

        JSONObject alarm = new JSONObject();
        try {
            alarm.put("id", id);
            alarm.put("title", title);
            alarm.put("dueAtIso", call.getString("dueAtIso", ""));
            alarm.put("leadMinutes", call.getInt("leadMinutes", 0));
            alarm.put("triggerAtMs", triggerAtMs);
            alarm.put("source", call.getString("source", "manual"));
            alarm.put("voiceGender", call.getString("voiceGender", "male"));
        } catch (Exception ignored) {}

        Context ctx = getContext();
        AlarmStore.upsertAlarm(ctx, alarm);
        boolean ok = AlarmScheduler.schedule(ctx, alarm);

        JSObject ret = new JSObject();
        ret.put("scheduled", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelCallAlarm(PluginCall call) {
        String id = call.getString("id", "");
        Context ctx = getContext();
        if (id != null && !id.isEmpty()) {
            AlarmScheduler.cancel(ctx, id);
            AlarmStore.removeAlarm(ctx, id);
        }
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncAllCallAlarms(PluginCall call) {
        Context ctx = getContext();
        JSArray incoming = call.getArray("alarms");
        List<JSONObject> oldAlarms = AlarmStore.getAlarms(ctx);
        Set<String> keepIds = new HashSet<>();
        List<JSONObject> nextAlarms = new ArrayList<>();

        if (incoming != null) {
            for (int i = 0; i < incoming.length(); i++) {
                JSONObject item = incoming.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty()) continue;
                keepIds.add(id);
                nextAlarms.add(item);
            }
        }

        for (JSONObject old : oldAlarms) {
            String oldId = old.optString("id", "");
            if (!oldId.isEmpty() && !keepIds.contains(oldId)) {
                AlarmScheduler.cancel(ctx, oldId);
            }
        }

        AlarmStore.saveAlarms(ctx, nextAlarms);
        int scheduledCount = 0;
        for (JSONObject item : nextAlarms) {
            if (AlarmScheduler.schedule(ctx, item)) {
                scheduledCount++;
            }
        }

        JSObject ret = new JSObject();
        ret.put("synced", scheduledCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void testIncomingCall(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "ULTRON Wake-Up Test Call");
        String gender = call.getString("voiceGender", "male");
        JSONObject testAlarm = new JSONObject();
        try {
            testAlarm.put("id", "test_" + System.currentTimeMillis());
            testAlarm.put("title", title);
            testAlarm.put("dueAtIso", "");
            testAlarm.put("leadMinutes", 0);
            testAlarm.put("source", "manual");
            testAlarm.put("voiceGender", gender);
        } catch (Exception ignored) {}

        Intent serviceIntent = new Intent(ctx, CallRingService.class);
        serviceIntent.setAction(CallRingService.ACTION_START_RING);
        serviceIntent.putExtra("alarmJson", testAlarm.toString());
        ContextCompat.startForegroundService(ctx, serviceIntent);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        Context ctx = getContext();
        List<String> runtimeMissing = new ArrayList<>();

        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            runtimeMissing.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            runtimeMissing.add(Manifest.permission.POST_NOTIFICATIONS);
        }

        if (!runtimeMissing.isEmpty() && getActivity() != null) {
            ActivityCompat.requestPermissions(
                getActivity(),
                runtimeMissing.toArray(new String[0]),
                REQ_CODE_PERMS
            );
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !AlarmScheduler.canScheduleExact(ctx)) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception ignored) {}
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && !nm.canUseFullScreenIntent()) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                    intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(intent);
                } catch (Exception ignored) {}
            }
        }

        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void consumePendingAnswer(PluginCall call) {
        String json = AlarmStore.consumePendingAnswer(getContext());
        JSObject ret = new JSObject();
        ret.put("reminderJson", json);
        call.resolve(ret);
    }

    private JSObject buildPermissionStatus() {
        Context ctx = getContext();
        boolean mic = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED;

        boolean notifs = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notifs = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }

        boolean exactAlarm = AlarmScheduler.canScheduleExact(ctx);

        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            fullScreen = nm != null && nm.canUseFullScreenIntent();
        }

        JSObject status = new JSObject();
        status.put("notifications", notifs);
        status.put("exactAlarm", exactAlarm);
        status.put("microphone", mic);
        status.put("fullScreenIntent", fullScreen);
        return status;
    }
}
