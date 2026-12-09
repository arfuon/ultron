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
import android.content.res.AssetManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;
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
import android.speech.tts.UtteranceProgressListener;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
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
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

public class BackgroundListenService extends Service {
    public static final String ACTION_START_LISTEN = "com.ultron.assistant.ACTION_START_BG_LISTEN";
    public static final String ACTION_STOP_LISTEN = "com.ultron.assistant.ACTION_STOP_BG_LISTEN";
    public static final String ACTION_PAUSE_LISTEN = "com.ultron.assistant.ACTION_PAUSE_BG_LISTEN";
    public static final String ACTION_RESUME_LISTEN = "com.ultron.assistant.ACTION_RESUME_BG_LISTEN";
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
    private static final String VOSK_ASSET_DIR = "vosk-model-en-in";
    private static final String VOSK_MODEL_ZIP_URL = "https://alphacephei.com/vosk/models/vosk-model-small-en-in-0.4.zip";

    // High-pass wind-filtered PCM VAD + speech-band ZCR so bike wind & rumble never spam-trigger Google mic chimes
    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_HP_RMS_THRESHOLD_NORMAL = 650;
    private static final int VAD_HP_RMS_THRESHOLD_RIDING = 500;
    private static final int VAD_HP_RMS_THRESHOLD_SPEAKER_MUSIC = 1200;
    private static final double VAD_HP_RATIO_MIN = 0.16;
    private static final double VAD_ZCR_MIN = 0.030;
    private static final double VAD_ZCR_MAX = 0.36;
    private static final int VAD_REQUIRED_CONSECUTIVE_FRAMES = 4;
    private static final int VAD_REQUIRED_FRAMES_SPEAKER_MUSIC = 5;
    private static final long COOLDOWN_AFTER_MISS_MS = 2200L;
    private static final long COOLDOWN_AFTER_SPEAKER_MUSIC_MISS_MS = 7000L;

    private static final Pattern WAKE_PATTERN = Pattern.compile(
        "(?iu)^(?:.*?\\b)?(?:hey\\s+|he\\s+|hi\\s+|hello\\s+|ok\\s+|okay\\s+|yo\\s+|sun\\s+|suno\\s+|oye\\s+|bhai\\s+)?(?:ultron|ultorn|ultran|ultro|ultrom|ultram|altron|altran|altram|eltron|oltron|oltran|alltron|electron|old\\s+tron|all\\s+tron|hello\\s+tron|alt\\s+run|ultra\\s+on|ultra\\s+one|अल्ट्रॉन|अल्त्रों|अल्ट्रोन|अल्ट्रान|अल्टरन|ओल्ट्रॉन|एल्ट्रॉन)\\b[,:.!?\\s]*(.*)$"
    );

    private static final Pattern SILENT_INTERRUPT_PATTERN = Pattern.compile(
        "(?iu)^(?:please\\s+|bhai\\s+|yaar\\s+|ultron\\s+|oye\\s+)*(?:stop(?:\\s+it|\\s+speaking|\\s+talking|\\s+now)?|shut\\s*up|shutup|quiet|silence|bas(?:\\s+karo|\\s+kar|\\s+bhai)?|band\\s+karo|chup(?:\\s+raho|\\s+ho\\s+jao)?|बस(?:\\s+करो)?|बंद\\s+करो|चुप(?:\\s+रहो)?|स्टॉप)[!.,?\\s]*$"
    );
    private static final Pattern BARGE_IN_RESUME_PATTERN = Pattern.compile(
        "(?iu)^(?:please\\s+|bhai\\s+|yaar\\s+|oye\\s+)*(?:ruko|ruk(?:\\s+ja|\\s+jao)?|rukiye|wait|hold\\s+on|excuse\\s+me|one\\s+second|ek\\s+minute|suno|sun(?:\\s+bhai)?|रुको|रुक\\s+जाओ|रुकिए|सुनो|वेट)[,:!.\\s]*(.*)$"
    );

