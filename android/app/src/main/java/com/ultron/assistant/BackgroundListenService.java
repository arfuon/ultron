package com.ultron.assistant;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class BackgroundListenService extends Service {
    public static final String ACTION_START_LISTEN = "com.ultron.assistant.ACTION_START_BG_LISTEN";
    public static final String ACTION_STOP_LISTEN = "com.ultron.assistant.ACTION_STOP_BG_LISTEN";
    public static final String EXTRA_BG_COMMAND = "ultron_bg_voice_command";
    public static final String EXTRA_VOICE_GENDER = "voiceGender";
    public static final String EXTRA_SPEECH_LANG = "speechLang";

    private static final String CHANNEL_ID = "ultron_bg_listen_channel";
    private static final int NOTIFICATION_ID = 44099;

    // Silent PCM Voice Activity Detection (VAD) prevents Google SpeechRecognizer
    // from restarting & playing mic-on chimes in a loop when the room is quiet.
    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_RMS_THRESHOLD = 950;
    private static final int VAD_REQUIRED_CONSECUTIVE_FRAMES = 3;
    private static final long COOLDOWN_AFTER_MISS_MS = 2200L;

    private static final Pattern WAKE_PATTERN = Pattern.compile(
        "(?iu)^(?:.*?\\b)?(?:hey\\s+|ok\\s+|okay\\s+|hi\\s+|hello\\s+|yo\\s+|sun\\s+|suno\\s+|bhai\\s+)?(?:ultron|ultorn|altron|electron|अल्ट्रॉन|अल्त्रों)\\b[,:\\s]*(.*)$"
    );

    private Handler mainHandler;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private volatile boolean shouldListen = false;
    private volatile boolean isDestroyed = false;
    private volatile boolean vadRunning = false;
    private Thread vadThread;
    private long lastWakeAtMs = 0L;
    private String voiceGender = "male";
    private String speechLang = "en-IN";

    @Override
    public void onCreate() {
        super.onCreate();
        mainHandler = new Handler(Looper.getMainLooper());
        ensureNotificationChannel();
        tts = new TextToSpeech(this, status -> {
            ttsReady = (status == TextToSpeech.SUCCESS);
            if (ttsReady && tts != null) {
                try {
                    tts.setLanguage(Locale.forLanguageTag("en-IN"));
                } catch (Exception ignored) {}
            }
        });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_LISTEN.equals(intent.getAction())) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        if (intent != null) {
            String g = intent.getStringExtra(EXTRA_VOICE_GENDER);
            if (g != null && !g.isEmpty()) voiceGender = g;
            String l = intent.getStringExtra(EXTRA_SPEECH_LANG);
            if (l != null && !l.isEmpty()) speechLang = l;
        }

        Notification notif = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIFICATION_ID, notif);
        }

        AlarmStore.setBgListenActive(this, true);
        shouldListen = true;
        scheduleNextVadMonitor(250L);
        return START_STICKY;
    }

    private void stopSelfCleanly() {
        shouldListen = false;
        AlarmStore.setBgListenActive(this, false);
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        stopVadMonitor();
        destroyRecognizer();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            @SuppressWarnings("deprecation")
            boolean dummy = true;
            if (dummy) stopForeground(true);
        }
        stopSelf();
    }

    private boolean isMicBusyElsewhere() {
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void scheduleNextVadMonitor(long delayMs) {
        if (!shouldListen || isDestroyed || mainHandler == null) return;
        mainHandler.removeCallbacks(startVadRunnable);
        mainHandler.postDelayed(startVadRunnable, delayMs);
    }

    private final Runnable startVadRunnable = this::startSilentVadMonitor;

    private void stopVadMonitor() {
        vadRunning = false;
        Thread t = vadThread;
        vadThread = null;
        if (t != null) {
            t.interrupt();
        }
    }

    @SuppressLint("MissingPermission")
    private void startSilentVadMonitor() {
        if (!shouldListen || isDestroyed || vadRunning) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            stopSelfCleanly();
            return;
        }
        if (isMicBusyElsewhere()) {
            scheduleNextVadMonitor(3000L);
            return;
        }

        destroyRecognizer();
        vadRunning = true;

        vadThread = new Thread(() -> {
            AudioRecord recorder = null;
            try {
                int minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufShorts = Math.max(1600, Math.max(minBuf, 3200) / 2);
                int source = MediaRecorder.AudioSource.VOICE_RECOGNITION;
                recorder = new AudioRecord(
                    source,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufShorts * 2
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    recorder.release();
                    recorder = new AudioRecord(
                        MediaRecorder.AudioSource.MIC,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufShorts * 2
                    );
                }
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    vadRunning = false;
                    // Fallback cleanly if hardware AudioRecord unavailable
                    if (mainHandler != null && shouldListen && !isDestroyed) {
                        mainHandler.postDelayed(this::startSpeechRecognitionOnce, 1200L);
                    }
                    return;
                }

                short[] pcm = new short[bufShorts];
                recorder.startRecording();
                int hotFrames = 0;

                while (vadRunning && shouldListen && !isDestroyed) {
                    if (isMicBusyElsewhere()) {
                        Thread.sleep(600L);
                        hotFrames = 0;
                        continue;
                    }
                    int read = recorder.read(pcm, 0, pcm.length);
                    if (read <= 0) {
                        Thread.sleep(60L);
                        continue;
                    }
                    long sumSq = 0;
                    for (int i = 0; i < read; i++) {
                        int s = pcm[i];
                        sumSq += (long) s * s;
                    }
                    double rms = Math.sqrt((double) sumSq / read);
                    if (rms >= VAD_RMS_THRESHOLD) {
                        hotFrames++;
                        if (hotFrames >= VAD_REQUIRED_CONSECUTIVE_FRAMES) {
                            vadRunning = false;
                            break;
                        }
                    } else {
                        hotFrames = 0;
                    }
                }
            } catch (InterruptedException ignored) {
                vadRunning = false;
            } catch (Exception ignored) {
                vadRunning = false;
            } finally {
                if (recorder != null) {
                    try {
                        if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                            recorder.stop();
                        }
                    } catch (Exception ignored) {}
                    try {
                        recorder.release();
                    } catch (Exception ignored) {}
                }
            }

            if (shouldListen && !isDestroyed && !vadRunning && mainHandler != null) {
                // Release hardware mic completely before invoking SpeechRecognizer once
                mainHandler.postDelayed(this::startSpeechRecognitionOnce, 120L);
            }
        }, "UltronSilentVad");
        vadThread.setDaemon(true);
        vadThread.start();
    }

    private void startSpeechRecognitionOnce() {
        if (!shouldListen || isDestroyed) return;
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            stopSelfCleanly();
            return;
        }
        if (isMicBusyElsewhere()) {
            scheduleNextVadMonitor(3000L);
            return;
        }

        destroyRecognizer();

        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    destroyRecognizer();
                    if (!shouldListen || isDestroyed) return;
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        stopSelfCleanly();
                        return;
                    }
                    scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
                }

                @Override
                public void onResults(Bundle results) {
                    boolean woken = handleSpeechBundle(results, true);
                    destroyRecognizer();
                    if (!woken) {
                        scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    handleSpeechBundle(partialResults, false);
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang);
            recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 2);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 2200L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2800L);
            recognizer.startListening(recIntent);
        } catch (Exception e) {
            destroyRecognizer();
            scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
        }
    }

    private boolean handleSpeechBundle(Bundle bundle, boolean isFinal) {
        if (bundle == null || !shouldListen) return false;
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches == null || matches.isEmpty()) return false;

        for (String candidate : matches) {
            if (candidate == null || candidate.trim().isEmpty()) continue;
            Matcher m = WAKE_PATTERN.matcher(candidate.trim());
            if (!m.matches()) continue;

            String tail = m.group(1) != null ? m.group(1).trim() : "";
            long now = System.currentTimeMillis();
            if (!isFinal && tail.isEmpty()) {
                continue;
            }
            if (now - lastWakeAtMs < 4000L) {
                return true;
            }
            lastWakeAtMs = now;
            onWakeDetected(tail);
            return true;
        }
        return false;
    }

    private void onWakeDetected(String command) {
        String cmdToSend = (command != null && !command.isEmpty()) ? command : "";
        AlarmStore.setPendingBgCommand(this, cmdToSend);

        stopVadMonitor();
        destroyRecognizer();
        // Pause background ear briefly while MainActivity handles Boss's voice/command
        scheduleNextVadMonitor(cmdToSend.isEmpty() ? 10000L : 5000L);

        if (ttsReady && tts != null && !isMicBusyElsewhere()) {
            try {
                String ack = "female".equals(voiceGender)
                    ? "Haan Boss, main sun rahi hoon"
                    : "Haan Boss, main sun raha hoon";
                tts.speak(ack, TextToSpeech.QUEUE_FLUSH, null, "ultron_bg_ack");
            } catch (Exception ignored) {}
        }

        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
            | Intent.FLAG_ACTIVITY_SINGLE_TOP
            | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        );
        launch.putExtra(EXTRA_BG_COMMAND, cmdToSend);
        startActivity(launch);
    }

    private void destroyRecognizer() {
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (Exception ignored) {}
            recognizer = null;
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "ULTRON Background Wake-Word",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Keeps ULTRON listening quietly for 'Hey Ultron' in background.");
            nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, BackgroundListenService.class);
        stopIntent.setAction(ACTION_STOP_LISTEN);
        PendingIntent stopPi = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("ULTRON Silent Ear Active")
            .setContentText("Listening quietly for \"Hey Ultron\" — tap to open")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Mic", stopPi)
            .build();
    }

    @Override
    public void onDestroy() {
        isDestroyed = true;
        shouldListen = false;
        AlarmStore.setBgListenActive(this, false);
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        stopVadMonitor();
        destroyRecognizer();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
