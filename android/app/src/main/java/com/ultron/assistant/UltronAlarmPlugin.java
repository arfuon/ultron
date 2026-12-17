package com.ultron.assistant;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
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
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.json.JSONObject;

@CapacitorPlugin(name = "UltronAlarm")
public class UltronAlarmPlugin extends Plugin {
    private static final int REQ_CODE_PERMS = 9101;
    private TextToSpeech offlineTts = null;
    private volatile boolean offlineTtsReady = false;
    private volatile String activeOfflineUttId = "";
    private final Object offlineLock = new Object();
    private PluginCall pendingSpeakCall = null;
    private final Handler pluginHandler = new Handler(Looper.getMainLooper());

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
        String selectedPackage = call.getString("selectedPackage", "");
        long userSerial = call.getData() != null ? call.getData().optLong("userSerial", -1L) : -1L;

        DeviceActionExecutor.ActionResult res = DeviceActionExecutor.launchAppSpecific(
            getContext(),
            appName,
            fallbackUrl,
            selectedPackage,
            userSerial
        );
        JSObject ret = new JSObject();
        ret.put("opened", res.opened);
        if (res.packageName != null && !res.packageName.isEmpty()) {
            ret.put("packageName", res.packageName);
        }
        if (res.usedFallbackUrl) {
            ret.put("usedFallbackUrl", true);
        }
        if (res.needsAppChoice && res.appOptions != null && !res.appOptions.isEmpty()) {
            ret.put("needsChoice", true);
            JSArray arr = new JSArray();
            for (DeviceActionExecutor.AppCandidate c : res.appOptions) {
                JSObject o = new JSObject();
                o.put("label", c.label);
                o.put("packageName", c.packageName);
                o.put("userSerial", c.userSerial);
                o.put("isClonedProfile", c.isClonedProfile);
                arr.put(o);
            }
            ret.put("appOptions", arr);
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
    public void saveDocumentFile(PluginCall call) {
        Context ctx = getContext();
        String filename = call.getString("filename", "ultron-document.docx");
        String mimeType = call.getString(
            "mimeType",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        String base64Data = call.getString("base64Data", "");
        JSObject ret = new JSObject();
        if (base64Data == null || base64Data.trim().isEmpty()) {
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        String safeName = (filename != null && !filename.trim().isEmpty())
            ? filename.trim().replaceAll("[^a-zA-Z0-9._-]+", "-")
            : "ultron-document.docx";
        try {
            String cleanB64 = base64Data.replaceFirst("^data:[^;]+;base64,", "");
            byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);
            Uri savedUri = null;
            String location = "";

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(
                    MediaStore.Downloads.RELATIVE_PATH,
                    Environment.DIRECTORY_DOWNLOADS + "/ULTRON"
                );
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                savedUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (savedUri != null) {
                    try (OutputStream os = resolver.openOutputStream(savedUri)) {
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                        }
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(savedUri, values, null, null);
                    location = "Downloads/ULTRON/" + safeName;
                }
            } else {
                File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = ctx.getCacheDir();
                File outFile = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                savedUri = Uri.fromFile(outFile);
                location = outFile.getAbsolutePath();
            }

            if (savedUri == null) {
                ret.put("saved", false);
                call.resolve(ret);
                return;
            }

            boolean openedViewer = false;
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(savedUri, mimeType);
                viewIntent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
                );
                Intent chooser = Intent.createChooser(viewIntent, "Open " + safeName);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
                openedViewer = true;
            } catch (Exception ignored) {}

            ret.put("saved", true);
            ret.put("location", location);
            ret.put("uri", savedUri.toString());
            ret.put("openedViewer", openedViewer);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("saved", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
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
    public void openAccessibilitySettings(PluginCall call) {
        UltronAccessibilityService.openAccessibilitySettings(getContext());
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void captureAndroidScreen(PluginCall call) {
        boolean includeImage = Boolean.TRUE.equals(call.getBoolean("includeImage", false));
        if (!UltronAccessibilityService.isServiceConnected()) {
            JSObject ret = new JSObject();
            ret.put("available", false);
            ret.put("accessibilityEnabled", false);
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            org.json.JSONObject snap = UltronAccessibilityService.captureScreenSnapshot(includeImage);
            JSObject ret = new JSObject();
            if (snap == null) {
                ret.put("available", false);
                ret.put("accessibilityEnabled", true);
                call.resolve(ret);
                return;
            }
            ret.put("available", true);
            ret.put("accessibilityEnabled", true);
            ret.put("width", snap.optInt("width", 1080));
            ret.put("height", snap.optInt("height", 2400));
            ret.put("activeApp", snap.optString("activeApp", ""));
            ret.put("screenText", snap.optString("screenText", ""));
            ret.put("uiElements", snap.optJSONArray("uiElements"));
            if (snap.has("imageBase64")) {
                ret.put("imageBase64", snap.optString("imageBase64", ""));
            }
            call.resolve(ret);
        }).start();
    }

    @PluginMethod
    public void executeAndroidAction(PluginCall call) {
        String actionJson = call.getString("actionJson", "");
        JSObject ret = new JSObject();
        try {
            org.json.JSONObject obj = (actionJson != null && !actionJson.trim().isEmpty())
                ? new org.json.JSONObject(actionJson)
                : call.getData();
            DeviceActionExecutor.ActionResult res =
                DeviceActionExecutor.executeDeviceActionJson(getContext(), obj);
            ret.put("executed", res.opened);
            ret.put("needsAccessibilityPermission", res.needsAccessibilityPermission);
            ret.put("message", res.statusMessage);
        } catch (Exception e) {
            ret.put("executed", false);
            ret.put("needsAccessibilityPermission", false);
            ret.put("message", e.getMessage());
        }
        call.resolve(ret);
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
        String simHint = call.getString("simHint", "");
        Integer simSlotObj = call.getInt("simSlot", 0);
        int simSlot = simSlotObj != null ? simSlotObj : 0;
        String directPhone = call.getString("phoneNumber", "");

        JSObject ret = new JSObject();
        if ((nameOrNum == null || nameOrNum.trim().isEmpty())
                && (directPhone == null || directPhone.trim().isEmpty())) {
            ret.put("initiated", false);
            call.resolve(ret);
            return;
        }

        RidingCallManager.ContactMatch match;
        List<RidingCallManager.ContactMatch> suggestions = null;
        boolean requestedRecent = RidingCallManager.isRecentCallQuery(nameOrNum);
        if (directPhone != null && !directPhone.trim().isEmpty()) {
            String safeName = (nameOrNum != null && !nameOrNum.trim().isEmpty())
                ? nameOrNum.trim()
                : directPhone.trim();
            match = new RidingCallManager.ContactMatch(safeName, directPhone.trim());
        } else {
            RidingCallManager.ContactLookupResult lookup =
                RidingCallManager.findContactLookup(ctx, nameOrNum);
            match = lookup.exactOrStrongMatch;
            suggestions = lookup.suggestions;
        }

        if (match == null) {
            boolean hasContacts = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
            boolean hasCallLog = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALL_LOG)
                == PackageManager.PERMISSION_GRANTED;
            ret.put("initiated", false);
            ret.put("notFound", true);
            ret.put("isRecent", requestedRecent);
            ret.put("needPermission", requestedRecent ? !hasCallLog : !hasContacts);
            if (suggestions != null && !suggestions.isEmpty()) {
                ret.put("needsContactConfirm", true);
                ret.put("queriedName", nameOrNum);
                JSArray suggArr = new JSArray();
                for (RidingCallManager.ContactMatch c : suggestions) {
                    JSObject o = new JSObject();
                    o.put("displayName", c.displayName);
                    o.put("phoneNumber", c.phoneNumber);
                    suggArr.put(o);
                }
                ret.put("contactSuggestions", suggArr);
            }
            call.resolve(ret);
            return;
        }

        if (simHint == null || simHint.trim().isEmpty()) {
            simHint = RidingCallManager.extractSimHint(nameOrNum);
        }

        RidingCallManager.CallPlaceResult res = RidingCallManager.placeCallWithSimHint(
            ctx,
            match.phoneNumber,
            match.displayName,
            simHint,
            simSlot
        );
        if (res.needsSimChoice && res.simOptions != null && !res.simOptions.isEmpty()) {
            ret.put("initiated", false);
            ret.put("needsChoice", true);
            ret.put("displayName", match.displayName);
            ret.put("phoneNumber", match.phoneNumber);
            ret.put("callAlreadyActive", res.callAlreadyActive);
            JSArray arr = new JSArray();
            for (RidingCallManager.SimSlot slot : res.simOptions) {
                JSObject o = new JSObject();
                o.put("slotIndex", slot.slotIndex);
                o.put("label", slot.label);
                o.put("carrierName", slot.carrierName);
                arr.put(o);
            }
            ret.put("simOptions", arr);
            call.resolve(ret);
            return;
        }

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
        status.put("accessibility", UltronAccessibilityService.isServiceConnected());
        status.put("ridingReady", contacts && phoneState && callLog && callPhone && answerCalls);
        return status;
    }

    private void resolvePendingOfflineSpeak(boolean spoken) {
        PluginCall call;
        synchronized (offlineLock) {
            call = pendingSpeakCall;
            pendingSpeakCall = null;
            activeOfflineUttId = "";
        }
        if (call != null) {
            JSObject ret = new JSObject();
            ret.put("spoken", spoken);
            call.resolve(ret);
        }
    }

    private void speakOfflineInternal(String text, float pitch) {
        if (offlineTts == null || !offlineTtsReady) {
            resolvePendingOfflineSpeak(false);
            return;
        }
        String uttId = "ultron_off_" + UUID.randomUUID().toString();
        synchronized (offlineLock) {
            activeOfflineUttId = uttId;
        }
        try {
            offlineTts.setPitch(pitch);
            offlineTts.setSpeechRate(1.02f);
            offlineTts.speak(text, TextToSpeech.QUEUE_FLUSH, null, uttId);
            // Safety resolve timeout so JS promise never hangs if engine drops callback
            pluginHandler.postDelayed(() -> {
                synchronized (offlineLock) {
                    if (!uttId.equals(activeOfflineUttId)) return;
                }
                resolvePendingOfflineSpeak(true);
            }, Math.min(18000L, Math.max(3500L, text.length() * 90L)));
        } catch (Exception e) {
            resolvePendingOfflineSpeak(false);
        }
    }

    @PluginMethod
    public void speakOffline(PluginCall call) {
        String rawText = call.getString("text", "");
        String gender = call.getString("voiceGender", "male");
        final String clean = rawText != null ? rawText.replaceAll("[*#_`~]", " ").replaceAll("\\s+", " ").trim() : "";
        if (clean.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("spoken", false);
            call.resolve(ret);
            return;
        }
        final float pitch = "female".equalsIgnoreCase(gender) ? 1.08f : 0.88f;

        resolvePendingOfflineSpeak(false);
        synchronized (offlineLock) {
            pendingSpeakCall = call;
        }

        if (offlineTts != null && offlineTtsReady) {
            speakOfflineInternal(clean, pitch);
            return;
        }

        offlineTts = new TextToSpeech(getContext(), status -> {
            offlineTtsReady = (status == TextToSpeech.SUCCESS);
            if (!offlineTtsReady || offlineTts == null) {
                resolvePendingOfflineSpeak(false);
                return;
            }
            try {
                offlineTts.setLanguage(Locale.forLanguageTag("en-IN"));
                offlineTts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) {}
                    @Override public void onDone(String utteranceId) {
                        synchronized (offlineLock) {
                            if (!utteranceId.equals(activeOfflineUttId)) return;
                        }
                        resolvePendingOfflineSpeak(true);
                    }
                    @Override @SuppressWarnings("deprecation")
                    public void onError(String utteranceId) {
                        synchronized (offlineLock) {
                            if (!utteranceId.equals(activeOfflineUttId)) return;
                        }
                        resolvePendingOfflineSpeak(false);
                    }
                });
            } catch (Exception ignored) {}
            speakOfflineInternal(clean, pitch);
        });
    }

    @PluginMethod
    public void stopOfflineSpeech(PluginCall call) {
        try {
            if (offlineTts != null) {
                offlineTts.stop();
            }
        } catch (Exception ignored) {}
        resolvePendingOfflineSpeak(false);
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        resolvePendingOfflineSpeak(false);
        try {
            if (offlineTts != null) {
                offlineTts.stop();
                offlineTts.shutdown();
                offlineTts = null;
            }
        } catch (Exception ignored) {}
        super.handleOnDestroy();
    }
}