    private Handler mainHandler;
    private ExecutorService networkExecutor;
    private static volatile BackgroundListenService activeInstance = null;
    private volatile AudioRecord activeVadRecorder = null;
    private ExecutorService modelLoaderExecutor;
    private volatile Model voskModel = null;
    private volatile boolean voskLoading = false;
    private volatile String lastVoskError = "";
    private volatile String lastVoskHeardDebug = "";
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean shouldListen = false;
    private volatile boolean pausedForUiMic = false;
    private volatile boolean isDestroyed = false;
    private volatile boolean vadRunning = false;
    private volatile boolean isExecutingCommand = false;
    private volatile boolean incomingCallPromptActive = false;
    private volatile boolean btScoActive = false;
    private volatile boolean allowBargeInDuringTts = false;
    private volatile String lastSpokenLower = "";
    private volatile int directRetryCount = 0;
    private volatile String lastUtteranceId = "";
    private volatile Runnable pendingTtsCallback = null;
    private Runnable pendingTtsTimeout = null;
    private AudioFocusRequest duckFocusRequest = null;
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
        activeInstance = this;
        mainHandler = new Handler(Looper.getMainLooper());
        networkExecutor = Executors.newSingleThreadExecutor();
        modelLoaderExecutor = Executors.newSingleThreadExecutor();
        ensureNotificationChannels();
        ensureVoskModelAsync();
        tts = new TextToSpeech(this, status -> {
            ttsReady = (status == TextToSpeech.SUCCESS);
            if (ttsReady && tts != null) {
                try {
                    tts.setLanguage(Locale.forLanguageTag("en-IN"));
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String utteranceId) {}

                        @Override
                        public void onDone(String utteranceId) {
                            firePendingTtsCallbackIfMatched(utteranceId);
                        }

                        @Override
                        @SuppressWarnings("deprecation")
                        public void onError(String utteranceId) {
                            firePendingTtsCallbackIfMatched(utteranceId);
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
                            firePendingTtsCallbackIfMatched(utteranceId);
                        }
                    });
                } catch (Exception ignored) {}
            }
        });
    }

    private void firePendingTtsCallbackIfMatched(String utteranceId) {
        if (mainHandler == null) return;
        mainHandler.post(() -> {
            if (utteranceId == null || utteranceId.equals(lastUtteranceId)) {
                if (pendingTtsTimeout != null) {
                    mainHandler.removeCallbacks(pendingTtsTimeout);
                    pendingTtsTimeout = null;
                }
                Runnable cb = pendingTtsCallback;
                pendingTtsCallback = null;
                if (cb != null) {
                    cb.run();
                }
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

        if (intent != null && ACTION_PAUSE_LISTEN.equals(intent.getAction())) {
            ensureForegroundStarted();
            pausedForUiMic = true;
            if (mainHandler != null) {
                mainHandler.removeCallbacks(startVadRunnable);
            }
            stopVadMonitor();
            stopTts();
            destroyRecognizer();
            isExecutingCommand = false;
            updateNotificationStatus();
            return START_STICKY;
        }

        if (intent != null && ACTION_RESUME_LISTEN.equals(intent.getAction())) {
            ensureForegroundStarted();
            pausedForUiMic = false;
            if (AlarmStore.isBgListenActive(this)) {
                shouldListen = true;
                scheduleNextVadMonitor(250L);
            }
            updateNotificationStatus();
            return START_STICKY;
        }

        if (intent != null && ACTION_LISTEN_NOW.equals(intent.getAction())) {
            ensureForegroundStarted();
            pausedForUiMic = false;
            shouldListen = true;
            stopVadMonitor();
            stopTts();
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
        pausedForUiMic = false;
        AlarmStore.setBgListenActive(this, true);
        shouldListen = true;
        scheduleNextVadMonitor(350L);
        updateNotificationStatus();
        return START_STICKY;
    }

    private void stopTts() {
        allowBargeInDuringTts = false;
        lastSpokenLower = "";
        lastUtteranceId = "";
        pendingTtsCallback = null;
        if (mainHandler != null && pendingTtsTimeout != null) {
            mainHandler.removeCallbacks(pendingTtsTimeout);
            pendingTtsTimeout = null;
        }
        if (tts != null) {
            try {
                tts.stop();
            } catch (Exception ignored) {}
        }
    }

    private void stopSelfCleanly() {
        shouldListen = false;
        AlarmStore.setBgListenActive(this, false);
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        stopVadMonitor();
        stopTts();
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

    private boolean isHeadsetConnected(AudioManager am) {
        if (am == null) return false;
        try {
            AudioDeviceInfo[] outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            for (AudioDeviceInfo dev : outputs) {
                int type = dev.getType();
                if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                        || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                        || type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                        || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                        || type == AudioDeviceInfo.TYPE_USB_HEADSET
                        || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && type == AudioDeviceInfo.TYPE_BLE_HEADSET)) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private boolean isAudioBusy() {
        if (isExecutingCommand) return true;
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            boolean headsetConnected = isHeadsetConnected(am);
            if (tts != null && tts.isSpeaking()) {
                // On headset/earphones, allow silent VAD to listen for user barge-in ("Ruko" / "Stop" / "Hey Ultron")
                if (!(allowBargeInDuringTts && headsetConnected)) {
                    return true;
                }
            }
            if (am == null) return false;
            int mode = am.getMode();
            if (!btScoActive && (mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION)) {
                return true;
            }
            return false;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void requestTransientDuckFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (duckFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    duckFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs)
                        .setAcceptsDelayedFocusGain(false)
                        .build();
                }
                am.requestAudioFocus(duckFocusRequest);
            } else {
                @SuppressWarnings("deprecation")
                int res = am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception ignored) {}
    }

    private void abandonTransientDuckFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (duckFocusRequest != null) {
                    am.abandonAudioFocusRequest(duckFocusRequest);
                }
            } else {
                @SuppressWarnings("deprecation")
                int res = am.abandonAudioFocus(null);
            }
        } catch (Exception ignored) {}
    }

    private boolean enableBluetoothMicIfConnected() {
        if (btScoActive) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null || !isHeadsetConnected(am)) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AudioDeviceInfo preferred = null;
                for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                    int type = dev.getType();
                    if (type == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                        preferred = dev;
                        break;
                    }
                    if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO && preferred == null) {
                        preferred = dev;
                    }
                }
                if (preferred != null && am.setCommunicationDevice(preferred)) {
                    btScoActive = true;
                    return true;
                }
            } else if (am.isBluetoothScoAvailableOffCall()) {
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                am.startBluetoothSco();
                am.setBluetoothScoOn(true);
                btScoActive = true;
                return true;
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {}
        return false;
    }

    private void releaseBluetoothMic() {
        if (!btScoActive) return;
        btScoActive = false;
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.clearCommunicationDevice();
            } else {
                am.setBluetoothScoOn(false);
                am.stopBluetoothSco();
                if (am.getMode() == AudioManager.MODE_IN_COMMUNICATION) {
                    am.setMode(AudioManager.MODE_NORMAL);
                }
            }
        } catch (Exception ignored) {}
    }

    private void scheduleNextVadMonitor(long delayMs) {
        if (!shouldListen || isDestroyed || mainHandler == null) return;
        mainHandler.removeCallbacks(startVadRunnable);
        mainHandler.postDelayed(startVadRunnable, delayMs);
    }

    private final Runnable startVadRunnable = this::startSilentVadMonitor;

    private void ensureVoskModelAsync() {
        if (voskModel != null || voskLoading || isDestroyed) return;
        if (modelLoaderExecutor == null || modelLoaderExecutor.isShutdown()) {
            modelLoaderExecutor = Executors.newSingleThreadExecutor();
        }
        voskLoading = true;
        updateNotificationStatus();
        modelLoaderExecutor.execute(() -> {
            try {
                File modelDir = new File(getFilesDir(), VOSK_ASSET_DIR);
                File marker = new File(modelDir, "am/final.mdl");
                if (!marker.exists() || marker.length() < 100_000L) {
                    deleteRecursively(modelDir);
                    File tempDir = new File(getFilesDir(), VOSK_ASSET_DIR + ".tmp");
                    deleteRecursively(tempDir);
                    copyAssetDir(getAssets(), VOSK_ASSET_DIR, tempDir);
                    File tempMarker = new File(tempDir, "am/final.mdl");
                    if (!tempMarker.exists() || tempMarker.length() < 100_000L) {
                        deleteRecursively(tempDir);
                        downloadAndExtractVoskZip(tempDir);
                    }
                    File verifiedMarker = new File(tempDir, "am/final.mdl");
                    if (verifiedMarker.exists() && verifiedMarker.length() >= 100_000L) {
                        tempDir.renameTo(modelDir);
                    } else {
                        deleteRecursively(tempDir);
                    }
                }
                if (marker.exists() && marker.length() >= 100_000L && !isDestroyed) {
                    Model loaded = new Model(modelDir.getAbsolutePath());
                    if (isDestroyed) {
                        loaded.close();
                    } else {
                        voskModel = loaded;
                        lastVoskError = "";
                    }
                } else {
                    lastVoskError = "Model files missing";
                }
            } catch (Throwable t) {
                lastVoskError = t.getClass().getSimpleName();
            } finally {
                voskLoading = false;
                updateNotificationStatus();
            }
        });
    }

    private static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) {
                    deleteRecursively(c);
                }
            }
        }
        try {
            file.delete();
        } catch (Exception ignored) {}
    }

    private void updateNotificationStatus() {
        if (isDestroyed || mainHandler == null) return;
        mainHandler.post(() -> {
            if (isDestroyed) return;
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null && AlarmStore.isBgListenActive(this)) {
                    nm.notify(NOTIFICATION_ID, buildNotification());
                }
            } catch (Exception ignored) {}
        });
    }

    private static void copyAssetDir(AssetManager am, String assetPath, File outDir) {
        try {
            String[] entries = am.list(assetPath);
            if (entries == null || entries.length == 0) {
                File parent = outDir.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (InputStream in = am.open(assetPath);
                     FileOutputStream out = new FileOutputStream(outDir)) {
                    byte[] buf = new byte[8192];
                    int r;
                    while ((r = in.read(buf)) > 0) {
                        out.write(buf, 0, r);
                    }
                }
                return;
            }
            if (!outDir.exists()) outDir.mkdirs();
            for (String child : entries) {
                copyAssetDir(am, assetPath + "/" + child, new File(outDir, child));
            }
        } catch (Exception ignored) {}
    }

    private static void downloadAndExtractVoskZip(File targetDir) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(VOSK_MODEL_ZIP_URL);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return;

            if (!targetDir.exists()) targetDir.mkdirs();
            String canonicalTarget = targetDir.getCanonicalPath() + File.separator;

            try (ZipInputStream zis = new ZipInputStream(conn.getInputStream())) {
                ZipEntry entry;
                byte[] buf = new byte[8192];
                while ((entry = zis.getNextEntry()) != null) {
                    String name = entry.getName();
                    int slash = name.indexOf('/');
                    if (slash >= 0) {
                        name = name.substring(slash + 1);
                    }
                    if (name.isEmpty()) {
                        zis.closeEntry();
                        continue;
                    }
                    File outFile = new File(targetDir, name);
                    if (!outFile.getCanonicalPath().startsWith(canonicalTarget)) {
                        zis.closeEntry();
                        continue;
                    }
                    if (entry.isDirectory()) {
                        if (!outFile.exists()) outFile.mkdirs();
                    } else {
                        File parent = outFile.getParentFile();
                        if (parent != null && !parent.exists()) parent.mkdirs();
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            int len;
                            while ((len = zis.read(buf)) > 0) {
                                fos.write(buf, 0, len);
                            }
                        }
                    }
                    zis.closeEntry();
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String parseVoskHeardText(String voskJson, boolean isFinal) {
        if (voskJson == null || voskJson.trim().isEmpty()) return "";
        try {
            JSONObject obj = new JSONObject(voskJson);
            String val = obj.optString(isFinal ? "text" : "partial", "").trim();
            return val;
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String extractWakeTailForVosk(String heard) {
        String tail = extractWakeTail(heard);
        if (tail != null) return tail;
        if (heard == null) return null;
        String trimmed = heard.trim();
        if (trimmed.isEmpty()) return null;

        String[] rawTokens = trimmed.split("\\s+");
        for (int i = 0; i < rawTokens.length; i++) {
            String clean = rawTokens[i].toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "");
            if (clean.isEmpty()) continue;
            boolean hasPrefix = i > 0 && isWakePrefixToken(
                rawTokens[i - 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "")
            );
            boolean shortUtterance = rawTokens.length <= 2;
            boolean isVoskApprox = ("ultra".equals(clean) || "alton".equals(clean) || "elton".equals(clean)
                    || "alter".equals(clean) || "altar".equals(clean) || "atron".equals(clean)
                    || "utron".equals(clean) || "otron".equals(clean)
                    || (hasPrefix && ("tron".equals(clean) || "iron".equals(clean) || "alone".equals(clean) || "turn".equals(clean) || "ron".equals(clean))))
                && (hasPrefix || shortUtterance);
            if (isVoskApprox) {
                StringBuilder sb = new StringBuilder();
                for (int k = i + 1; k < rawTokens.length; k++) {
                    if (sb.length() > 0) sb.append(' ');
                    sb.append(rawTokens[k]);
                }
                return sb.toString().trim();
            }
            if (i + 1 < rawTokens.length) {
                String nextClean = rawTokens[i + 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "");
                String pair = clean + nextClean;
                if ("allturn".equals(pair) || "illturn".equals(pair) || "atrun".equals(pair)
                        || "atron".equals(pair) || "eltron".equals(pair) || "ultron".equals(pair)
                        || "alteron".equals(pair) || "altaron".equals(pair) || "allrun".equals(pair)
                        || "hellorun".equals(pair) || "helloturn".equals(pair) || "oilon".equals(pair)
                        || "holdon".equals(pair) && hasPrefix) {
                    StringBuilder sb = new StringBuilder();
                    for (int k = i + 2; k < rawTokens.length; k++) {
                        if (sb.length() > 0) sb.append(' ');
                        sb.append(rawTokens[k]);
                    }
                    return sb.toString().trim();
                }
            }
        }
        return null;
    }

    public static void pauseForUiMicBlocking() {
        BackgroundListenService svc = activeInstance;
        if (svc == null) return;
        svc.pausedForUiMic = true;
        if (svc.mainHandler != null) {
            svc.mainHandler.removeCallbacks(svc.startVadRunnable);
            svc.mainHandler.post(svc::destroyRecognizer);
        }
        svc.stopVadMonitor();
        svc.updateNotificationStatus();
    }

    private void stopVadMonitor() {
        vadRunning = false;
        AudioRecord recToStop = activeVadRecorder;
        if (recToStop != null) {
            try {
                recToStop.stop();
            } catch (Exception ignored) {}
        }
        Thread t = vadThread;
        vadThread = null;
        if (t != null) {
            t.interrupt();
            try {
                t.join(260L);
            } catch (InterruptedException ignored) {}
        }
    }

    @SuppressLint("MissingPermission")
    private void startSilentVadMonitor() {
        if (!shouldListen || pausedForUiMic || isDestroyed || vadRunning) return;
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
            AcousticEchoCanceler aec = null;
            NoiseSuppressor ns = null;
            Recognizer voskRec = null;
            boolean voskWakeMatched = false;
            boolean voskWasBargeIn = false;
            String voskWakeCmd = "";
            try {
                int minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                // Use normal AudioSource.MIC so voice at arm's length isn't attenuated by VOICE_RECOGNITION's disabled AGC
                int chunkShorts = 800;
                int bufShorts = Math.max(chunkShorts * 4, minBuf / 2);
                recorder = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufShorts * 2
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    recorder.release();
                    recorder = new AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION,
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

                try {
                    int sessionId = recorder.getAudioSessionId();
                    if (AcousticEchoCanceler.isAvailable()) {
                        aec = AcousticEchoCanceler.create(sessionId);
                        if (aec != null) aec.setEnabled(true);
                    }
                    if (NoiseSuppressor.isAvailable()) {
                        ns = NoiseSuppressor.create(sessionId);
                        if (ns != null) ns.setEnabled(true);
                    }
                } catch (Exception ignored) {}

                final int PRE_ROLL_CHUNKS = 14; // 700ms circular PCM pre-roll so "Hey..." is never clipped
                short[][] ringBuf = new short[PRE_ROLL_CHUNKS][chunkShorts];
                int[] ringLens = new int[PRE_ROLL_CHUNKS];
                int ringHead = 0;
                int ringCount = 0;

                AudioManager vadAm = (AudioManager) getSystemService(AUDIO_SERVICE);
                short[] pcm = new short[chunkShorts];
                activeVadRecorder = recorder;
                recorder.startRecording();
                int hotFrames = 0;
                int loopCount = 0;
                boolean musicOnSpeaker = false;
                boolean headsetNow = false;
                double prevSample = 0.0;
                double prevHp = 0.0;

                boolean voskFeeding = false;
                int voskHangoverChunks = 0;
                boolean postWakeWaitingTail = false;
                int postWakeChunks = 0;
                int postWakeQuietChunks = 0;
                String pendingWakeTail = "";

                while (vadRunning && shouldListen && !isDestroyed) {
                    if (isAudioBusy()) {
                        Thread.sleep(500L);
                        hotFrames = 0;
                        ringCount = 0;
                        prevSample = 0.0;
                        prevHp = 0.0;
                        voskFeeding = false;
                        voskHangoverChunks = 0;
                        postWakeWaitingTail = false;
                        if (voskRec != null) {
                            try { voskRec.reset(); } catch (Exception ignored) {}
                        }
                        continue;
                    }
                    if (loopCount % 10 == 0 && vadAm != null) {
                        headsetNow = isHeadsetConnected(vadAm);
                        musicOnSpeaker = vadAm.isMusicActive()
                            && !headsetNow
                            && !AlarmStore.isRidingModeActive(this);
                    }
                    loopCount++;

                    if (voskRec == null && voskModel != null) {
                        try {
                            voskRec = new Recognizer(voskModel, (float) SAMPLE_RATE);
                        } catch (Exception ignored) {
                            voskRec = null;
                        }
                    }

                    int read = recorder.read(pcm, 0, pcm.length);
                    if (read <= 0) {
                        Thread.sleep(50L);
                        continue;
                    }

                    // Store copy in circular ring buffer
                    System.arraycopy(pcm, 0, ringBuf[ringHead], 0, read);
                    ringLens[ringHead] = read;
                    ringHead = (ringHead + 1) % PRE_ROLL_CHUNKS;
                    if (ringCount < PRE_ROLL_CHUNKS) ringCount++;

                    long sumRawSq = 0;
                    long sumHpSq = 0;
                    int zeroCrossings = 0;
                    double prevSignHp = prevHp;
                    for (int i = 0; i < read; i++) {
                        double s = pcm[i];
                        sumRawSq += (long) s * s;
                        // 1st-order high-pass filter (~300 Hz @ 16kHz) rejects wind & engine rumble
                        double hp = s - prevSample + 0.88 * prevHp;
                        prevSample = s;
                        prevHp = hp;
                        sumHpSq += (long) (hp * hp);
                        if ((hp >= 0 && prevSignHp < 0) || (hp < 0 && prevSignHp >= 0)) {
                            zeroCrossings++;
                        }
                        prevSignHp = hp;
                    }
                    double rawRms = Math.sqrt((double) sumRawSq / read);
                    double hpRms = Math.sqrt((double) sumHpSq / read);
                    double zcr = (double) zeroCrossings / read;
                    double hpRatio = rawRms > 1.0 ? (hpRms / rawRms) : 0.0;

                    boolean ridingNow = AlarmStore.isRidingModeActive(this);

                    // Primary Offline Vosk Mode (zero ding-dong chimes, zero missed syllables)
                    if (voskRec != null) {
                        // Do NOT filter out deep "Ul-" formants with hpRatio/ZCR unless music is blasting on speaker
                        boolean speechFrame = musicOnSpeaker
                            ? (hpRms >= 550.0 && hpRatio >= 0.10)
                            : (rawRms >= 140.0 || hpRms >= 90.0);

                        if (speechFrame && !voskFeeding) {
                            // Flush prior ring-buffer frames (excluding current frame at ringHead-1) so word start isn't clipped
                            int startIdx = (ringHead - ringCount + PRE_ROLL_CHUNKS) % PRE_ROLL_CHUNKS;
                            for (int c = 0; c < ringCount - 1; c++) {
                                int idx = (startIdx + c) % PRE_ROLL_CHUNKS;
                                voskRec.acceptWaveForm(ringBuf[idx], ringLens[idx]);
                            }
                            voskFeeding = true;
                            voskHangoverChunks = 26; // 1.3s hangover after speech drops
                        } else if (speechFrame) {
                            voskHangoverChunks = 26;
                        } else if (voskFeeding) {
                            voskHangoverChunks--;
                        }

                        if (voskFeeding) {
                            boolean isFinal = voskRec.acceptWaveForm(pcm, read);
                            String heard = parseVoskHeardText(
                                isFinal ? voskRec.getResult() : voskRec.getPartialResult(),
                                isFinal
                            );

                            if (!heard.isEmpty()) {
                                if (isFinal) {
                                    lastVoskHeardDebug = heard;
                                    updateNotificationStatus();
                                }
                                // Check headset TTS barge-in ("stop" / "ruko" / "bas") while ULTRON talks
                                if (allowBargeInDuringTts && headsetNow && tts != null && tts.isSpeaking()) {
                                    String cleanH = heard.toLowerCase(Locale.ROOT).trim();
                                    if (SILENT_INTERRUPT_PATTERN.matcher(heard).matches()
                                            && !(cleanH.length() <= 5 && lastSpokenLower.contains(cleanH))) {
                                        if (mainHandler != null) mainHandler.post(this::stopTts);
                                        voskRec.reset();
                                        voskFeeding = false;
                                        postWakeWaitingTail = false;
                                        continue;
                                    }
                                    Matcher bm = BARGE_IN_RESUME_PATTERN.matcher(heard);
                                    if (bm.matches()) {
                                        String bTail = bm.group(1) != null ? bm.group(1).trim() : "";
                                        if (!(bTail.isEmpty() && cleanH.length() <= 6 && lastSpokenLower.contains(cleanH))) {
                                            if (mainHandler != null) mainHandler.post(this::stopTts);
                                            voskWakeMatched = true;
                                            voskWasBargeIn = true;
                                            voskWakeCmd = bTail;
                                            vadRunning = false;
                                            break;
                                        }
                                    }
                                }

                                String matchedTail = extractWakeTailForVosk(heard);
                                if (matchedTail != null) {
                                    lastVoskHeardDebug = heard;
                                    updateNotificationStatus();
                                    if (!matchedTail.isEmpty() && SILENT_INTERRUPT_PATTERN.matcher(matchedTail).matches()) {
                                        if (mainHandler != null) mainHandler.post(this::stopTts);
                                        voskRec.reset();
                                        voskFeeding = false;
                                        postWakeWaitingTail = false;
                                        continue;
                                    }
                                    pendingWakeTail = matchedTail;
                                    if (!postWakeWaitingTail) {
                                        postWakeWaitingTail = true;
                                        postWakeChunks = 0;
                                        postWakeQuietChunks = 0;
                                    }
                                    if (isFinal && matchedTail.length() >= 4) {
                                        voskWakeMatched = true;
                                        voskWakeCmd = matchedTail;
                                        vadRunning = false;
                                        break;
                                    }
                                }
                            }

                            if (postWakeWaitingTail) {
                                postWakeChunks++;
                                if (!speechFrame) {
                                    postWakeQuietChunks++;
                                } else {
                                    postWakeQuietChunks = 0;
                                }
                                // Wait briefly (300ms silence or max 750ms) in case Boss spoke command right after "Hey Ultron"
                                if (postWakeQuietChunks >= 6 || postWakeChunks >= 15) {
                                    voskWakeMatched = true;
                                    voskWakeCmd = pendingWakeTail.length() >= 4 ? pendingWakeTail : "";
                                    vadRunning = false;
                                    break;
                                }
                            }

                            if (voskHangoverChunks <= 0) {
                                // Flush final Kaldi lattice before resetting — short single words ("Ultron") often only appear here!
                                try {
                                    String finalHeard = parseVoskHeardText(voskRec.getFinalResult(), true);
                                    if (!finalHeard.isEmpty()) {
                                        lastVoskHeardDebug = finalHeard;
                                        updateNotificationStatus();
                                        String finalTail = extractWakeTailForVosk(finalHeard);
                                        if (finalTail != null) {
                                            voskWakeMatched = true;
                                            voskWakeCmd = finalTail.length() >= 4 ? finalTail : "";
                                            vadRunning = false;
                                            break;
                                        }
                                    }
                                } catch (Exception ignored) {}
                                if (postWakeWaitingTail) {
                                    voskWakeMatched = true;
                                    voskWakeCmd = pendingWakeTail.length() >= 4 ? pendingWakeTail : "";
                                    vadRunning = false;
                                    break;
                                }
                                voskRec.reset();
                                voskFeeding = false;
                            }
                        }
                        continue;
                    }

                    // Fallback VAD mode (only while Vosk model is initializing)
                    double minHpRms = ridingNow
                        ? VAD_HP_RMS_THRESHOLD_RIDING
                        : (musicOnSpeaker ? VAD_HP_RMS_THRESHOLD_SPEAKER_MUSIC : VAD_HP_RMS_THRESHOLD_NORMAL);
                    int requiredFrames = (musicOnSpeaker
                        ? VAD_REQUIRED_FRAMES_SPEAKER_MUSIC
                        : VAD_REQUIRED_CONSECUTIVE_FRAMES) * 2; // 50ms chunks

                    boolean looksLikeSpeech = hpRms >= minHpRms
                        && hpRatio >= VAD_HP_RATIO_MIN
                        && zcr >= VAD_ZCR_MIN
                        && zcr <= VAD_ZCR_MAX;

                    if (looksLikeSpeech) {
                        hotFrames++;
                        if (hotFrames >= requiredFrames) {
                            vadRunning = false;
                            break;
                        }
                    } else {
                        hotFrames = Math.max(0, hotFrames - 1);
                    }
                }
            } catch (InterruptedException ignored) {
                vadRunning = false;
            } catch (Exception ignored) {
                vadRunning = false;
            } finally {
                if (activeVadRecorder == recorder) {
                    activeVadRecorder = null;
                }
                if (voskRec != null) {
                    try { voskRec.close(); } catch (Exception ignored) {}
                }
                if (aec != null) {
                    try { aec.release(); } catch (Exception ignored) {}
                }
                if (ns != null) {
                    try { ns.release(); } catch (Exception ignored) {}
                }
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
                if (voskWakeMatched) {
                    final String wakeCmdFinal = voskWakeCmd;
                    final boolean wasBargeIn = voskWasBargeIn;
                    mainHandler.post(() -> {
                        if (!shouldListen || isDestroyed) return;
                        if (wasBargeIn && wakeCmdFinal.isEmpty()) {
                            // Barge-in "Ruko / Wait" -> stop TTS and listen immediately without repeating "Haan Boss?"
                            stopTts();
                            isExecutingCommand = true;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 160L);
                        } else {
                            onWakeDetected(wakeCmdFinal);
                        }
                    });
                } else if (!isAudioBusy()) {
                    mainHandler.postDelayed(() -> startSpeechRecognitionOnce(false, false), 120L);
                } else {
                    scheduleNextVadMonitor(1000L);
                }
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
        stopTts();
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

        final boolean bargeInSession = allowBargeInDuringTts && (tts != null && tts.isSpeaking());
        final boolean isFreshDirect = directCommandMode && directRetryCount == 0;
        if (!directCommandMode) {
            directRetryCount = 0;
        }

        destroyRecognizer();
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (directCommandMode || incomingCallChoiceMode || (am != null && am.isMusicActive())) {
                requestTransientDuckFocus();
            }
        } catch (Exception ignored) {}
        boolean btJustSwitched = false;
        if ((isFreshDirect || incomingCallChoiceMode) && directRetryCount == 0) {
            btJustSwitched = enableBluetoothMicIfConnected();
        }

        try {
            final String[] lastDirectPartial = new String[] { "" };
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
                        String fallbackCmd = lastDirectPartial[0] != null ? lastDirectPartial[0].trim() : "";
                        if ((error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                                && fallbackCmd.length() >= 2) {
                            String stripped = extractWakeTail(fallbackCmd);
                            if (stripped != null && !stripped.isEmpty()) {
                                fallbackCmd = stripped;
                            }
                            directRetryCount = 0;
                            consecutiveMisses = 0;
                            executeCommandInBackground(fallbackCmd);
                            return;
                        }
                        if ((error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                                || error == SpeechRecognizer.ERROR_AUDIO)
                                && directRetryCount == 0) {
                            directRetryCount = 1;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 500L);
                            return;
                        }
                        directRetryCount = 0;
                        speakText("Awaaz clear nahi aayi Boss, dobara Hey Ultron boliyega.");
                        isExecutingCommand = false;
                        scheduleNextVadMonitor(3500L);
                        return;
                    }
                    isExecutingCommand = false;
                    consecutiveMisses = Math.min(3, consecutiveMisses + 1);
                    AudioManager errAm = (AudioManager) getSystemService(AUDIO_SERVICE);
                    boolean musicPlayingOnSpeaker = errAm != null && errAm.isMusicActive() && !isHeadsetConnected(errAm);
                    long baseCooldown = musicPlayingOnSpeaker ? COOLDOWN_AFTER_SPEAKER_MUSIC_MISS_MS : COOLDOWN_AFTER_MISS_MS;
                    long backoffMs = baseCooldown + (consecutiveMisses * 1800L);
                    scheduleNextVadMonitor(backoffMs);
                }

                @Override
                public void onResults(Bundle results) {
                    directRetryCount = 0;
                    if (incomingCallChoiceMode) {
                        handleIncomingCallSpeechChoice(results);
                        destroyRecognizer();
                        return;
                    }
                    boolean handled = handleSpeechBundle(results, directCommandMode, bargeInSession);
                    destroyRecognizer();
                    if (!handled) {
                        if (directCommandMode) {
                            speakText("Command samajh nahi aaya Boss, dobara bol dijiye.");
                            isExecutingCommand = false;
                            scheduleNextVadMonitor(3500L);
                            return;
                        }
                        isExecutingCommand = false;
                        consecutiveMisses = Math.min(3, consecutiveMisses + 1);
                        AudioManager resAm = (AudioManager) getSystemService(AUDIO_SERVICE);
                        boolean musicPlayingOnSpeaker = resAm != null && resAm.isMusicActive() && !isHeadsetConnected(resAm);
                        long baseCooldown = musicPlayingOnSpeaker ? COOLDOWN_AFTER_SPEAKER_MUSIC_MISS_MS : COOLDOWN_AFTER_MISS_MS;
                        long backoffMs = baseCooldown + (consecutiveMisses * 1800L);
                        scheduleNextVadMonitor(backoffMs);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    if (directCommandMode && partialResults != null) {
                        ArrayList<String> partial = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        if (partial != null && !partial.isEmpty() && partial.get(0) != null) {
                            String txt = partial.get(0).trim();
                            if (!txt.isEmpty()) {
                                lastDirectPartial[0] = txt;
                            }
                        }
                    }
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang);
            recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, directCommandMode);
            recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, directCommandMode ? 1500L : 1400L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, directCommandMode ? 1200L : 1350L);
            recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, directCommandMode ? 900L : 1000L);
            final SpeechRecognizer activeRec = recognizer;
            if (btJustSwitched && mainHandler != null) {
                mainHandler.postDelayed(() -> {
                    if (!isDestroyed && recognizer == activeRec) {
                        try {
                            activeRec.startListening(recIntent);
                        } catch (Exception ignored) {}
                    }
                }, 280L);
            } else {
                activeRec.startListening(recIntent);
            }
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

    private static int editDistance(String a, String b) {
        int m = a.length();
        int n = b.length();
        int[] dp = new int[n + 1];
        for (int j = 0; j <= n; j++) dp[j] = j;
        for (int i = 1; i <= m; i++) {
            int prev = dp[0];
            dp[0] = i;
            for (int j = 1; j <= n; j++) {
                int tmp = dp[j];
                dp[j] = (a.charAt(i - 1) == b.charAt(j - 1))
                    ? prev
                    : 1 + Math.min(prev, Math.min(dp[j], dp[j - 1]));
                prev = tmp;
            }
        }
        return dp[n];
    }

    private static boolean isWakePrefixToken(String clean) {
        return "hey".equals(clean) || "he".equals(clean) || "hi".equals(clean)
            || "hello".equals(clean) || "ok".equals(clean) || "okay".equals(clean)
            || "yo".equals(clean) || "sun".equals(clean) || "suno".equals(clean)
            || "oye".equals(clean) || "bhai".equals(clean)
            || "हे".equals(clean) || "ओके".equals(clean) || "सुनो".equals(clean) || "अरे".equals(clean);
    }

    private static boolean isPhoneticUltronToken(String clean, boolean hasPrefix) {
        if (clean == null || clean.isEmpty()) return false;
        if (clean.contains("अल्ट्र") || clean.contains("ओल्ट्र") || clean.contains("एल्ट्र") || clean.contains("अल्टर")) {
            return true;
        }
        if (clean.length() < 4 || clean.length() > 10) return false;
        String[] targets = { "ultron", "ultorn", "ultran", "altron", "oltron", "eltron" };
        int maxDist = (hasPrefix && clean.length() >= 5) ? 2 : 1;
        for (String t : targets) {
            if (editDistance(clean, t) <= maxDist) return true;
        }
        return false;
    }

    private static String extractWakeTail(String rawCandidate) {
        if (rawCandidate == null) return null;
        String trimmed = rawCandidate.trim();
        if (trimmed.isEmpty()) return null;

        Matcher m = WAKE_PATTERN.matcher(trimmed);
        if (m.matches()) {
            return m.group(1) != null ? m.group(1).trim() : "";
        }

        String[] rawTokens = trimmed.split("\\s+");
        for (int i = 0; i < rawTokens.length; i++) {
            String clean = rawTokens[i].toLowerCase(Locale.ROOT).replaceAll("[^a-z\\u0900-\\u097f]", "");
            if (clean.isEmpty()) continue;
            boolean hasPrefix = i > 0 && isWakePrefixToken(
                rawTokens[i - 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z\\u0900-\\u097f]", "")
            );
            if (isPhoneticUltronToken(clean, hasPrefix)) {
                StringBuilder sb = new StringBuilder();
                for (int k = i + 1; k < rawTokens.length; k++) {
                    if (sb.length() > 0) sb.append(' ');
                    sb.append(rawTokens[k]);
                }
                return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
            }
            if (i + 1 < rawTokens.length) {
                String nextClean = rawTokens[i + 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z\\u0900-\\u097f]", "");
                String merged = clean + nextClean;
                if ("oldtron".equals(merged) || "alltron".equals(merged) || "altrun".equals(merged)
                        || "hellotron".equals(merged) || "ultraon".equals(merged) || "ultraone".equals(merged)) {
                    StringBuilder sb = new StringBuilder();
                    for (int k = i + 2; k < rawTokens.length; k++) {
                        if (sb.length() > 0) sb.append(' ');
                        sb.append(rawTokens[k]);
                    }
                    return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
                }
            }
        }
        return null;
    }

    private boolean handleSpeechBundle(Bundle bundle, boolean directCommandMode, boolean bargeInSession) {
        if (bundle == null || !shouldListen) return false;
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches == null || matches.isEmpty()) return false;

        if (directCommandMode) {
            String cmd = matches.get(0) != null ? matches.get(0).trim() : "";
            if (cmd.isEmpty()) return false;
            String stripped = extractWakeTail(cmd);
            if (stripped != null && !stripped.isEmpty()) {
                cmd = stripped;
            }
            consecutiveMisses = 0;
            executeCommandInBackground(cmd);
            return true;
        }

        for (String candidate : matches) {
            if (candidate == null) continue;
            String trimmed = candidate.trim();
            if (trimmed.isEmpty()) continue;

            String tail = extractWakeTail(trimmed);
            if (tail != null) {
                stopTts();
                long now = System.currentTimeMillis();
                if (now - lastWakeAtMs < 3500L) {
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1000L);
                    return true;
                }
                lastWakeAtMs = now;
                consecutiveMisses = 0;
                if (!tail.isEmpty() && SILENT_INTERRUPT_PATTERN.matcher(tail).matches()) {
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) scheduleNextVadMonitor(800L);
                    return true;
                }
                onWakeDetected(tail);
                return true;
            }

            boolean canBargeInNow = bargeInSession || (tts != null && tts.isSpeaking());
            if (canBargeInNow) {
                String cleanHeard = trimmed.toLowerCase(Locale.ROOT).replaceAll("[.!?]+$", "").trim();
                String spoken = lastSpokenLower != null ? lastSpokenLower : "";
                if (SILENT_INTERRUPT_PATTERN.matcher(trimmed).matches()) {
                    boolean looksLikeEcho = cleanHeard.length() <= 5 && !spoken.isEmpty() && spoken.contains(cleanHeard);
                    if (!looksLikeEcho) {
                        stopTts();
                        consecutiveMisses = 0;
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) scheduleNextVadMonitor(800L);
                        return true;
                    }
                }
                Matcher bargeMatch = BARGE_IN_RESUME_PATTERN.matcher(trimmed);
                if (bargeMatch.matches()) {
                    String bargeTail = bargeMatch.group(1) != null ? bargeMatch.group(1).trim() : "";
                    boolean looksLikeEcho = bargeTail.isEmpty() && cleanHeard.length() <= 6
                        && !spoken.isEmpty() && spoken.contains(cleanHeard);
                    if (!looksLikeEcho) {
                        stopTts();
                        stopVadMonitor();
                        destroyRecognizer();
                        consecutiveMisses = 0;
                        if (!bargeTail.isEmpty()) {
                            isExecutingCommand = true;
                            executeCommandInBackground(bargeTail);
                        } else if (mainHandler != null) {
                            isExecutingCommand = true;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 180L);
                        }
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private void onWakeDetected(String command) {
        stopVadMonitor();
        stopTts();
        destroyRecognizer();
        isExecutingCommand = true;

        String cleanCmd = command != null ? command.trim() : "";
        if (!cleanCmd.isEmpty()) {
            executeCommandInBackground(cleanCmd);
            return;
        }

        // Boss only said "Hey Ultron" — acknowledge briefly and wait reliably for TTS onDone before opening mic
        speakText("Haan Boss?");
        waitUntilTtsDoneAndRun(() -> {
            if (shouldListen && !isDestroyed && mainHandler != null) {
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 220L);
            } else {
                isExecutingCommand = false;
            }
        });
    }

    private void speakText(String text) {
        if (!ttsReady || tts == null || text == null || text.trim().isEmpty()) {
            lastUtteranceId = "";
            return;
        }
        String clean = text
            .replaceAll("[*`#_>~]+", " ")
            .replaceAll("https?://\\S+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (clean.isEmpty()) {
            lastUtteranceId = "";
            return;
        }
        lastSpokenLower = clean.toLowerCase(Locale.ROOT);
        String uttId = "ultron_bg_reply_" + System.currentTimeMillis();
        lastUtteranceId = uttId;
        try {
            tts.speak(clean, TextToSpeech.QUEUE_FLUSH, null, uttId);
        } catch (Exception ignored) {
            lastUtteranceId = "";
        }
    }

    private void waitUntilTtsDoneAndRun(Runnable action) {
        if (mainHandler == null) return;
        if (pendingTtsTimeout != null) {
            mainHandler.removeCallbacks(pendingTtsTimeout);
            pendingTtsTimeout = null;
        }
        if (!ttsReady || tts == null || lastUtteranceId == null || lastUtteranceId.isEmpty()) {
            pendingTtsCallback = null;
            mainHandler.post(action);
            return;
        }
        pendingTtsCallback = action;
        pendingTtsTimeout = () -> {
            pendingTtsTimeout = null;
            Runnable cb = pendingTtsCallback;
            pendingTtsCallback = null;
            if (cb != null) {
                cb.run();
            }
        };
        mainHandler.postDelayed(pendingTtsTimeout, 4500L);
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
            .replaceAll("\\b(open|the|app|please|pls|plz|hey|ok|okay|haan|ha|ji|zara|ek|baar|karo|kro|kardo|krdo|kar|do|kholo|khol|kholke|launch|start|bhai|yaar|boss|ultron)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
        // Voice STT often hears "what's app", "whats app", or "what app" for WhatsApp
        if ("what's app".equals(candidate) || "whats app".equals(candidate) || "what app".equals(candidate)) {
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
            AlarmStore.appendBgChatTurn(this, rawCmd, reply);

            String normLabel = appLabel.toLowerCase(Locale.ROOT);
            if (normLabel.contains("youtube") || normLabel.contains("revanced") || normLabel.contains("rvx")
                    || normLabel.contains("spotify") || normLabel.contains("saavn")
                    || normLabel.contains("google") || normLabel.contains("maps")) {
                JSONObject sess = new JSONObject();
                String site = (normLabel.contains("revanced") || normLabel.contains("rvx"))
                    ? (normLabel.contains("music") ? "youtube music" : "youtube revanced")
                    : normLabel.contains("music")
                    ? "youtube music"
                    : normLabel.contains("spotify")
                    ? "spotify"
                    : normLabel.contains("saavn")
                    ? "jiosaavn"
                    : normLabel.contains("maps")
                    ? "maps"
                    : normLabel.contains("google")
                    ? "google"
                    : "youtube";
                sess.put("site", site);
                sess.put("awaitingStep", "song_name");
                AlarmStore.setBgWebSession(this, sess);
            }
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
            JSONObject replyResult = new JSONObject();
            String replyText = "";
            String speakableText = "";
            String nextInteractionId = "";
            JSONObject nextWebSession = null;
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

                JSONArray bgHistory = AlarmStore.getBgChatHistory(this);
                if (bgHistory.length() > 0) {
                    payload.put("history", bgHistory);
                }
                String prevId = AlarmStore.getBgInteractionId(this);
                if (prevId != null && !prevId.isEmpty()) {
                    payload.put("previousInteractionId", prevId);
                }
                JSONObject savedSess = AlarmStore.getBgWebSession(this);
                if (savedSess != null) {
                    payload.put("webSession", savedSess);
                }
                JSONArray bgMedia = AlarmStore.getBgMediaHistory(this);
                if (bgMedia.length() > 0) {
                    payload.put("mediaHistory", bgMedia);
                }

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
                    replyResult = new JSONObject(sb.toString());
                    replyText = replyResult.optString("reply", "").trim();
                    speakableText = replyResult.optString("ttsText", "").trim();
                    if (speakableText.isEmpty()) speakableText = replyText;
                    nextInteractionId = replyResult.optString("interactionId", "").trim();
                    if (replyResult.has("webSession") && !replyResult.isNull("webSession")) {
                        nextWebSession = replyResult.optJSONObject("webSession");
                    }
                    deviceActionObj = replyResult.optJSONObject("deviceAction");
                    reminderActionObj = replyResult.optJSONObject("reminderAction");
                }
                conn.disconnect();
            } catch (Exception ignored) {}

            final String finalReply = !replyText.isEmpty()
                ? replyText
                : "Network weak lag raha hai Boss, ek baar dobara boliye.";
            final String finalSpeak = !speakableText.isEmpty() ? speakableText : finalReply;
            final JSONObject finalDeviceAction = deviceActionObj;
            final JSONObject finalReminderAction = reminderActionObj;

            if (!nextInteractionId.isEmpty()) {
                AlarmStore.setBgInteractionId(this, nextInteractionId);
            }
            if (nextWebSession != null) {
                AlarmStore.setBgWebSession(this, nextWebSession);
            }
            if (finalDeviceAction != null) {
                AlarmStore.recordBgMedia(this, finalDeviceAction);
            }
            if (!replyText.isEmpty()) {
                AlarmStore.appendBgChatTurn(this, cmd, finalReply);
            }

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
                    allowBargeInDuringTts = true;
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

                    // Release lock right away so headset VAD can hear Boss interrupt ("Ruko" / "Stop" / "Hey Ultron")
                    isExecutingCommand = false;
                    if (shouldListen && !isDestroyed) {
                        scheduleNextVadMonitor(450L);
                    }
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
        abandonTransientDuckFocus();
        releaseBluetoothMic();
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

        String statusSub = pausedForUiMic
            ? "Paused while In-App Mic is active"
            : (voskModel != null
                ? ("Offline Wake Ready" + (lastVoskHeardDebug != null && !lastVoskHeardDebug.isEmpty()
                    ? " (Heard: \"" + lastVoskHeardDebug + "\")"
                    : " — Say \"Hey Ultron\""))
                : (voskLoading
                    ? "Loading offline wake engine..."
                    : (!lastVoskError.isEmpty()
                        ? "Fallback VAD (" + lastVoskError + ") — Say \"Hey Ultron\""
                        : "Say \"Hey Ultron\" or tap Speak Command")));

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("ULTRON Silent Ear Active")
            .setContentText(statusSub)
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
        if (activeInstance == this) {
            activeInstance = null;
        }
        shouldListen = false;
        AlarmStore.setBgListenActive(this, false);
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        stopVadMonitor();
        stopTts();
        destroyRecognizer();
        if (networkExecutor != null) {
            networkExecutor.shutdownNow();
            networkExecutor = null;
        }
        if (modelLoaderExecutor != null) {
            modelLoaderExecutor.shutdownNow();
            modelLoaderExecutor = null;
        }
        if (voskModel != null) {
            try {
                voskModel.close();
            } catch (Exception ignored) {}
            voskModel = null;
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
