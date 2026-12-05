package com.ultron.assistant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;

public class CallRingService extends Service {
    public static final String ACTION_START_RING = "com.ultron.assistant.ACTION_START_RING";
    public static final String ACTION_STOP_RING = "com.ultron.assistant.ACTION_STOP_RING";
    public static final String ACTION_SNOOZE_RING = "com.ultron.assistant.ACTION_SNOOZE_RING";
    private static final String CHANNEL_ID = "ultron_incoming_call_v2";
    private static final int NOTIFICATION_ID = 7701;
    private static final long MAX_RING_MS = 60_000L;

    private MediaPlayer mediaPlayer;
    private Ringtone systemRingtone;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private Vibrator vibrator;
    private final Handler timeoutHandler = new Handler(Looper.getMainLooper());
    private final Runnable timeoutRunnable = this::stopRingingAndSelf;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_RING.equals(intent.getAction())) {
            stopRingingAndSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_SNOOZE_RING.equals(intent.getAction())) {
            String snoozeTitle = intent.getStringExtra("snoozeTitle");
            String snoozeSource = intent.getStringExtra("snoozeSource");
            scheduleQuickSnooze(
                snoozeTitle != null && !snoozeTitle.isEmpty() ? snoozeTitle : "Scheduled Reminder",
                snoozeSource != null && !snoozeSource.isEmpty() ? snoozeSource : "manual"
            );
            stopRingingAndSelf();
            return START_NOT_STICKY;
        }

        String alarmJson = intent != null ? intent.getStringExtra("alarmJson") : null;
        String title = "Scheduled Reminder";
        String source = "manual";
        try {
            if (alarmJson != null && !alarmJson.isEmpty()) {
                JSONObject obj = new JSONObject(alarmJson);
                String parsedTitle = obj.optString("title", "");
                if (!parsedTitle.isEmpty()) {
                    title = parsedTitle;
                }
                String parsedSource = obj.optString("source", "");
                if (!parsedSource.isEmpty()) {
                    source = parsedSource;
                }
            }
        } catch (Exception ignored) {}

        ensureChannel();

        Intent fullScreenIntent = new Intent(this, IncomingCallActivity.class);
        fullScreenIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        if (alarmJson != null) {
            fullScreenIntent.putExtra("alarmJson", alarmJson);
        }

        PendingIntent fullScreenPi = PendingIntent.getActivity(
            this,
            7702,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent answerIntent = new Intent(this, IncomingCallActivity.class);
        answerIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        if (alarmJson != null) {
            answerIntent.putExtra("alarmJson", alarmJson);
        }
        answerIntent.putExtra("autoAnswer", true);

        PendingIntent answerPi = PendingIntent.getActivity(
            this,
            7703,
            answerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent snoozeIntent = new Intent(this, CallRingService.class);
        snoozeIntent.setAction(ACTION_SNOOZE_RING);
        snoozeIntent.putExtra("snoozeTitle", title);
        snoozeIntent.putExtra("snoozeSource", source);
        PendingIntent snoozePi = PendingIntent.getService(
            this,
            7705,
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent declineIntent = new Intent(this, CallRingService.class);
        declineIntent.setAction(ACTION_STOP_RING);
        PendingIntent declinePi = PendingIntent.getService(
            this,
            7704,
            declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Bitmap largeIcon = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setColor(0xFF00E5FF)
            .setColorized(true)
            .setContentTitle("ULTRON // INCOMING NEURAL CALL")
            .setContentText(title)
            .setSubText("2-WAY ENCRYPTED VOICE LINK")
            .setStyle(
                new NotificationCompat.BigTextStyle()
                    .bigText(title + "\nTap Answer Call to launch live 2-way voice briefing.")
                    .setBigContentTitle("ULTRON // INCOMING NEURAL CALL")
            )
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true)
            .addAction(0, "Answer Call", answerPi)
            .addAction(0, "Snooze 5m", snoozePi)
            .addAction(0, "Decline", declinePi);

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }

        Notification notif = builder.build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            );
        } else {
            startForeground(NOTIFICATION_ID, notif);
        }

        startRingtoneAndVibration();
        timeoutHandler.removeCallbacks(timeoutRunnable);
        timeoutHandler.postDelayed(timeoutRunnable, MAX_RING_MS);

        try {
            startActivity(fullScreenIntent);
        } catch (Exception ignored) {
            // FullScreenIntent wakes and launches activity over lock screen when locked
        }

        return START_NOT_STICKY;
    }

    private void scheduleQuickSnooze(String title, String source) {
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
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "ULTRON Incoming Reminder Calls",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Full-screen ringing alerts for scheduled reminders");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setBypassDnd(true);
        nm.createNotificationChannel(channel);
    }

    private AudioAttributes buildAudioAttributes() {
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        int alarmVol = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_ALARM) : 1;
        int ringVol = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_RING) : 0;

        int usage = (alarmVol == 0 && ringVol > 0)
            ? AudioAttributes.USAGE_NOTIFICATION_RINGTONE
            : AudioAttributes.USAGE_ALARM;

        return new AudioAttributes.Builder()
            .setUsage(usage)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    }

    private void requestFocus(AudioAttributes attrs) {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(attrs)
                    .build();
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                audioManager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_ALARM,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                );
            }
        } catch (Exception ignored) {}
    }

    private boolean tryPlayUriWithMediaPlayer(Uri uri, AudioAttributes attrs) {
        if (uri == null) return false;
        MediaPlayer mp = null;
        try {
            mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(this, uri);
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            mediaPlayer = mp;
            return true;
        } catch (Exception e) {
            if (mp != null) {
                try {
                    mp.release();
                } catch (Exception ignored) {}
            }
            return false;
        }
    }

    private boolean tryPlayUriWithRingtoneManager(Uri uri, AudioAttributes attrs) {
        if (uri == null) return false;
        try {
            Ringtone r = RingtoneManager.getRingtone(this, uri);
            if (r == null) return false;
            r.setAudioAttributes(attrs);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                r.setLooping(true);
            }
            r.play();
            if (r.isPlaying()) {
                systemRingtone = r;
                return true;
            }
            // Some OEMs return isPlaying()=false transiently right after play(); keep handle if no exception
            systemRingtone = r;
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean tryPlayBuiltInUltronRingtone(AudioAttributes attrs) {
        MediaPlayer mp = null;
        try {
            AssetFileDescriptor afd = getResources().openRawResourceFd(R.raw.ultron_ringtone);
            if (afd == null) return false;
            mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            mediaPlayer = mp;
            return true;
        } catch (Exception e) {
            if (mp != null) {
                try {
                    mp.release();
                } catch (Exception ignored) {}
            }
            return false;
        }
    }

    private void startRingtoneAndVibration() {
        stopRingtoneAndVibration();

        AudioAttributes attrs = buildAudioAttributes();
        requestFocus(attrs);

        String mode = AlarmStore.getRingtoneMode(this);
        boolean started = false;

        if (AlarmStore.RINGTONE_MODE_CUSTOM.equals(mode)) {
            String customUriStr = AlarmStore.getCustomRingtoneUri(this);
            if (customUriStr != null && !customUriStr.isEmpty()) {
                Uri customUri = Uri.parse(customUriStr);
                started = tryPlayUriWithMediaPlayer(customUri, attrs);
                if (!started) {
                    started = tryPlayUriWithRingtoneManager(customUri, attrs);
                }
            }
        } else if (AlarmStore.RINGTONE_MODE_PHONE.equals(mode)) {
            Uri phoneUri = RingtoneManager.getActualDefaultRingtoneUri(
                this,
                RingtoneManager.TYPE_RINGTONE
            );
            if (phoneUri == null) {
                phoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            }
            // RingtoneManager uses Android's privileged IRingtonePlayer so OEM/scoped custom phone ringtones still play
            started = tryPlayUriWithRingtoneManager(phoneUri, attrs);
            if (!started) {
                started = tryPlayUriWithMediaPlayer(phoneUri, attrs);
            }
            if (!started) {
                Uri alarmUri = RingtoneManager.getActualDefaultRingtoneUri(
                    this,
                    RingtoneManager.TYPE_ALARM
                );
                started = tryPlayUriWithRingtoneManager(alarmUri, attrs);
            }
        }

        if (!started) {
            tryPlayBuiltInUltronRingtone(attrs);
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) {
                    vibrator = vm.getDefaultVibrator();
                }
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }

            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = new long[] { 0L, 700L, 500L };
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopRingtoneAndVibration() {
        if (systemRingtone != null) {
            try {
                if (systemRingtone.isPlaying()) {
                    systemRingtone.stop();
                }
            } catch (Exception ignored) {}
            systemRingtone = null;
        }
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (Exception ignored) {}
            try {
                mediaPlayer.release();
            } catch (Exception ignored) {}
            mediaPlayer = null;
        }
        if (audioManager != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                    audioManager.abandonAudioFocusRequest(audioFocusRequest);
                    audioFocusRequest = null;
                }
            } catch (Exception ignored) {}
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
        }
    }

    private void stopRingingAndSelf() {
        timeoutHandler.removeCallbacks(timeoutRunnable);
        stopRingtoneAndVibration();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        timeoutHandler.removeCallbacks(timeoutRunnable);
        stopRingtoneAndVibration();
        super.onDestroy();
    }
}
