package com.ultron.assistant;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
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
        String gender = call.getString("voiceGender", null);
        if (gender != null && !gender.isEmpty()) {
            AlarmStore.setBgVoiceGender(ctx, gender);
            BackgroundListenService.updateVoiceGender(gender);
        }
        Boolean pg13Opt = call.getBoolean("pg13Enabled", null);
        if (pg13Opt != null) {
            AlarmStore.setPg13Enabled(ctx, pg13Opt);
        }
        String wakeWord = call.getString("wakeWord", null);
        if (wakeWord != null && !wakeWord.trim().isEmpty()) {
            AlarmStore.setWakeWord(ctx, wakeWord);
            BackgroundListenService.updateWakeWord(wakeWord);
        }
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
    public void getRingtoneSettings(PluginCall call) {
        call.resolve(buildRingtoneSettings());
    }

    @PluginMethod
    public void setRingtoneMode(PluginCall call) {
        String mode = call.getString("mode", AlarmStore.RINGTONE_MODE_PHONE);
        Context ctx = getContext();
        AlarmStore.setRingtoneConfig(ctx, mode, null, null);
        call.resolve(buildRingtoneSettings());
    }

    @PluginMethod
    public void pickSystemRingtone(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_RINGTONE);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Select ULTRON Call Ringtone");
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);
        intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);

        String existingUri = AlarmStore.getCustomRingtoneUri(ctx);
        if (existingUri != null && !existingUri.isEmpty()) {
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(existingUri));
        } else {
            Uri def = RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE);
            if (def != null) {
                intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, def);
            }
        }
        startActivityForResult(call, intent, "handleSystemRingtoneResult");
    }

    @ActivityCallback
    private void handleSystemRingtoneResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(buildRingtoneSettings());
            return;
        }
        Uri uri;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            uri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri.class);
        } else {
            @SuppressWarnings("deprecation")
            Uri legacyUri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
            uri = legacyUri;
        }
        if (uri != null) {
            Context ctx = getContext();
            String label = "Phone System Ringtone";
            try {
                Ringtone r = RingtoneManager.getRingtone(ctx, uri);
                if (r != null) {
                    String title = r.getTitle(ctx);
                    if (title != null && !title.isEmpty()) {
                        label = title;
                    }
                }
            } catch (Exception ignored) {}
            AlarmStore.setRingtoneConfig(ctx, AlarmStore.RINGTONE_MODE_CUSTOM, uri.toString(), label);
        }
        call.resolve(buildRingtoneSettings());
    }

    @PluginMethod
    public void pickCustomAudio(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleCustomAudioResult");
    }

    @ActivityCallback
    private void handleCustomAudioResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(buildRingtoneSettings());
            return;
        }
        Uri uri = result.getData().getData();
        if (uri != null) {
            Context ctx = getContext();
            try {
                int takeFlags = result.getData().getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
                ctx.getContentResolver().takePersistableUriPermission(
                    uri,
                    takeFlags != 0 ? takeFlags : Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
            } catch (Exception ignored) {}

            String name = resolveDisplayName(ctx, uri);
            AlarmStore.setRingtoneConfig(ctx, AlarmStore.RINGTONE_MODE_CUSTOM, uri.toString(), name);
        }
        call.resolve(buildRingtoneSettings());
    }

    private String resolveDisplayName(Context ctx, Uri uri) {
        try (Cursor cursor = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.isEmpty()) return name;
                }
            }
        } catch (Exception ignored) {}
        String last = uri.getLastPathSegment();
        return (last != null && !last.isEmpty()) ? last : "Custom Audio Ringtone";
    }

    private JSObject buildRingtoneSettings() {
        Context ctx = getContext();
        JSObject obj = new JSObject();
        obj.put("mode", AlarmStore.getRingtoneMode(ctx));
        obj.put("customUri", AlarmStore.getCustomRingtoneUri(ctx));
        obj.put("customName", AlarmStore.getCustomRingtoneName(ctx));
        return obj;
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
    public void launchApp(PluginCall call) {
        String appName = call.getString("appName", "");
        String fallbackUrl = call.getString("fallbackUrl", "");
        DeviceActionExecutor.ActionResult res =
            DeviceActionExecutor.launchApp(getContext(), appName, fallbackUrl);
        JSObject ret = new JSObject();
        ret.put("opened", res.opened);
        if (res.packageName != null && !res.packageName.isEmpty()) {
            ret.put("packageName", res.packageName);
        }
        if (res.usedFallbackUrl) {
            ret.put("usedFallbackUrl", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void playMedia(PluginCall call) {
        String query = call.getString("query", "");
        String appName = call.getString("appName", "");
        String fallbackUrl = call.getString("fallbackUrl", "");
        String mediaCommand = call.getString("mediaCommand", "");

        if ("next".equals(mediaCommand) || "previous".equals(mediaCommand)) {
            if (DeviceActionExecutor.dispatchMediaKey(getContext(), mediaCommand, true)) {
                JSObject skipped = new JSObject();
                skipped.put("opened", true);
                skipped.put("usedActiveQueue", true);
                call.resolve(skipped);
                return;
            }
        }

        DeviceActionExecutor.ActionResult res =
            DeviceActionExecutor.playMedia(getContext(), query, appName, fallbackUrl);
        JSObject ret = new JSObject();
        ret.put("opened", res.opened);
        if (res.packageName != null && !res.packageName.isEmpty()) {
            ret.put("packageName", res.packageName);
        }
        if (res.usedFallbackUrl) {
            ret.put("usedFallbackUrl", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void mediaControl(PluginCall call) {
        String cmd = call.getString("command", "");
        boolean ok = DeviceActionExecutor.dispatchMediaKey(getContext(), cmd, false);
        JSObject ret = new JSObject();
        ret.put("opened", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        String appName = call.getString("appName", "");
        DeviceActionExecutor.ActionResult res =
            DeviceActionExecutor.openUrl(getContext(), url, appName);
        JSObject ret = new JSObject();
        ret.put("opened", res.opened);
        if (res.packageName != null && !res.packageName.isEmpty()) {
            ret.put("packageName", res.packageName);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingAnswer(PluginCall call) {
        String json = AlarmStore.consumePendingAnswer(getContext());
        JSObject ret = new JSObject();
        ret.put("reminderJson", json);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingAuthHandoff(PluginCall call) {
        String url = AlarmStore.consumePendingAuthHandoff(getContext());
        JSObject ret = new JSObject();
        ret.put("url", url);
        call.resolve(ret);
    }

    @PluginMethod
    public void startBackgroundListen(PluginCall call) {
        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            if (getActivity() != null) {
                List<String> perms = new ArrayList<>();
                perms.add(Manifest.permission.RECORD_AUDIO);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    perms.add(Manifest.permission.POST_NOTIFICATIONS);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT)
                        != PackageManager.PERMISSION_GRANTED) {
                    perms.add(Manifest.permission.BLUETOOTH_CONNECT);
                }
                ActivityCompat.requestPermissions(getActivity(), perms.toArray(new String[0]), REQ_CODE_PERMS);
            }
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("error", "Allow Microphone permission first, then tap BG MIC ON again.");
            call.resolve(ret);
            return;
        }

        String gender = call.getString("voiceGender", AlarmStore.getBgVoiceGender(ctx));
        String lang = call.getString("speechLang", "en-IN");
        String wakeWord = call.getString("wakeWord", AlarmStore.getWakeWord(ctx));
        AlarmStore.setBgVoiceGender(ctx, gender);
        AlarmStore.setWakeWord(ctx, wakeWord);
        Intent serviceIntent = new Intent(ctx, BackgroundListenService.class);
        serviceIntent.setAction(BackgroundListenService.ACTION_START_LISTEN);
        serviceIntent.putExtra(BackgroundListenService.EXTRA_VOICE_GENDER, gender);
        serviceIntent.putExtra(BackgroundListenService.EXTRA_SPEECH_LANG, lang);
        serviceIntent.putExtra(BackgroundListenService.EXTRA_WAKE_WORD, wakeWord);
        ContextCompat.startForegroundService(ctx, serviceIntent);
        AlarmStore.setBgListenActive(ctx, true);

        JSObject ret = new JSObject();
        ret.put("active", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopBackgroundListen(PluginCall call) {
        Context ctx = getContext();
        try {
            ctx.stopService(new Intent(ctx, BackgroundListenService.class));
        } catch (Exception ignored) {}
        AlarmStore.setBgListenActive(ctx, false);

        JSObject ret = new JSObject();
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void pauseBackgroundListen(PluginCall call) {
        Context ctx = getContext();
        if (AlarmStore.isBgListenActive(ctx)) {
            BackgroundListenService.pauseForUiMicBlocking();
            try {
                Intent serviceIntent = new Intent(ctx, BackgroundListenService.class);
                serviceIntent.setAction(BackgroundListenService.ACTION_PAUSE_LISTEN);
                ctx.startService(serviceIntent);
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("paused", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void resumeBackgroundListen(PluginCall call) {
        Context ctx = getContext();
        if (AlarmStore.isBgListenActive(ctx)) {
            try {
                Intent serviceIntent = new Intent(ctx, BackgroundListenService.class);
                serviceIntent.setAction(BackgroundListenService.ACTION_RESUME_LISTEN);
                ContextCompat.startForegroundService(ctx, serviceIntent);
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("resumed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getBackgroundListenStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", AlarmStore.isBgListenActive(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingBgCommand(PluginCall call) {
        String cmd = AlarmStore.consumePendingBgCommand(getContext());
        JSObject ret = new JSObject();
        ret.put("command", cmd);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingLaunchAction(PluginCall call) {
        String action = AlarmStore.consumePendingLaunchAction(getContext());
        JSObject ret = new JSObject();
        ret.put("action", action);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingBgHistory(PluginCall call) {
        String historyJson = AlarmStore.consumePendingBgHistory(getContext());
        JSObject ret = new JSObject();
        ret.put("historyJson", historyJson);
        call.resolve(ret);
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception ignored) {}
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void setRidingMode(PluginCall call) {
        Context ctx = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        AlarmStore.setRidingModeActive(ctx, enabled);

        if (enabled && ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            String gender = call.getString("voiceGender", AlarmStore.getBgVoiceGender(ctx));
            String lang = call.getString("speechLang", "en-IN");
            String wakeWord = call.getString("wakeWord", AlarmStore.getWakeWord(ctx));
            AlarmStore.setBgVoiceGender(ctx, gender);
            AlarmStore.setWakeWord(ctx, wakeWord);
            Intent serviceIntent = new Intent(ctx, BackgroundListenService.class);
            serviceIntent.setAction(BackgroundListenService.ACTION_START_LISTEN);
            serviceIntent.putExtra(BackgroundListenService.EXTRA_VOICE_GENDER, gender);
            serviceIntent.putExtra(BackgroundListenService.EXTRA_SPEECH_LANG, lang);
            serviceIntent.putExtra(BackgroundListenService.EXTRA_WAKE_WORD, wakeWord);
            ContextCompat.startForegroundService(ctx, serviceIntent);
            AlarmStore.setBgListenActive(ctx, true);
        }

        JSObject ret = buildPermissionStatus();
        ret.put("active", AlarmStore.isRidingModeActive(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void getRidingModeStatus(PluginCall call) {
        JSObject ret = buildPermissionStatus();
        ret.put("active", AlarmStore.isRidingModeActive(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestRidingPermissions(PluginCall call) {
        Context ctx = getContext();
        if (getActivity() != null) {
            List<String> perms = new ArrayList<>();
            perms.add(Manifest.permission.RECORD_AUDIO);
            perms.add(Manifest.permission.READ_PHONE_STATE);
            perms.add(Manifest.permission.READ_CALL_LOG);
            perms.add(Manifest.permission.READ_CONTACTS);
            perms.add(Manifest.permission.CALL_PHONE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                perms.add(Manifest.permission.ANSWER_PHONE_CALLS);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                perms.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                perms.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            ActivityCompat.requestPermissions(getActivity(), perms.toArray(new String[0]), REQ_CODE_PERMS + 1);
        }
        JSObject ret = buildPermissionStatus();
        ret.put("active", AlarmStore.isRidingModeActive(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void callContact(PluginCall call) {
        Context ctx = getContext();
        String nameOrNum = call.getString("name", "");
        JSObject ret = new JSObject();
        if (nameOrNum == null || nameOrNum.trim().isEmpty()) {
            ret.put("initiated", false);
            call.resolve(ret);
            return;
        }
        RidingCallManager.ContactMatch match =
            RidingCallManager.findContactByNameOrNumber(ctx, nameOrNum);
        if (match == null) {
            boolean hasContacts = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
            ret.put("initiated", false);
            ret.put("notFound", true);
            ret.put("needPermission", !hasContacts);
            call.resolve(ret);
            return;
        }
        RidingCallManager.CallPlaceResult res =
            RidingCallManager.placeCall(ctx, match.phoneNumber, match.displayName);
        ret.put("initiated", res.initiated);
        ret.put("displayName", res.resolvedName);
        ret.put("callAlreadyActive", res.callAlreadyActive);
        ret.put("usedDialerFallback", res.usedDialerFallback);
        call.resolve(ret);
    }

    @PluginMethod
    public void acceptIncomingCall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("accepted", RidingCallManager.acceptIncomingCall(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void declineIncomingCall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("declined", RidingCallManager.declineIncomingCall(getContext()));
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

        boolean overlay = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            overlay = Settings.canDrawOverlays(ctx);
        }

        boolean contacts = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
            == PackageManager.PERMISSION_GRANTED;
        boolean phoneState = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_PHONE_STATE)
            == PackageManager.PERMISSION_GRANTED;
        boolean callLog = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALL_LOG)
            == PackageManager.PERMISSION_GRANTED;
        boolean callPhone = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE)
            == PackageManager.PERMISSION_GRANTED;
        boolean answerCalls = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ANSWER_PHONE_CALLS)
                == PackageManager.PERMISSION_GRANTED;

        JSObject status = new JSObject();
        status.put("notifications", notifs);
        status.put("exactAlarm", exactAlarm);
        status.put("microphone", mic);
        status.put("fullScreenIntent", fullScreen);
        status.put("overlay", overlay);
        status.put("ridingReady", contacts && phoneState && callLog && callPhone && answerCalls);
        return status;
    }
}
