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
    public static final String ACTION_LISTEN_NOW = "com.ultron.assistant.ACTION_BG_LISTEN_NOW";
    public static final String ACTION_PHONE_RINGING = "com.ultron.assistant.ACTION_RIDING_PHONE_RINGING";
    public static final String ACTION_PHONE_ENDED = "com.ultron.assistant.ACTION_RIDING_PHONE_ENDED";
    public static final String EXTRA_CALLER_NUMBER = "ultron_caller_number";
    public static final String EXTRA_BG_COMMAND = "ultron_bg_voice_command";
    public static final String EXTRA_VOICE_GENDER = "voiceGender";
    public static final String EXTRA_SPEECH_LANG = "speechLang";

    private static final String CHANNEL_ID = "ultron_bg_listen_channel";
    private static final String ACTION_CHANNEL_ID = "ultron_bg_action_channel";
    private static final int NOTIFICATION_ID = 44099;
    private static final int ACTION_NOTIF_ID = 44105;
    private static final String CHAT_ENDPOINT = "https://ultron-seven-beta.vercel.app/api/chat";

    // Strict sustained-voice PCM VAD + noise backoff so ambient sound never spam-triggers Google mic chimes
    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_RMS_THRESHOLD = 3000;
    private static final int VAD_REQUIRED_CONSECUTIVE_FRAMES = 6;
    private static final long COOLDOWN_AFTER_MISS_MS = 8000L;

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
    private volatile boolean incomingCallPromptActive = false;
    private long lastRingAnnouncedAtMs = 0L;
    private Runnable pendingRingRunnable = null;
    private int consecutiveMisses = 0;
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

    private void ensureForegroundStarted() {
        Notification notif = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIFICATION_ID, notif);
        }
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

        if (intent != null && ACTION_PHONE_RINGING.equals(intent.getAction())) {
            ensureForegroundStarted();
            if (AlarmStore.isRidingModeActive(this) && mainHandler != null) {
                String rawNum = intent.getStringExtra(EXTRA_CALLER_NUMBER);
                if (pendingRingRunnable != null) {
                    mainHandler.removeCallbacks(pendingRingRunnable);
                }
                final String capturedNum = rawNum;
                pendingRingRunnable = () -> {
                    pendingRingRunnable = null;
                    handleRidingIncomingCall(capturedNum);
                };
                mainHandler.postDelayed(pendingRingRunnable, (rawNum != null && !rawNum.isEmpty()) ? 60L : 260L);
            }
            return START_STICKY;
        }

        if (intent != null && ACTION_PHONE_ENDED.equals(intent.getAction())) {
            ensureForegroundStarted();
            if (mainHandler != null && pendingRingRunnable != null) {
                mainHandler.removeCallbacks(pendingRingRunnable);
                pendingRingRunnable = null;
            }
            if (incomingCallPromptActive) {
                incomingCallPromptActive = false;
                isExecutingCommand = false;
                destroyRecognizer();
                if (shouldListen) {
                    scheduleNextVadMonitor(1500L);
                } else if (!AlarmStore.isBgListenActive(this)) {
                    stopSelfCleanly();
                    return START_NOT_STICKY;
                }
            } else if (!shouldListen && !AlarmStore.isBgListenActive(this)) {
                stopSelfCleanly();
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (intent != null && ACTION_LISTEN_NOW.equals(intent.getAction())) {
            ensureForegroundStarted();
            shouldListen = true;
            stopVadMonitor();
            destroyRecognizer();
            isExecutingCommand = true;
            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 150L);
            return START_STICKY;
        }

        if (intent != null) {
            String g = intent.getStringExtra(EXTRA_VOICE_GENDER);
            if (g != null && !g.isEmpty()) voiceGender = g;
            String l = intent.getStringExtra(EXTRA_SPEECH_LANG);
            if (l != null && !l.isEmpty()) speechLang = l;
        }

        ensureForegroundStarted();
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
            if (am.isMusicActive()) return true;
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
                    // Hardware mic is busy in another app; retry quiet VAD later instead of chiming SpeechRecognizer
                    scheduleNextVadMonitor(4000L);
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
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(false, false), 120L);
            }
        }, "UltronSilentVad");
        vadThread.setDaemon(true);
        vadThread.start();
    }

    private void handleRidingIncomingCall(String callerNumber) {
        long now = System.currentTimeMillis();
        if (incomingCallPromptActive || now - lastRingAnnouncedAtMs < 5500L) {
            return;
        }
        lastRingAnnouncedAtMs = now;
        incomingCallPromptActive = true;
        isExecutingCommand = true;
        stopVadMonitor();
        destroyRecognizer();

        String callerName = RidingCallManager.lookupIncomingCallerName(this, callerNumber);
        String prompt = callerName + " ki call aa rahi hai Boss — boliye Accept ya Decline!";
        speakText(prompt);

        waitUntilTtsDoneAndRun(() -> {
            if (!incomingCallPromptActive || isDestroyed || mainHandler == null) return;
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, true), 300L);
            }
        });
    }

    private void startSpeechRecognitionOnce(boolean directCommandMode, boolean incomingCallChoiceMode) {
        if (!shouldListen && !incomingCallChoiceMode) return;
        if (isDestroyed) return;
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            if (!incomingCallChoiceMode) stopSelfCleanly();
            return;
        }
        if (!directCommandMode && !incomingCallChoiceMode && isAudioBusy()) {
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
                    if (incomingCallChoiceMode) {
                        incomingCallPromptActive = false;
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) scheduleNextVadMonitor(2500L);
                        return;
                    }
                    if (!shouldListen || isDestroyed) {
                        isExecutingCommand = false;
                        return;
                    }
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        isExecutingCommand = false;
                        stopSelfCleanly();
                        return;
                    }
                    if (directCommandMode) {
                        if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                                || error == SpeechRecognizer.ERROR_AUDIO) {
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 600L);
                            return;
                        }
                        speakText("Awaaz clear nahi aayi Boss, dobara Hey Ultron boliyega.");
                        isExecutingCommand = false;
                        scheduleNextVadMonitor(3500L);
                        return;
                    }
                    isExecutingCommand = false;
                    consecutiveMisses = Math.min(4, consecutiveMisses + 1);
                    long backoffMs = COOLDOWN_AFTER_MISS_MS + (consecutiveMisses * 2500L);
                    scheduleNextVadMonitor(backoffMs);
                }

                @Override
                public void onResults(Bundle results) {
                    if (incomingCallChoiceMode) {
                        handleIncomingCallSpeechChoice(results);
                        destroyRecognizer();
                        return;
                    }
                    boolean handled = handleSpeechBundle(results, directCommandMode);
                    destroyRecognizer();
                    if (!handled) {
                        if (directCommandMode) {
                            speakText("Command samajh nahi aaya Boss, dobara bol dijiye.");
                            isExecutingCommand = false;
                            scheduleNextVadMonitor(3500L);
                            return;
                        }
                        isExecutingCommand = false;
                        consecutiveMisses = Math.min(4, consecutiveMisses + 1);
                        long backoffMs = COOLDOWN_AFTER_MISS_MS + (consecutiveMisses * 2500L);
                        scheduleNextVadMonitor(backoffMs);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    // Wait for final onResults so "Hey Ultron open WhatsApp" never gets truncated mid-sentence
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang);
            recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
            recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, directCommandMode ? 5500L : 2800L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, directCommandMode ? 3000L : 2600L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, directCommandMode ? 2600L : 2200L);
            recognizer.startListening(recIntent);
        } catch (Exception e) {
            destroyRecognizer();
            incomingCallPromptActive = false;
            isExecutingCommand = false;
            if (shouldListen) scheduleNextVadMonitor(COOLDOWN_AFTER_MISS_MS);
        }
    }

    private void handleIncomingCallSpeechChoice(Bundle results) {
        incomingCallPromptActive = false;
        isExecutingCommand = false;
        ArrayList<String> matches = results != null
            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            : null;
        if (matches == null || matches.isEmpty()) {
            if (shouldListen) scheduleNextVadMonitor(2500L);
            return;
        }
        String joined = String.join(" ", matches).toLowerCase(Locale.ROOT);
        if (joined.matches(".*\\b(accept|uthao|utha\\s*lo|pick|answer|receive|haan|yes|ok|le\\s*lo|kar\\s*do)\\b.*")) {
            boolean ok = RidingCallManager.acceptIncomingCall(this);
            if (!ok) {
                speakText("Accept permission missing hai Boss — phone par accept kar lein.");
            }
        } else if (joined.matches(".*\\b(decline|reject|kaat|kat|cut|mat\\s*uthao|no|nahi|nah|busy)\\b.*")) {
            boolean ok = RidingCallManager.declineIncomingCall(this);
            speakText(ok ? "Call decline kar diya Boss!" : "Decline permission missing hai Boss.");
        }
        if (shouldListen) scheduleNextVadMonitor(2500L);
    }

    private boolean handleSpeechBundle(Bundle bundle, boolean directCommandMode) {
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
            consecutiveMisses = 0;
            executeCommandInBackground(cmd);
            return true;
        }

        for (String candidate : matches) {
            if (candidate == null || candidate.trim().isEmpty()) continue;
            Matcher m = WAKE_PATTERN.matcher(candidate.trim());
            if (!m.matches()) continue;

            String tail = m.group(1) != null ? m.group(1).trim() : "";
            long now = System.currentTimeMillis();
            if (now - lastWakeAtMs < 3500L) {
                return true;
            }
            lastWakeAtMs = now;
            consecutiveMisses = 0;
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

        // Boss only said "Hey Ultron" — acknowledge briefly then allow audio HAL to settle before capturing command
        speakText("Haan Boss?");
        waitUntilTtsDoneAndRun(() -> {
            if (shouldListen && !isDestroyed && mainHandler != null) {
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 380L);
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

    private boolean tryLocalFastAppLaunch(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        if (!lower.matches(".*\\b(open|khol|kholo|kholke|launch|start)\\b.*")) {
            return false;
        }
        if (lower.matches(".*\\b(play|song|music|gaana|gana|search|alarm|reminder|website|playlist|feed|history)\\b.*")
                || lower.contains(".") || lower.contains("?")) {
            return false;
        }

        String candidate = lower
            .replaceAll("\\b(open|the|app|please|pls|plz|karo|kro|kardo|krdo|kar|do|kholo|khol|kholke|launch|start|bhai|yaar|boss|ultron)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
        // Voice STT often hears "what's app" or "whatapp" for WhatsApp
        if ("what's app".equals(candidate) || "whats app".equals(candidate)) {
            candidate = "whatsapp";
        }
        if (candidate.isEmpty()) return false;

        boolean isSpecial = "settings".equals(candidate) || "camera".equals(candidate);
        String resolvedPkg = isSpecial ? candidate : DeviceActionExecutor.resolvePackageName(this, candidate);
        if (resolvedPkg == null) return false;

        final String appLabel = candidate;
        final String pkg = resolvedPkg;
        String reply = ("female".equals(voiceGender)
            ? appLabel + " open kar rahi hoon, Boss!"
            : appLabel + " open kar raha hoon, Boss!");

        try {
            JSONObject logEntry = new JSONObject();
            logEntry.put("userText", rawCmd);
            logEntry.put("replyText", reply);
            JSONObject act = new JSONObject();
            act.put("actionType", "open_app");
            act.put("targetName", appLabel);
            act.put("appHint", appLabel);
            logEntry.put("deviceAction", act);
            logEntry.put("timestamp", System.currentTimeMillis());
            AlarmStore.appendPendingBgHistory(this, logEntry);
        } catch (Exception ignored) {}

        if (mainHandler != null) {
            mainHandler.post(() -> {
                boolean hasOverlay =
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
                DeviceActionExecutor.ActionResult res =
                    DeviceActionExecutor.launchApp(this, pkg, "");
                if (!res.opened || !hasOverlay) {
                    if (res.fallbackIntent != null) {
                        postActionFallbackNotification(appLabel, res.fallbackIntent);
                    }
                    speakText(hasOverlay ? reply : "Allow BG Launch permission chahiye Boss — notification tap karke " + appLabel + " kholein!");
                } else {
                    speakText(reply);
                }
                waitUntilTtsDoneAndRun(() -> {
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) {
                        scheduleNextVadMonitor(1200L);
                    }
                });
            });
        } else {
            isExecutingCommand = false;
        }
        return true;
    }

    private boolean tryLocalFastMediaControl(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        String mediaCmd = null;
        if (lower.matches(".*\\b(next\\s*(song|track|gaana|mix)?|agla\\s*(song|gaana|track|mix)?|skip\\s*(song|track|this)?|dusra\\s*(song|gaana))\\b.*")) {
            mediaCmd = "next";
        } else if (lower.matches(".*\\b(previous\\s*(song|track|gaana)?|pichla\\s*(song|gaana))\\b.*")) {
            mediaCmd = "previous";
        } else if (lower.matches(".*\\b(pause|stop)\\s*(music|song|gaana|video)?\\b.*")) {
            mediaCmd = "pause";
        } else if (lower.matches(".*\\b(resume|unpause)\\s*(music|song|gaana|video)?\\b.*")) {
            mediaCmd = "play";
        }
        if (mediaCmd == null) return false;

        boolean onlyIfActive = "next".equals(mediaCmd) || "previous".equals(mediaCmd);
        if (!DeviceActionExecutor.dispatchMediaKey(this, mediaCmd, onlyIfActive)) {
            // If no media is playing right now for "next", fall through to /api/chat Mix Radio starter
            return false;
        }

        final String reply = "next".equals(mediaCmd)
            ? "Next track laga diya hai, Boss!"
            : "previous".equals(mediaCmd)
            ? "Previous track laga diya hai, Boss!"
            : "pause".equals(mediaCmd)
            ? "Playback pause kar diya hai, Boss!"
            : "Playback resume kar diya hai, Boss!";

        if (mainHandler != null) {
            mainHandler.post(() -> {
                speakText(reply);
                waitUntilTtsDoneAndRun(() -> {
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) {
                        scheduleNextVadMonitor(1000L);
                    }
                });
            });
        } else {
            isExecutingCommand = false;
        }
        return true;
    }

    private boolean tryLocalFastPhoneCall(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        if (!lower.matches(".*\\b(call|dial|phone\\s*lagao|phone\\s*karo)\\b.*")
                || lower.matches(".*\\b(alarm|reminder)\\b.*")) {
            return false;
        }
        String targetName = lower
            .replaceAll("\\b(call|another|person|second|dusre|ko|se|dial|phone|lagao|laga|karo|kro|kardo|krdo|please|pls|plz|bhai|yaar|boss|ultron|and|merge|the|conference|bhi|on|me)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (targetName.length() < 2) return false;

        RidingCallManager.ContactMatch match =
            RidingCallManager.findContactByNameOrNumber(this, targetName);
        if (match == null) {
            boolean hasContacts = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
            String errReply = hasContacts
                ? "Contacts mein " + targetName + " nahi mila Boss."
                : "Contacts permission chahiye Boss — Riding Mode ke permissions grant kar dein.";
            if (mainHandler != null) {
                mainHandler.post(() -> {
                    speakText(errReply);
                    waitUntilTtsDoneAndRun(() -> {
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1000L);
                    });
                });
            }
            return true;
        }

        RidingCallManager.CallPlaceResult callRes =
            RidingCallManager.placeCall(this, match.phoneNumber, match.displayName);

        final String reply;
        if (callRes.callAlreadyActive) {
            reply = match.displayName + " ko doosri call dial kar raha hoon Boss — Android auto-merge allow nahi karta, dialer par Merge tap kar dein.";
        } else if (!callRes.initiated && callRes.intent != null) {
            postActionFallbackNotification("Call " + match.displayName, callRes.intent);
            reply = match.displayName + " ko call karne ke liye notification tap karein ya Allow BG Launch ON karein, Boss.";
        } else {
            reply = match.displayName + " ko call laga raha hoon, Boss!";
        }

        if (mainHandler != null) {
            mainHandler.post(() -> {
                speakText(reply);
                waitUntilTtsDoneAndRun(() -> {
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1200L);
                });
            });
        } else {
            isExecutingCommand = false;
        }
        return true;
    }

    private void executeCommandInBackground(String cmd) {
        isExecutingCommand = true;
        if (tryLocalFastMediaControl(cmd)) {
            return;
        }
        if (tryLocalFastPhoneCall(cmd)) {
            return;
        }
        if (tryLocalFastAppLaunch(cmd)) {
            return;
        }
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
                payload.put("ridingMode", AlarmStore.isRidingModeActive(this));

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

        Intent speakIntent = new Intent(this, BackgroundListenService.class);
        speakIntent.setAction(ACTION_LISTEN_NOW);
        PendingIntent speakPi = PendingIntent.getService(
            this,
            2,
            speakIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("ULTRON Silent Ear Active")
            .setContentText("Say \"Hey Ultron\" or tap Speak Command")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentPi)
            .addAction(android.R.drawable.ic_btn_speak_now, "Speak Command", speakPi)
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
