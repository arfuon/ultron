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
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class BackgroundListenService extends Service {
    public static final String ACTION_START_LISTEN = "com.ultron.assistant.ACTION_START_BG_LISTEN";
    public static final String ACTION_STOP_LISTEN = "com.ultron.assistant.ACTION_STOP_BG_LISTEN";
    public static final String EXTRA_BG_COMMAND = "ultron_bg_voice_command";
    public static final String EXTRA_VOICE_GENDER = "voiceGender";
    public static final String EXTRA_SPEECH_LANG = "speechLang";

    private static final String CHANNEL_ID = "ultron_bg_listen_channel";
    private static final String ACTION_CHANNEL_ID = "ultron_bg_action_channel";
    private static final int NOTIFICATION_ID = 44099;
    private static final int ACTION_NOTIF_ID = 44105;
    private static final String CHAT_ENDPOINT = "https://ultron-seven-beta.vercel.app/api/chat";

    // High-threshold silent PCM VAD so room ambient sound / TV / fan never trigger Google mic chimes
    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_RMS_THRESHOLD = 2200;
    private static final int VAD_REQUIRED_CONSECUTIVE_FRAMES = 4;
    private static final long COOLDOWN_AFTER_MISS_MS = 4800L;

    private static final Pattern WAKE_PATTERN = Pattern.compile(
        "(?iu)^(?:.*?\\b)?(?:hey\\s+|ok\\s+|okay\\s+|hi\\s+|hello\\s+|yo\\s+|sun\\s+|suno\\s+|bhai\\s+)?(?:ultron|ultorn|altron|electron|अल्ट्रॉन|अल्त्रों)\\b[,:\\s]*(.*)$"
    );

    private Handler mainHandler;
    private ExecutorService networkExecutor;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean shouldListen = false;
    private volatile boolean isDestroyed = false;
    private volatile boolean vadRunning = false;
    private volatile boolean isExecutingCommand = false;
    private Thread vadThread;
    private long lastWakeAtMs = 0L;
    private String voiceGender = "male";
    private String speechLang = "en-IN";

    @Override
    public void onCreate() {
        super.onCreate();
        mainHandler = new Handler(Looper.getMainLooper());
        networkExecutor = Executors.newSingleThreadExecutor();
        ensureNotificationChannels();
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
        scheduleNextVadMonitor(400L);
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

    private boolean isAudioBusy() {
        if (isExecutingCommand) return true;
        try {
            if (tts != null && tts.isSpeaking()) return true;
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
        if (isAudioBusy()) {
            scheduleNextVadMonitor(1200L);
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
                recorder = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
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
                    if (mainHandler != null && shouldListen && !isDestroyed) {
                        mainHandler.postDelayed(() -> startSpeechRecognitionOnce(false), 1800L);
                    }
                    return;
                }

                short[] pcm = new short[bufShorts];
                recorder.startRecording();
                int hotFrames = 0;

                while (vadRunning && shouldListen && !isDestroyed) {
                    if (isAudioBusy()) {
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

            if (shouldListen && !isDestroyed && !vadRunning && !isAudioBusy() && mainHandler != null) {
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(false), 120L);
            }
        }, "UltronSilentVad");
        vadThread.setDaemon(true);
        vadThread.start();
    }

    private void startSpeechRecognitionOnce(boolean directCommandMode) {
        if (!shouldListen || isDestroyed) return;
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            stopSelfCleanly();
            return;
        }
        if (!directCommandMode && isAudioBusy()) {
            scheduleNextVadMonitor(1500L);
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
                    isExecutingCommand = false;
                    if (!shouldListen || isDestroyed) return;
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        stopSelfCleanly();
                        return;
                    }
                    scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
                }

                @Override
                public void onResults(Bundle results) {
                    boolean handled = handleSpeechBundle(results, true, directCommandMode);
                    destroyRecognizer();
                    if (!handled) {
                        isExecutingCommand = false;
                        scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    if (!directCommandMode) {
                        handleSpeechBundle(partialResults, false, false);
                    }
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang);
            recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, !directCommandMode);
            recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 2);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, directCommandMode ? 3200L : 2200L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, directCommandMode ? 2200L : 2600L);
            recognizer.startListening(recIntent);
        } catch (Exception e) {
            destroyRecognizer();
            isExecutingCommand = false;
            scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
        }
    }

    private boolean handleSpeechBundle(Bundle bundle, boolean isFinal, boolean directCommandMode) {
        if (bundle == null || !shouldListen) return false;
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches == null || matches.isEmpty()) return false;

        if (directCommandMode) {
            String cmd = matches.get(0) != null ? matches.get(0).trim() : "";
            if (cmd.isEmpty()) return false;
            Matcher m = WAKE_PATTERN.matcher(cmd);
            if (m.matches() && m.group(1) != null && !m.group(1).trim().isEmpty()) {
                cmd = m.group(1).trim();
            }
            executeCommandInBackground(cmd);
            return true;
        }

        for (String candidate : matches) {
            if (candidate == null || candidate.trim().isEmpty()) continue;
            Matcher m = WAKE_PATTERN.matcher(candidate.trim());
            if (!m.matches()) continue;

            String tail = m.group(1) != null ? m.group(1).trim() : "";
            long now = System.currentTimeMillis();
            if (!isFinal && tail.isEmpty()) {
                continue;
            }
            if (now - lastWakeAtMs < 3500L) {
                return true;
            }
            lastWakeAtMs = now;
            onWakeDetected(tail);
            return true;
        }
        return false;
    }

    private void onWakeDetected(String command) {
        stopVadMonitor();
        destroyRecognizer();
        isExecutingCommand = true;

        String cleanCmd = command != null ? command.trim() : "";
        if (!cleanCmd.isEmpty()) {
            executeCommandInBackground(cleanCmd);
            return;
        }

        // Boss only said "Hey Ultron" — acknowledge briefly then capture the follow-up command directly
        speakText("Haan Boss?");
        waitUntilTtsDoneAndRun(() -> {
            if (shouldListen && !isDestroyed) {
                startSpeechRecognitionOnce(true);
            } else {
                isExecutingCommand = false;
            }
        });
    }

    private void speakText(String text) {
        if (!ttsReady || tts == null || text == null || text.trim().isEmpty()) return;
        String clean = text
            .replaceAll("[*`#_>~]+", " ")
            .replaceAll("https?://\\S+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (clean.isEmpty()) return;
        try {
            tts.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "ultron_bg_reply_" + System.currentTimeMillis());
        } catch (Exception ignored) {}
    }

    private void waitUntilTtsDoneAndRun(Runnable action) {
        if (mainHandler == null) return;
        final long startMs = System.currentTimeMillis();
        Runnable check = new Runnable() {
            @Override
            public void run() {
                boolean speaking = tts != null && tts.isSpeaking();
                if (!speaking || System.currentTimeMillis() - startMs > 6000L) {
                    action.run();
                } else {
                    mainHandler.postDelayed(this, 180L);
                }
            }
        };
        mainHandler.postDelayed(check, 350L);
    }

    private void executeCommandInBackground(String cmd) {
        isExecutingCommand = true;
        if (networkExecutor == null || networkExecutor.isShutdown()) {
            networkExecutor = Executors.newSingleThreadExecutor();
        }

        networkExecutor.execute(() -> {
            String replyText = "";
            String speakableText = "";
            JSONObject deviceActionObj = null;
            JSONObject reminderActionObj = null;

            try {
                URL url = new URL(CHAT_ENDPOINT);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(20000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Accept", "application/json");

                JSONObject payload = new JSONObject();
                payload.put("message", cmd);
                payload.put("voiceGender", voiceGender);
                payload.put("timeZone", TimeZone.getDefault().getID());

                byte[] bodyBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bodyBytes);
                }

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) {
                            sb.append(line);
                        }
                    }
                    JSONObject json = new JSONObject(sb.toString());
                    replyText = json.optString("reply", "").trim();
                    speakableText = json.optString("ttsText", "").trim();
                    if (speakableText.isEmpty()) speakableText = replyText;
                    deviceActionObj = json.optJSONObject("deviceAction");
                    reminderActionObj = json.optJSONObject("reminderAction");
                }
                conn.disconnect();
            } catch (Exception ignored) {}

            final String finalReply = !replyText.isEmpty()
                ? replyText
                : "Network weak lag raha hai Boss, ek baar dobara boliye.";
            final String finalSpeak = !speakableText.isEmpty() ? speakableText : finalReply;
            final JSONObject finalDeviceAction = deviceActionObj;
            final JSONObject finalReminderAction = reminderActionObj;

            // Schedule native alarm immediately if a reminder was created
            if (finalReminderAction != null) {
                try {
                    String rid = finalReminderAction.optString("id", "rem_bg_" + System.currentTimeMillis());
                    String title = finalReminderAction.optString("title", cmd);
                    String dueIso = finalReminderAction.optString("dueAtIso", "");
                    long dueMs = parseIsoToMillis(dueIso);
                    if (dueMs > System.currentTimeMillis() - 5000L) {
                        JSONObject nativeAlarm = new JSONObject();
                        nativeAlarm.put("id", rid);
                        nativeAlarm.put("title", title);
                        nativeAlarm.put("triggerAtMs", dueMs);
                        nativeAlarm.put("dueAtIso", dueIso);
                        nativeAlarm.put("leadMinutes", finalReminderAction.optInt("leadMinutes", 0));
                        nativeAlarm.put("source", finalReminderAction.optString("source", "task"));
                        AlarmStore.upsertAlarm(this, nativeAlarm);
                        AlarmScheduler.schedule(this, nativeAlarm);
                    }
                } catch (Exception ignored) {}
            }

            // Save background exchange so UI Command Log shows it next time Boss opens ULTRON
            try {
                JSONObject logEntry = new JSONObject();
                logEntry.put("userText", cmd);
                logEntry.put("replyText", finalReply);
                if (finalDeviceAction != null) logEntry.put("deviceAction", finalDeviceAction);
                if (finalReminderAction != null) logEntry.put("reminderAction", finalReminderAction);
                logEntry.put("timestamp", System.currentTimeMillis());
                AlarmStore.appendPendingBgHistory(this, logEntry);
            } catch (Exception ignored) {}

            if (mainHandler != null) {
                mainHandler.post(() -> {
                    speakText(finalSpeak);

                    if (finalDeviceAction != null) {
                        boolean hasOverlay =
                            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
                        DeviceActionExecutor.ActionResult res =
                            DeviceActionExecutor.executeDeviceActionJson(this, finalDeviceAction);
                        if (!res.opened || !hasOverlay) {
                            String label = finalDeviceAction.optString("targetName", "Action");
                            if (res.fallbackIntent != null) {
                                postActionFallbackNotification(label, res.fallbackIntent);
                            }
                        }
                    }

                    waitUntilTtsDoneAndRun(() -> {
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) {
                            scheduleNextVadMonitor(800L);
                        }
                    });
                });
            } else {
                isExecutingCommand = false;
            }
        });
    }

    private long parseIsoToMillis(String iso) {
        if (iso == null || iso.trim().isEmpty()) return -1L;
        String clean = iso.trim();
        String[] patterns = new String[] {
            "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
            "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd'T'HH:mm:ss"
        };
        for (String p : patterns) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(p, Locale.US);
                if (p.endsWith("'Z'")) {
                    sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                }
                Date d = sdf.parse(clean);
                if (d != null) return d.getTime();
            } catch (Exception ignored) {}
        }
        return -1L;
    }

    private void postActionFallbackNotification(String targetName, Intent targetIntent) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            PendingIntent pi = PendingIntent.getActivity(
                this,
                ACTION_NOTIF_ID,
                targetIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification notif = new NotificationCompat.Builder(this, ACTION_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("ULTRON Ready: " + targetName)
                .setContentText("Tap to open immediately (grant Overlay permission for auto-launch)")
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi)
                .build();
            nm.notify(ACTION_NOTIF_ID, notif);
        } catch (Exception ignored) {}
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

    private void ensureNotificationChannels() {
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

            NotificationChannel actionCh = new NotificationChannel(
                ACTION_CHANNEL_ID,
                "ULTRON Background Actions",
                NotificationManager.IMPORTANCE_HIGH
            );
            actionCh.setDescription("Quick-tap launcher when Android blocks background app opening.");
            nm.createNotificationChannel(actionCh);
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
            .setContentText("Listening quietly for \"Hey Ultron\" in background")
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
        if (networkExecutor != null) {
            networkExecutor.shutdownNow();
            networkExecutor = null;
        }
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
