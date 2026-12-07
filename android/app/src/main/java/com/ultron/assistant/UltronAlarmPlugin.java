package com.ultron.assistant;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.app.SearchManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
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
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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

    private static final Map<String, String> KNOWN_PACKAGES = new HashMap<>();
    static {
        KNOWN_PACKAGES.put("youtube", "com.google.android.youtube");
        KNOWN_PACKAGES.put("yt", "com.google.android.youtube");
        KNOWN_PACKAGES.put("youtube music", "com.google.android.apps.youtube.music");
        KNOWN_PACKAGES.put("yt music", "com.google.android.apps.youtube.music");
        KNOWN_PACKAGES.put("spotify", "com.spotify.music");
        KNOWN_PACKAGES.put("whatsapp", "com.whatsapp");
        KNOWN_PACKAGES.put("instagram", "com.instagram.android");
        KNOWN_PACKAGES.put("insta", "com.instagram.android");
        KNOWN_PACKAGES.put("chrome", "com.android.chrome");
        KNOWN_PACKAGES.put("gmail", "com.google.android.gm");
        KNOWN_PACKAGES.put("maps", "com.google.android.apps.maps");
        KNOWN_PACKAGES.put("google maps", "com.google.android.apps.maps");
        KNOWN_PACKAGES.put("jiosaavn", "com.jio.media.jiobeats");
        KNOWN_PACKAGES.put("saavn", "com.jio.media.jiobeats");
        KNOWN_PACKAGES.put("wynk", "com.bsbportal.music");
        KNOWN_PACKAGES.put("gaana", "com.gaana");
        KNOWN_PACKAGES.put("amazon music", "com.amazon.mp3");
        KNOWN_PACKAGES.put("apple music", "com.apple.android.music");
        KNOWN_PACKAGES.put("telegram", "org.telegram.messenger");
        KNOWN_PACKAGES.put("gpay", "com.google.android.apps.nbu.paisa.user");
        KNOWN_PACKAGES.put("google pay", "com.google.android.apps.nbu.paisa.user");
        KNOWN_PACKAGES.put("phonepe", "com.phonepe.app");
        KNOWN_PACKAGES.put("paytm", "net.one97.paytm");
        KNOWN_PACKAGES.put("flipkart", "com.flipkart.android");
        KNOWN_PACKAGES.put("amazon", "in.amazon.mShop.android.shopping");
    }

    private String resolvePackageName(Context ctx, String appHint) {
        if (appHint == null || appHint.trim().isEmpty()) return null;
        String clean = appHint.trim().toLowerCase(Locale.ROOT);
        PackageManager pm = ctx.getPackageManager();

        if (clean.contains(".") && pm.getLaunchIntentForPackage(clean) != null) {
            return clean;
        }

        String known = KNOWN_PACKAGES.get(clean);
        if (known != null && pm.getLaunchIntentForPackage(known) != null) {
            return known;
        }

        // Fallback: scan installed launchable app labels
        Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
        mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
        String bestPkg = null;
        for (ResolveInfo info : apps) {
            CharSequence cs = info.loadLabel(pm);
            if (cs == null) continue;
            String label = cs.toString().toLowerCase(Locale.ROOT).trim();
            if (label.equals(clean)) {
                return info.activityInfo.packageName;
            }
            if (bestPkg == null && (label.contains(clean) || clean.contains(label))) {
                bestPkg = info.activityInfo.packageName;
            }
        }
        return bestPkg;
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        Context ctx = getContext();
        String appName = call.getString("appName", "");
        String fallbackUrl = call.getString("fallbackUrl", "");
        String clean = appName != null ? appName.trim().toLowerCase(Locale.ROOT) : "";
        JSObject ret = new JSObject();

        try {
            if ("settings".equals(clean)) {
                Intent stIntent = new Intent(Settings.ACTION_SETTINGS);
                stIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(stIntent);
                ret.put("opened", true);
                call.resolve(ret);
                return;
            }
            if ("camera".equals(clean)) {
                Intent camIntent = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
                camIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(camIntent);
                ret.put("opened", true);
                call.resolve(ret);
                return;
            }

            String pkg = resolvePackageName(ctx, clean);
            if (pkg != null) {
                Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launchIntent);
                    ret.put("opened", true);
                    ret.put("packageName", pkg);
                    call.resolve(ret);
                    return;
                }
            }

            if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
                webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(webIntent);
                ret.put("opened", true);
                ret.put("usedFallbackUrl", true);
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {}

        ret.put("opened", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void playMedia(PluginCall call) {
        Context ctx = getContext();
        String query = call.getString("query", "");
        String appName = call.getString("appName", "");
        String fallbackUrl = call.getString("fallbackUrl", "");
        JSObject ret = new JSObject();

        String cleanQuery = query != null ? query.trim() : "";
        String pkg = resolvePackageName(ctx, appName);

        try {
            if ("com.google.android.youtube".equals(pkg) && !cleanQuery.isEmpty()) {
                Intent ytIntent = new Intent(Intent.ACTION_SEARCH);
                ytIntent.setPackage(pkg);
                ytIntent.putExtra(SearchManager.QUERY, cleanQuery);
                ytIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(ytIntent);
                ret.put("opened", true);
                ret.put("packageName", pkg);
                call.resolve(ret);
                return;
            }

            if (!cleanQuery.isEmpty()) {
                Intent mediaIntent = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
                mediaIntent.putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
                mediaIntent.putExtra(SearchManager.QUERY, cleanQuery);
                if (pkg != null) {
                    mediaIntent.setPackage(pkg);
                }
                mediaIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (mediaIntent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(mediaIntent);
                    ret.put("opened", true);
                    ret.put("packageName", pkg != null ? pkg : "");
                    call.resolve(ret);
                    return;
                }
            }

            if (pkg != null) {
                Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launchIntent);
                    ret.put("opened", true);
                    ret.put("packageName", pkg);
                    call.resolve(ret);
                    return;
                }
            }

            if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
                webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(webIntent);
                ret.put("opened", true);
                ret.put("usedFallbackUrl", true);
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {}

        ret.put("opened", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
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
                ActivityCompat.requestPermissions(getActivity(), perms.toArray(new String[0]), REQ_CODE_PERMS);
            }
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("error", "Allow Microphone permission first, then tap BG MIC ON again.");
            call.resolve(ret);
            return;
        }

        String gender = call.getString("voiceGender", "male");
        String lang = call.getString("speechLang", "en-IN");
        Intent serviceIntent = new Intent(ctx, BackgroundListenService.class);
        serviceIntent.setAction(BackgroundListenService.ACTION_START_LISTEN);
        serviceIntent.putExtra(BackgroundListenService.EXTRA_VOICE_GENDER, gender);
        serviceIntent.putExtra(BackgroundListenService.EXTRA_SPEECH_LANG, lang);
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
