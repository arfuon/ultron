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
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.AutomaticGainControl;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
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
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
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
    public static final String EXTRA_WAKE_WORD = "wakeWord";

    private static final String CHANNEL_ID = "ultron_bg_listen_channel";
    private static final String ACTION_CHANNEL_ID = "ultron_bg_action_channel";
    private static final int NOTIFICATION_ID = 44099;
    private static final int ACTION_NOTIF_ID = 44105;
    private static final String CHAT_ENDPOINT = "https://ultron-seven-beta.vercel.app/api/chat";
    private static final String TTS_ENDPOINT = "https://ultron-seven-beta.vercel.app/api/tts";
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
    private ExecutorService ttsExecutor;
    private static volatile BackgroundListenService activeInstance = null;
    private volatile AudioRecord activeVadRecorder = null;
    private ExecutorService modelLoaderExecutor;
    private volatile Model voskModel = null;
    private volatile boolean voskLoading = false;
    private volatile String lastVoskError = "";
    private volatile String lastVoskHeardDebug = "";
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private MediaPlayer neuralPlayer;
    private volatile boolean neuralSpeaking = false;
    private final AtomicInteger ttsGeneration = new AtomicInteger(0);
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
    private volatile String voiceGender = "male";
    private volatile String wakeWord = "Ultron";
    private volatile Set<String> voskVocab = null;
    private volatile boolean voskUsesStrictGrammar = false;
    private volatile boolean voskNeedsRebuild = false;
    private String speechLang = "en-IN";
    private volatile long pendingChoiceSetAtMs = 0L;
    private volatile String pendingSimContactName = "";
    private volatile String pendingSimPhoneNumber = "";
    private volatile List<RidingCallManager.SimSlot> pendingSimOptions = null;
    private volatile String pendingAppRequestName = "";
    private volatile List<DeviceActionExecutor.AppCandidate> pendingAppOptions = null;
    private volatile boolean pendingCallTargetAsk = false;
    private volatile List<RidingCallManager.ContactMatch> pendingContactSuggestions = null;
    private volatile String pendingSuggestionSimHint = "";
    private volatile boolean forceOfflineAsrNext = false;

    @SuppressWarnings("deprecation")
    private boolean isNetworkOffline() {
        try {
            ConnectivityManager cm =
                (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return true;
                NetworkCapabilities nc = cm.getNetworkCapabilities(active);
                if (nc == null) return true;
                return !nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            NetworkInfo info = cm.getActiveNetworkInfo();
            return info == null || !info.isConnected();
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isNetworkWeak() {
        if (isNetworkOffline()) return true;
        try {
            ConnectivityManager cm =
                (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                NetworkCapabilities nc = active != null ? cm.getNetworkCapabilities(active) : null;
                if (nc != null) {
                    if (nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                            && !nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                        return true;
                    }
                    int downKbps = nc.getLinkDownstreamBandwidthKbps();
                    if (downKbps > 0 && downKbps < 400) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        mainHandler = new Handler(Looper.getMainLooper());
        networkExecutor = Executors.newSingleThreadExecutor();
        ttsExecutor = Executors.newSingleThreadExecutor();
        modelLoaderExecutor = Executors.newSingleThreadExecutor();
        voiceGender = AlarmStore.getBgVoiceGender(this);
        wakeWord = AlarmStore.getWakeWord(this);
        ensureNotificationChannels();
        ensureVoskModelAsync();
        precacheWakeAckAsync();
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
            shouldListen = false;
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
            if (g != null && !g.isEmpty()) {
                voiceGender = "female".equalsIgnoreCase(g) ? "female" : "male";
                AlarmStore.setBgVoiceGender(this, voiceGender);
                precacheWakeAckAsync();
            }
            String l = intent.getStringExtra(EXTRA_SPEECH_LANG);
            if (l != null && !l.isEmpty()) speechLang = l;
            String w = intent.getStringExtra(EXTRA_WAKE_WORD);
            if (w != null && !w.trim().isEmpty()) {
                String normalizedW = AlarmStore.normalizeWakeWord(w);
                if (!normalizedW.equalsIgnoreCase(wakeWord)) {
                    wakeWord = normalizedW;
                    voskNeedsRebuild = true;
                }
                AlarmStore.setWakeWord(this, wakeWord);
            }
        } else {
            voiceGender = AlarmStore.getBgVoiceGender(this);
            wakeWord = AlarmStore.getWakeWord(this);
        }

        ensureForegroundStarted();
        pausedForUiMic = false;
        AlarmStore.setBgListenActive(this, true);
        shouldListen = true;
        scheduleNextVadMonitor(350L);
        updateNotificationStatus();
        return START_STICKY;
    }

    public static void updateWakeWord(String word) {
        BackgroundListenService svc = activeInstance;
        if (svc == null || svc.isDestroyed) return;
        String safe = AlarmStore.normalizeWakeWord(word);
        if (!safe.equalsIgnoreCase(svc.wakeWord)) {
            svc.wakeWord = safe;
            svc.voskNeedsRebuild = true;
            svc.lastVoskHeardDebug = "";
            svc.updateNotificationStatus();
        }
    }

    public static void updateVoiceGender(String gender) {
        BackgroundListenService svc = activeInstance;
        if (svc == null || svc.isDestroyed) return;
        String safe = "female".equalsIgnoreCase(gender) ? "female" : "male";
        if (!safe.equals(svc.voiceGender)) {
            svc.voiceGender = safe;
            svc.precacheWakeAckAsync();
        }
    }

    private void releaseActiveSpeechOutputs() {
        ttsGeneration.incrementAndGet();
        neuralSpeaking = false;
        if (neuralPlayer != null) {
            try {
                neuralPlayer.setOnCompletionListener(null);
                neuralPlayer.setOnErrorListener(null);
                if (neuralPlayer.isPlaying()) {
                    neuralPlayer.stop();
                }
                neuralPlayer.release();
            } catch (Exception ignored) {}
            neuralPlayer = null;
        }
        if (tts != null) {
            try {
                tts.stop();
            } catch (Exception ignored) {}
        }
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
        releaseActiveSpeechOutputs();
    }

    private boolean isUltronSpeaking() {
        return neuralSpeaking || (tts != null && tts.isSpeaking());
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
            if (isUltronSpeaking()) {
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
                    voskVocab = loadVoskVocab(modelDir);
                    Model loaded = new Model(modelDir.getAbsolutePath());
                    if (isDestroyed) {
                        loaded.close();
                    } else {
                        voskModel = loaded;
                        voskNeedsRebuild = true;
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

    private static Set<String> loadVoskVocab(File modelDir) {
        Set<String> words = new HashSet<>();
        File wordsFile = new File(modelDir, "graph/words.txt");
        if (!wordsFile.exists()) {
            wordsFile = new File(modelDir, "words.txt");
        }
        if (!wordsFile.exists() || !wordsFile.isFile()) return words;
        try (BufferedReader br = new BufferedReader(new FileReader(wordsFile))) {
            String line;
            while ((line = br.readLine()) != null) {
                int sp = line.indexOf(' ');
                if (sp <= 0) continue;
                String w = line.substring(0, sp).trim().toLowerCase(Locale.ROOT);
                if (!w.isEmpty() && !w.startsWith("<") && !w.startsWith("#")) {
                    words.add(w);
                }
            }
        } catch (Exception vocabErr) {}
        return words;
    }

    private Recognizer buildVoskRecognizerForWakeWord(Model model) {
        String core = AlarmStore.normalizeWakeWord(wakeWord).toLowerCase(Locale.ROOT);
        String[] tokens = core.replaceAll("[^a-z\\s]", " ").trim().split("\\s+");
        Set<String> vocab = voskVocab;
        boolean allTokensInVocab = vocab != null && !vocab.isEmpty() && tokens.length > 0 && !tokens[0].isEmpty();
        if (allTokensInVocab) {
            for (String tok : tokens) {
                if (tok.isEmpty() || !vocab.contains(tok)) {
                    allTokensInVocab = false;
                    break;
                }
            }
        }

        if (allTokensInVocab) {
            try {
                String phrase = String.join(" ", tokens);
                JSONArray grammar = new JSONArray();
                grammar.put(phrase);
                String[] prefixes = { "hey", "ok", "okay", "hi", "hello" };
                for (String p : prefixes) {
                    if (vocab.contains(p)) {
                        grammar.put(p + " " + phrase);
                    }
                }
                if (vocab.contains("stop")) grammar.put("stop");
                if (vocab.contains("wait")) grammar.put("wait");
                grammar.put("[unk]");
                Recognizer rec = new Recognizer(model, (float) SAMPLE_RATE, grammar.toString());
                rec.setMaxAlternatives(3);
                voskUsesStrictGrammar = true;
                updateNotificationStatus();
                return rec;
            } catch (Exception grammarErr) {}
        }

        try {
            Recognizer rec = new Recognizer(model, (float) SAMPLE_RATE);
            rec.setMaxAlternatives(4);
            voskUsesStrictGrammar = false;
            updateNotificationStatus();
            return rec;
        } catch (Exception openErr) {
            return null;
        }
    }

    private static List<String> parseVoskHeardTexts(String voskJson, boolean isFinal) {
        List<String> out = new ArrayList<>();
        if (voskJson == null || voskJson.trim().isEmpty()) return out;
        try {
            JSONObject obj = new JSONObject(voskJson);
            if (!isFinal) {
                String p = obj.optString("partial", "").replace("[unk]", " ").replaceAll("\\s+", " ").trim();
                if (!p.isEmpty()) out.add(p);
                return out;
            }
            JSONArray alts = obj.optJSONArray("alternatives");
            if (alts != null) {
                for (int i = 0; i < alts.length(); i++) {
                    JSONObject item = alts.optJSONObject(i);
                    if (item == null) continue;
                    String t = item.optString("text", "").replace("[unk]", " ").replaceAll("\\s+", " ").trim();
                    if (!t.isEmpty() && !out.contains(t)) {
                        out.add(t);
                    }
                }
            }
            String single = obj.optString("text", "").replace("[unk]", " ").replaceAll("\\s+", " ").trim();
            if (!single.isEmpty() && !out.contains(single)) {
                out.add(0, single);
            }
        } catch (Exception parseErr) {}
        return out;
    }

    private static boolean isWakePrefixTokenForVosk(String clean) {
        return isWakePrefixToken(clean)
            || "a".equals(clean) || "eh".equals(clean) || "oh".equals(clean) || "the".equals(clean);
    }

    private static boolean isStrongVoskPrefix(String prevClean) {
        return isWakePrefixToken(prevClean);
    }

    private String extractWakeTailForVosk(String heard) {
        return extractWakeTailForVosk(heard, false);
    }

    private String extractWakeTailForVosk(String heard, boolean strictMusic) {
        String tail = extractWakeTail(heard);
        if (tail != null) return tail;
        if (heard == null) return null;
        String trimmed = heard.trim();
        if (trimmed.isEmpty()) return null;

        String coreWake = AlarmStore.normalizeWakeWord(wakeWord).toLowerCase(Locale.ROOT);
        if (!"ultron".equals(coreWake)) {
            return extractCustomWakeTail(trimmed, coreWake, !strictMusic);
        }

        String[] rawTokens = trimmed.split("\\s+");
        for (int i = 0; i < rawTokens.length; i++) {
            String clean = rawTokens[i].toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "");
            if (clean.isEmpty()) continue;
            String prevClean = i > 0
                ? rawTokens[i - 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "")
                : "";
            boolean hasStrongPrefix = !prevClean.isEmpty() && isStrongVoskPrefix(prevClean);
            boolean hasLoosePrefix = !prevClean.isEmpty() && isWakePrefixTokenForVosk(prevClean);
            boolean shortUtterance = rawTokens.length <= 2;

            boolean isVoskApprox = strictMusic
                ? ("electron".equals(clean) || "alton".equals(clean) || "elton".equals(clean)
                        || "atron".equals(clean) || "utron".equals(clean) || "otron".equals(clean)
                        || "ultran".equals(clean) || "ultram".equals(clean) || "oltron".equals(clean)
                        || ("ultra".equals(clean) && hasStrongPrefix))
                : (("electron".equals(clean) || "neutron".equals(clean) || "patron".equals(clean)
                        || "alton".equals(clean) || "elton".equals(clean) || "aaron".equals(clean)
                        || "aron".equals(clean) || "atron".equals(clean) || "utron".equals(clean)
                        || "otron".equals(clean) || "ultran".equals(clean) || "ultram".equals(clean)
                        || "oltron".equals(clean))
                    || (("ultra".equals(clean) || "alter".equals(clean) || "altar".equals(clean)
                            || "ron".equals(clean) || "iron".equals(clean) || "alone".equals(clean))
                        && (hasLoosePrefix || shortUtterance))
                    || (("tron".equals(clean) || "turn".equals(clean) || "gone".equals(clean)
                            || "run".equals(clean))
                        && hasStrongPrefix));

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
                boolean unconditionalPair =
                    "illgone".equals(pair) || "allturn".equals(pair) || "illturn".equals(pair)
                        || "illrun".equals(pair) || "atrun".equals(pair) || "atron".equals(pair)
                        || "eltron".equals(pair) || "ultron".equals(pair) || "alteron".equals(pair)
                        || "altaron".equals(pair) || "alltron".equals(pair) || "oldtron".equals(pair)
                        || "hellotron".equals(pair) || "hellorun".equals(pair) || "helloturn".equals(pair)
                        || "ultraon".equals(pair) || "ultraone".equals(pair) || "altwrong".equals(pair)
                        || "oldgone".equals(pair) || "oldwrong".equals(pair) || "aregone".equals(pair)
                        || "orgone".equals(pair) || "oilon".equals(pair);
                boolean shortOrPrefixedPair = !strictMusic &&
                    ("allgone".equals(pair) || "allwrong".equals(pair) || "allrun".equals(pair)
                            || "outon".equals(pair) || "iwon".equals(pair) || "alldone".equals(pair))
                        && (hasLoosePrefix || rawTokens.length <= 3);
                if (unconditionalPair || shortOrPrefixedPair || (!strictMusic && "holdon".equals(pair) && hasStrongPrefix)) {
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
        svc.shouldListen = false;
        svc.pausedForUiMic = true;
        svc.isExecutingCommand = false;
        if (svc.mainHandler != null) {
            svc.mainHandler.removeCallbacks(svc.startVadRunnable);
            svc.mainHandler.post(() -> {
                svc.stopTts();
                svc.destroyRecognizer();
            });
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
                t.join(800L);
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
            AutomaticGainControl agc = null;
            Recognizer voskRec = null;
            boolean voskWakeMatched = false;
            boolean voskWasBargeIn = false;
            boolean musicOnSpeaker = false;
            String voskWakeCmd = "";
            int postWakeSpeechChunks = 0;
            ArrayList<short[]> utterancePcm = new ArrayList<>();
            final int MAX_UTTERANCE_CHUNKS = 150;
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
                    if (AutomaticGainControl.isAvailable()) {
                        agc = AutomaticGainControl.create(sessionId);
                        if (agc != null) agc.setEnabled(true);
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
                musicOnSpeaker = false;
                boolean headsetNow = false;
                double prevSample = 0.0;
                double prevHp = 0.0;
                double smoothGain = 1.0;
                double musicFloorHpRms = 600.0;

                boolean voskFeeding = false;
                int voskFeedChunks = 0;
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
                        smoothGain = 1.0;
                        voskFeeding = false;
                        voskFeedChunks = 0;
                        voskHangoverChunks = 0;
                        postWakeWaitingTail = false;
                        postWakeSpeechChunks = 0;
                        utterancePcm.clear();
                        if (voskRec != null) {
                            try { voskRec.reset(); } catch (Exception ignored) {}
                        }
                        continue;
                    }
                    if (loopCount % 10 == 0 && vadAm != null) {
                        headsetNow = isHeadsetConnected(vadAm);
                        musicOnSpeaker = vadAm.isMusicActive() && !headsetNow;
                    }
                    loopCount++;

                    if (voskNeedsRebuild && voskRec != null) {
                        try { voskRec.close(); } catch (Exception closeErr) {}
                        voskRec = null;
                        voskNeedsRebuild = false;
                        voskFeeding = false;
                        voskFeedChunks = 0;
                        postWakeWaitingTail = false;
                        utterancePcm.clear();
                    }

                    if (voskRec == null && voskModel != null) {
                        voskRec = buildVoskRecognizerForWakeWord(voskModel);
                        voskNeedsRebuild = false;
                    }

                    int read = recorder.read(pcm, 0, pcm.length);
                    if (!vadRunning || pausedForUiMic || !shouldListen || isDestroyed) {
                        break;
                    }
                    if (read <= 0) {
                        Thread.sleep(50L);
                        continue;
                    }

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

                    // Adaptive smooth pre-gain so arm's-length "Ul-" onsets stay clear without clipping
                    if (!musicOnSpeaker && rawRms >= 65.0) {
                        double targetGain = rawRms < 2400.0 ? Math.min(4.2, 2400.0 / Math.max(120.0, rawRms)) : 1.0;
                        smoothGain = 0.65 * smoothGain + 0.35 * targetGain;
                    } else if (musicOnSpeaker) {
                        smoothGain = 1.0;
                    } else {
                        smoothGain = 0.85 * smoothGain + 0.15;
                    }

                    short[] feedPcm = new short[read];
                    if (smoothGain > 1.05) {
                        for (int i = 0; i < read; i++) {
                            int scaled = (int) Math.round(pcm[i] * smoothGain);
                            feedPcm[i] = (short) Math.max(-32767, Math.min(32767, scaled));
                        }
                    } else {
                        System.arraycopy(pcm, 0, feedPcm, 0, read);
                    }

                    // Store boosted copy in circular ring buffer
                    System.arraycopy(feedPcm, 0, ringBuf[ringHead], 0, read);
                    ringLens[ringHead] = read;
                    ringHead = (ringHead + 1) % PRE_ROLL_CHUNKS;
                    if (ringCount < PRE_ROLL_CHUNKS) ringCount++;

                    boolean ridingNow = AlarmStore.isRidingModeActive(this);

                    // Primary Offline Vosk Mode (zero ding-dong chimes, zero missed syllables)
                    if (voskRec != null) {
                        if (musicOnSpeaker && !voskFeeding) {
                            musicFloorHpRms = 0.94 * musicFloorHpRms + 0.06 * Math.min(hpRms, 1350.0);
                        }
                        boolean speechFrame = musicOnSpeaker
                            ? (hpRms >= Math.max(950.0, musicFloorHpRms * 1.35)
                                && hpRatio >= 0.12
                                && zcr >= VAD_ZCR_MIN
                                && zcr <= VAD_ZCR_MAX)
                            : (rawRms >= 95.0 || hpRms >= 60.0);

                        if (speechFrame && !voskFeeding) {
                            utterancePcm.clear();
                            postWakeSpeechChunks = 0;
                            voskFeedChunks = 0;
                            // Flush prior ring-buffer frames (excluding current frame) so word start isn't clipped
                            int startIdx = (ringHead - ringCount + PRE_ROLL_CHUNKS) % PRE_ROLL_CHUNKS;
                            for (int c = 0; c < ringCount - 1; c++) {
                                int idx = (startIdx + c) % PRE_ROLL_CHUNKS;
                                voskRec.acceptWaveForm(ringBuf[idx], ringLens[idx]);
                                if (utterancePcm.size() < MAX_UTTERANCE_CHUNKS) {
                                    short[] copy = new short[ringLens[idx]];
                                    System.arraycopy(ringBuf[idx], 0, copy, 0, ringLens[idx]);
                                    utterancePcm.add(copy);
                                }
                            }
                            voskFeeding = true;
                            voskHangoverChunks = musicOnSpeaker ? 12 : 18;
                        } else if (speechFrame) {
                            voskHangoverChunks = musicOnSpeaker ? 12 : 18;
                        } else if (voskFeeding) {
                            voskHangoverChunks--;
                        }

                        if (voskFeeding) {
                            voskFeedChunks++;
                            if (utterancePcm.size() < MAX_UTTERANCE_CHUNKS) {
                                utterancePcm.add(feedPcm);
                            }
                            boolean isFinal = voskRec.acceptWaveForm(feedPcm, read);
                            List<String> heardList = parseVoskHeardTexts(
                                isFinal ? voskRec.getResult() : voskRec.getPartialResult(),
                                isFinal
                            );

                            if (!heardList.isEmpty()) {
                                String topHeard = heardList.get(0);
                                if (isFinal && !musicOnSpeaker) {
                                    lastVoskHeardDebug = topHeard;
                                    updateNotificationStatus();
                                }
                                // Check headset TTS barge-in ("stop" / "ruko" / "bas") while ULTRON talks
                                if (allowBargeInDuringTts && headsetNow && isUltronSpeaking()) {
                                    String cleanH = topHeard.toLowerCase(Locale.ROOT).trim();
                                    if (SILENT_INTERRUPT_PATTERN.matcher(topHeard).matches()
                                            && !(cleanH.length() <= 5 && lastSpokenLower.contains(cleanH))) {
                                        if (mainHandler != null) mainHandler.post(this::stopTts);
                                        voskRec.reset();
                                        voskFeeding = false;
                                        voskFeedChunks = 0;
                                        postWakeWaitingTail = false;
                                        utterancePcm.clear();
                                        continue;
                                    }
                                    Matcher bm = BARGE_IN_RESUME_PATTERN.matcher(topHeard);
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

                                String matchedCandidate = null;
                                String matchedTail = null;
                                int maxCand = musicOnSpeaker ? 1 : heardList.size();
                                for (int ci = 0; ci < maxCand; ci++) {
                                    String cand = heardList.get(ci);
                                    String t = extractWakeTailForVosk(cand, musicOnSpeaker);
                                    if (t != null) {
                                        matchedCandidate = cand;
                                        matchedTail = t;
                                        break;
                                    }
                                }
                                if (matchedTail != null) {
                                    lastVoskHeardDebug = matchedCandidate;
                                    updateNotificationStatus();
                                    if (!matchedTail.isEmpty() && SILENT_INTERRUPT_PATTERN.matcher(matchedTail).matches()) {
                                        if (mainHandler != null) mainHandler.post(this::stopTts);
                                        voskRec.reset();
                                        voskFeeding = false;
                                        voskFeedChunks = 0;
                                        postWakeWaitingTail = false;
                                        utterancePcm.clear();
                                        continue;
                                    }
                                    pendingWakeTail = matchedTail;
                                    if (!postWakeWaitingTail) {
                                        postWakeWaitingTail = true;
                                        postWakeChunks = 0;
                                        postWakeQuietChunks = 0;
                                        postWakeSpeechChunks = 0;
                                    }
                                    if (musicOnSpeaker) {
                                        // On loudspeaker music, break fast so requestTransientDuckFocus() quiets the song immediately!
                                        voskWakeMatched = true;
                                        voskWakeCmd = pendingWakeTail.length() >= 3 ? pendingWakeTail : "";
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
                                    postWakeSpeechChunks++;
                                }
                                // Stop 350ms after speech ends, or max 4.5s if Boss spoke a full one-breath command
                                if (postWakeQuietChunks >= 7 || postWakeChunks >= 90) {
                                    voskWakeMatched = true;
                                    voskWakeCmd = pendingWakeTail.length() >= 3 ? pendingWakeTail : "";
                                    vadRunning = false;
                                    break;
                                }
                            }

                            // During loudspeaker music, cap feed window at ~2.75s so song lyrics never poison the beam
                            boolean musicWindowExpired = musicOnSpeaker && !postWakeWaitingTail && voskFeedChunks >= 55;
                            if (voskHangoverChunks <= 0 || musicWindowExpired) {
                                // Flush final Kaldi lattice before resetting — short single words often only appear here!
                                try {
                                    List<String> finalList = parseVoskHeardTexts(voskRec.getFinalResult(), true);
                                    if (!finalList.isEmpty()) {
                                        if (!musicOnSpeaker) {
                                            lastVoskHeardDebug = finalList.get(0);
                                            updateNotificationStatus();
                                        }
                                        int maxFin = musicOnSpeaker ? 1 : finalList.size();
                                        for (int fi = 0; fi < maxFin; fi++) {
                                            String finalCand = finalList.get(fi);
                                            String finalTail = extractWakeTailForVosk(finalCand, musicOnSpeaker);
                                            if (finalTail != null) {
                                                lastVoskHeardDebug = finalCand;
                                                updateNotificationStatus();
                                                voskWakeMatched = true;
                                                voskWakeCmd = finalTail.length() >= 3 ? finalTail : "";
                                                vadRunning = false;
                                                break;
                                            }
                                        }
                                        if (voskWakeMatched) break;
                                    }
                                } catch (Exception finalErr) {}
                                if (postWakeWaitingTail) {
                                    voskWakeMatched = true;
                                    voskWakeCmd = pendingWakeTail.length() >= 3 ? pendingWakeTail : "";
                                    vadRunning = false;
                                    break;
                                }
                                voskRec.reset();
                                voskFeeding = false;
                                voskFeedChunks = 0;
                                utterancePcm.clear();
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
                if (agc != null) {
                    try { agc.release(); } catch (Exception ignored) {}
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

            if (shouldListen && !pausedForUiMic && !isDestroyed && !vadRunning && mainHandler != null) {
                if (voskWakeMatched) {
                    final String wakeCmdFinal = voskWakeCmd;
                    final boolean wasBargeIn = voskWasBargeIn;
                    final boolean wasMusicOnSpeaker = musicOnSpeaker;
                    final boolean hasAudioPayload = !wasBargeIn
                        && !wasMusicOnSpeaker
                        && (!wakeCmdFinal.isEmpty() || postWakeSpeechChunks >= 5)
                        && utterancePcm.size() >= 10;
                    final String wavB64Final = hasAudioPayload
                        ? pcmChunksToWavBase64(utterancePcm, SAMPLE_RATE)
                        : null;
                    mainHandler.post(() -> {
                        if (!shouldListen || isDestroyed) return;
                        if (wasBargeIn && wakeCmdFinal.isEmpty()) {
                            // Barge-in "Ruko / Wait" -> stop TTS and listen immediately without repeating "Haan Boss?"
                            stopTts();
                            isExecutingCommand = true;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 160L);
                        } else if (wasMusicOnSpeaker) {
                            // Only run unambiguous local media/app commands fast; otherwise duck YouTube first & use Google SpeechRecognizer!
                            isExecutingCommand = true;
                            if (!wakeCmdFinal.isEmpty()
                                    && (tryLocalFastMediaControl(wakeCmdFinal) || tryLocalFastAppLaunch(wakeCmdFinal))) {
                                return;
                            }
                            onWakeDetected("");
                        } else if (wavB64Final != null && !wavB64Final.isEmpty()) {
                            onWakeWithAudio(wavB64Final, wakeCmdFinal);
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
        if (pausedForUiMic || isDestroyed) return;
        if (!shouldListen && !incomingCallChoiceMode) return;
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            if (!incomingCallChoiceMode) stopSelfCleanly();
            return;
        }
        if (!directCommandMode && !incomingCallChoiceMode && isAudioBusy()) {
            scheduleNextVadMonitor(1500L);
            return;
        }

        final boolean bargeInSession = allowBargeInDuringTts && isUltronSpeaking();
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
                        if ((error == SpeechRecognizer.ERROR_NETWORK
                                || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT)
                                && directRetryCount == 0) {
                            directRetryCount = 1;
                            forceOfflineAsrNext = true;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 250L);
                            return;
                        }
                        if ((error == SpeechRecognizer.ERROR_NO_MATCH
                                || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                                || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                                || error == SpeechRecognizer.ERROR_AUDIO)
                                && directRetryCount == 0) {
                            directRetryCount = 1;
                            mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 350L);
                            return;
                        }
                        forceOfflineAsrNext = false;
                        directRetryCount = 0;
                        speakText("Awaaz clear nahi aayi Boss, dobara Hey " + wakeWord + " boliyega.");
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
            if (forceOfflineAsrNext || isNetworkWeak()) {
                recIntent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            }
            forceOfflineAsrNext = false;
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

    private static String consonantSkeleton(String word) {
        return word.toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "").replaceAll("[aeiouyhw]", "");
    }

    private static boolean isCustomSingleTokenMatch(String clean, String target, boolean hasPrefix, boolean looseForVosk) {
        if (clean == null || clean.isEmpty() || target == null || target.isEmpty()) return false;
        if (clean.equals(target)) return true;
        if (target.length() <= 3) {
            return hasPrefix && editDistance(clean, target) <= 1;
        }
        int maxDist = (hasPrefix && clean.length() >= 5) ? 2 : (looseForVosk && target.length() >= 5 ? 2 : 1);
        if (editDistance(clean, target) <= maxDist) return true;
        if (Math.abs(clean.length() - target.length()) <= 2) {
            String skA = consonantSkeleton(clean);
            String skB = consonantSkeleton(target);
            if (skA.length() >= 3 && skA.equals(skB)) return true;
        }
        return false;
    }

    private static String extractCustomWakeTail(String rawCandidate, String coreWake, boolean forVosk) {
        String[] wakeTokens = coreWake.toLowerCase(Locale.ROOT)
            .replaceAll("[^a-z0-9\\u0900-\\u097f\\s]", " ")
            .trim()
            .split("\\s+");
        if (wakeTokens.length == 0 || wakeTokens[0].isEmpty()) return null;

        String[] rawTokens = rawCandidate.trim().split("\\s+");
        StringBuilder mergedTargetSb = new StringBuilder();
        for (String wt : wakeTokens) mergedTargetSb.append(wt);
        String mergedTarget = mergedTargetSb.toString();

        for (int i = 0; i < rawTokens.length; i++) {
            String clean = rawTokens[i].toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\u0900-\\u097f]", "");
            if (clean.isEmpty()) continue;
            String prevClean = i > 0
                ? rawTokens[i - 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\u0900-\\u097f]", "")
                : "";
            boolean hasPrefix = forVosk ? isWakePrefixTokenForVosk(prevClean) : isWakePrefixToken(prevClean);

            if (wakeTokens.length == 1) {
                String target = wakeTokens[0];
                if (isCustomSingleTokenMatch(clean, target, hasPrefix, forVosk)) {
                    StringBuilder sb = new StringBuilder();
                    for (int k = i + 1; k < rawTokens.length; k++) {
                        if (sb.length() > 0) sb.append(' ');
                        sb.append(rawTokens[k]);
                    }
                    return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
                }
                if (i + 1 < rawTokens.length && target.length() >= 4) {
                    String nextClean = rawTokens[i + 1].toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\u0900-\\u097f]", "");
                    if ((clean + nextClean).equals(target) || (forVosk && editDistance(clean + nextClean, target) <= 1)) {
                        StringBuilder sb = new StringBuilder();
                        for (int k = i + 2; k < rawTokens.length; k++) {
                            if (sb.length() > 0) sb.append(' ');
                            sb.append(rawTokens[k]);
                        }
                        return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
                    }
                }
            } else {
                if (i + wakeTokens.length <= rawTokens.length) {
                    boolean allMatch = true;
                    for (int wIdx = 0; wIdx < wakeTokens.length; wIdx++) {
                        String tok = rawTokens[i + wIdx].toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\u0900-\\u097f]", "");
                        if (!isCustomSingleTokenMatch(tok, wakeTokens[wIdx], wIdx == 0 && hasPrefix, forVosk)) {
                            allMatch = false;
                            break;
                        }
                    }
                    if (allMatch) {
                        StringBuilder sb = new StringBuilder();
                        for (int k = i + wakeTokens.length; k < rawTokens.length; k++) {
                            if (sb.length() > 0) sb.append(' ');
                            sb.append(rawTokens[k]);
                        }
                        return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
                    }
                }
                if (clean.equals(mergedTarget)) {
                    StringBuilder sb = new StringBuilder();
                    for (int k = i + 1; k < rawTokens.length; k++) {
                        if (sb.length() > 0) sb.append(' ');
                        sb.append(rawTokens[k]);
                    }
                    return sb.toString().replaceAll("^[,:.!?\\s]+", "").trim();
                }
            }
        }
        return null;
    }

    private String extractWakeTail(String rawCandidate) {
        if (rawCandidate == null) return null;
        String trimmed = rawCandidate.trim();
        if (trimmed.isEmpty()) return null;

        String coreWake = AlarmStore.normalizeWakeWord(wakeWord).toLowerCase(Locale.ROOT);
        if (!"ultron".equals(coreWake)) {
            return extractCustomWakeTail(trimmed, coreWake, false);
        }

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

            boolean canBargeInNow = bargeInSession || isUltronSpeaking();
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

        // Duck loudspeaker music immediately before "Haan Boss?" and Google SpeechRecognizer
        requestTransientDuckFocus();
        speakText("Haan Boss?");
        waitUntilTtsDoneAndRun(() -> {
            if (shouldListen && !isDestroyed && mainHandler != null) {
                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 300L);
            } else {
                isExecutingCommand = false;
            }
        });
    }

    private void onWakeWithAudio(String audioWavBase64, String hintText) {
        stopVadMonitor();
        stopTts();
        destroyRecognizer();
        isExecutingCommand = true;
        sendCommandToChatApi(hintText != null ? hintText.trim() : "", audioWavBase64);
    }

    private static String pcmChunksToWavBase64(List<short[]> chunks, int sampleRate) {
        if (chunks == null || chunks.isEmpty()) return null;
        int totalSamples = 0;
        for (short[] c : chunks) {
            if (c != null) totalSamples += c.length;
        }
        if (totalSamples < 800) return null;

        int dataSize = totalSamples * 2;
        ByteArrayOutputStream out = new ByteArrayOutputStream(44 + dataSize);
        try {
            writeWavHeader(out, dataSize, sampleRate);
            byte[] buf = new byte[1600];
            for (short[] c : chunks) {
                if (c == null) continue;
                int bLen = c.length * 2;
                if (buf.length < bLen) buf = new byte[bLen];
                for (int i = 0; i < c.length; i++) {
                    short s = c[i];
                    buf[i * 2] = (byte) (s & 0xff);
                    buf[i * 2 + 1] = (byte) ((s >> 8) & 0xff);
                }
                out.write(buf, 0, bLen);
            }
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static void writeWavHeader(OutputStream out, int dataSize, int sampleRate) throws Exception {
        int byteRate = sampleRate * 2;
        int chunkSize = 36 + dataSize;
        byte[] header = new byte[44];
        header[0] = 'R'; header[1] = 'I'; header[2] = 'F'; header[3] = 'F';
        header[4] = (byte) (chunkSize & 0xff);
        header[5] = (byte) ((chunkSize >> 8) & 0xff);
        header[6] = (byte) ((chunkSize >> 16) & 0xff);
        header[7] = (byte) ((chunkSize >> 24) & 0xff);
        header[8] = 'W'; header[9] = 'A'; header[10] = 'V'; header[11] = 'E';
        header[12] = 'f'; header[13] = 'm'; header[14] = 't'; header[15] = ' ';
        header[16] = 16; header[17] = 0; header[18] = 0; header[19] = 0;
        header[20] = 1; header[21] = 0; // PCM
        header[22] = 1; header[23] = 0; // Mono
        header[24] = (byte) (sampleRate & 0xff);
        header[25] = (byte) ((sampleRate >> 8) & 0xff);
        header[26] = (byte) ((sampleRate >> 16) & 0xff);
        header[27] = (byte) ((sampleRate >> 24) & 0xff);
        header[28] = (byte) (byteRate & 0xff);
        header[29] = (byte) ((byteRate >> 8) & 0xff);
        header[30] = (byte) ((byteRate >> 16) & 0xff);
        header[31] = (byte) ((byteRate >> 24) & 0xff);
        header[32] = 2; header[33] = 0; // BlockAlign
        header[34] = 16; header[35] = 0; // BitsPerSample
        header[36] = 'd'; header[37] = 'a'; header[38] = 't'; header[39] = 'a';
        header[40] = (byte) (dataSize & 0xff);
        header[41] = (byte) ((dataSize >> 8) & 0xff);
        header[42] = (byte) ((dataSize >> 16) & 0xff);
        header[43] = (byte) ((dataSize >> 24) & 0xff);
        out.write(header);
    }

    private File getWakeAckCacheFile(String gender) {
        String safe = "female".equalsIgnoreCase(gender) ? "female" : "male";
        return new File(getCacheDir(), "bg_wake_ack_" + safe + ".mp3");
    }

    private void precacheWakeAckAsync() {
        if (isDestroyed) return;
        if (ttsExecutor == null || ttsExecutor.isShutdown()) {
            ttsExecutor = Executors.newSingleThreadExecutor();
        }
        final String g = voiceGender;
        final File cacheFile = getWakeAckCacheFile(g);
        if (cacheFile.exists() && cacheFile.length() > 1000L) return;
        ttsExecutor.execute(() -> {
            if (isDestroyed) return;
            File dl = downloadNeuralTtsToFile("Haan Boss?", "Haan Boss?", g, cacheFile);
            if (dl == null && cacheFile.exists() && cacheFile.length() < 1000L) {
                try { cacheFile.delete(); } catch (Exception ignored) {}
            }
        });
    }

    private File downloadNeuralTtsToFile(String text, String ttsText, String gender, File targetMp3) {
        if (isNetworkOffline()) return null;
        boolean weakNet = isNetworkWeak();
        HttpURLConnection conn = null;
        try {
            URL url = new URL(TTS_ENDPOINT);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(weakNet ? 2500 : 5000);
            conn.setReadTimeout(weakNet ? 5000 : 12000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");

            JSONObject payload = new JSONObject();
            payload.put("text", text);
            payload.put("voiceGender", "female".equalsIgnoreCase(gender) ? "female" : "male");
            payload.put("pg13Mode", AlarmStore.isPg13Enabled(this));
            if (ttsText != null && !ttsText.trim().isEmpty()) {
                payload.put("ttsText", ttsText.trim());
            }
            byte[] bodyBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bodyBytes);
            }

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return null;

            String ctype = conn.getContentType();
            String ctypeLower = ctype != null ? ctype.toLowerCase(Locale.ROOT) : "";
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            try (InputStream in = conn.getInputStream()) {
                while ((n = in.read(buf)) > 0) {
                    baos.write(buf, 0, n);
                }
            }
            byte[] raw = baos.toByteArray();
            if (raw.length < 256) return null;

            if (ctypeLower.contains("audio/l16")) {
                int sampleRate = 24000;
                Matcher rm = Pattern.compile("rate=(\\d+)").matcher(ctypeLower);
                if (rm.find()) {
                    try { sampleRate = Integer.parseInt(rm.group(1)); } catch (Exception ignored) {}
                }
                File wavFile = new File(targetMp3.getAbsolutePath() + ".wav");
                try (FileOutputStream fos = new FileOutputStream(wavFile)) {
                    writeWavHeader(fos, raw.length, sampleRate);
                    fos.write(raw);
                }
                return wavFile;
            }

            try (FileOutputStream fos = new FileOutputStream(targetMp3)) {
                fos.write(raw);
            }
            return targetMp3;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void speakText(String text) {
        speakText(text, null);
    }

    private void speakText(String text, String ttsOverride) {
        String sourceText = (ttsOverride != null && !ttsOverride.trim().isEmpty()) ? ttsOverride : text;
        if (sourceText == null || sourceText.trim().isEmpty()) {
            lastUtteranceId = "";
            neuralSpeaking = false;
            return;
        }
        String clean = sourceText
            .replaceAll("[*`#_>~]+", " ")
            .replaceAll("https?://\\S+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (clean.isEmpty()) {
            lastUtteranceId = "";
            neuralSpeaking = false;
            return;
        }

        releaseActiveSpeechOutputs();
        final int myGen = ttsGeneration.incrementAndGet();
        final String uttId = "ultron_bg_reply_" + System.currentTimeMillis();
        final String displayRaw = (text != null && !text.trim().isEmpty()) ? text.trim() : clean;
        final String g = voiceGender;
        lastSpokenLower = clean.toLowerCase(Locale.ROOT);
        lastUtteranceId = uttId;
        neuralSpeaking = true;

        // Fast zero-latency cached neural audio for "Haan Boss?"
        final File wakeCache = "Haan Boss?".equalsIgnoreCase(clean) ? getWakeAckCacheFile(g) : null;
        if (wakeCache != null && wakeCache.exists() && wakeCache.length() > 1000L) {
            playNeuralAudioFile(wakeCache, clean, uttId, myGen, false);
            return;
        }

        if (ttsExecutor == null || ttsExecutor.isShutdown()) {
            ttsExecutor = Executors.newSingleThreadExecutor();
        }
        ttsExecutor.execute(() -> {
            if (ttsGeneration.get() != myGen || isDestroyed) return;
            File outFile = wakeCache != null
                ? wakeCache
                : new File(getCacheDir(), "bg_tts_" + myGen + ".mp3");
            File downloaded = downloadNeuralTtsToFile(displayRaw, ttsOverride != null ? clean : null, g, outFile);
            if (ttsGeneration.get() != myGen || isDestroyed) {
                if (downloaded != null && wakeCache == null) {
                    try { downloaded.delete(); } catch (Exception ignored) {}
                }
                return;
            }
            if (mainHandler != null) {
                final boolean deleteAfter = (wakeCache == null);
                mainHandler.post(() -> {
                    if (ttsGeneration.get() != myGen || isDestroyed) {
                        if (downloaded != null && deleteAfter) {
                            try { downloaded.delete(); } catch (Exception ignored) {}
                        }
                        return;
                    }
                    if (downloaded != null && downloaded.exists()) {
                        playNeuralAudioFile(downloaded, clean, uttId, myGen, deleteAfter);
                    } else {
                        speakWithAndroidTtsFallback(clean, uttId);
                    }
                });
            }
        });
    }

    private void playNeuralAudioFile(
        File audioFile,
        String fallbackCleanText,
        String uttId,
        int expectedGen,
        boolean deleteAfterPlay
    ) {
        if (ttsGeneration.get() != expectedGen || isDestroyed) return;
        try {
            MediaPlayer mp = new MediaPlayer();
            neuralPlayer = mp;
            mp.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            );
            mp.setDataSource(audioFile.getAbsolutePath());
            mp.setOnCompletionListener(player -> {
                if (neuralPlayer == player) neuralPlayer = null;
                try { player.release(); } catch (Exception ignored) {}
                if (deleteAfterPlay) {
                    try { audioFile.delete(); } catch (Exception ignored) {}
                }
                if (ttsGeneration.get() == expectedGen) {
                    neuralSpeaking = false;
                }
                firePendingTtsCallbackIfMatched(uttId);
            });
            mp.setOnErrorListener((player, what, extra) -> {
                if (neuralPlayer == player) neuralPlayer = null;
                try { player.release(); } catch (Exception ignored) {}
                if (deleteAfterPlay) {
                    try { audioFile.delete(); } catch (Exception ignored) {}
                }
                if (ttsGeneration.get() == expectedGen) {
                    speakWithAndroidTtsFallback(fallbackCleanText, uttId);
                }
                return true;
            });
            mp.prepare();
            if (ttsGeneration.get() != expectedGen || isDestroyed) {
                if (neuralPlayer == mp) neuralPlayer = null;
                try { mp.release(); } catch (Exception ignored) {}
                return;
            }
            neuralSpeaking = true;
            mp.start();
        } catch (Exception playErr) {
            neuralPlayer = null;
            if (deleteAfterPlay) {
                try { audioFile.delete(); } catch (Exception deleteErr) {}
            }
            speakWithAndroidTtsFallback(fallbackCleanText, uttId);
        }
    }

    private void speakWithAndroidTtsFallback(String clean, String uttId) {
        neuralSpeaking = false;
        if (!ttsReady || tts == null || clean == null || clean.isEmpty()) {
            lastUtteranceId = "";
            firePendingTtsCallbackIfMatched(uttId);
            return;
        }
        try {
            tts.speak(clean, TextToSpeech.QUEUE_FLUSH, null, uttId);
        } catch (Exception ignored) {
            lastUtteranceId = "";
            firePendingTtsCallbackIfMatched(uttId);
        }
    }

    private void waitUntilTtsDoneAndRun(Runnable action) {
        if (mainHandler == null) return;
        if (pendingTtsTimeout != null) {
            mainHandler.removeCallbacks(pendingTtsTimeout);
            pendingTtsTimeout = null;
        }
        if ((!neuralSpeaking && (!ttsReady || tts == null)) || lastUtteranceId == null || lastUtteranceId.isEmpty()) {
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
        mainHandler.postDelayed(pendingTtsTimeout, 6500L);
    }

    private boolean tryLocalFastAppLaunch(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        if (AlarmStore.isPg13Enabled(this)
                && lower.matches(".*\\b(porn|xxx|nsfw|hentai|onlyfans|xvideos|xnxx|pornhub|nude|18\\+)\\b.*")) {
            return false;
        }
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
        List<DeviceActionExecutor.AppCandidate> appMatches = isSpecial
            ? null
            : DeviceActionExecutor.findMatchingAppCandidates(this, candidate);
        String resolvedPkg = isSpecial
            ? candidate
            : ((appMatches != null && !appMatches.isEmpty())
                ? appMatches.get(0).packageName
                : DeviceActionExecutor.resolvePackageName(this, candidate));
        if (resolvedPkg == null) return false;

        final String appLabel = candidate;
        String normLabel = appLabel.toLowerCase(Locale.ROOT);
        boolean isInteractiveApp = normLabel.contains("youtube") || normLabel.contains("revanced")
            || normLabel.contains("rvx") || normLabel.contains("spotify")
            || normLabel.contains("saavn") || normLabel.contains("google")
            || normLabel.contains("maps");
        String rawReply;
        final String devReply;
        if (isInteractiveApp) {
            boolean isMusic = normLabel.contains("spotify") || normLabel.contains("music") || normLabel.contains("saavn");
            boolean isSearch = normLabel.contains("google") || normLabel.contains("maps");
            if (isMusic) {
                rawReply = appLabel + " khol rahi hoon, Boss — kaunsa gaana bajau?";
                devReply = appLabel + " खोल रही हूँ Boss — कौनसा गाना बजाऊँ?";
            } else if (isSearch) {
                rawReply = appLabel + " khol rahi hoon, Boss — kya search karu?";
                devReply = appLabel + " खोल रही हूँ Boss — क्या search करूँ?";
            } else {
                rawReply = appLabel + " khol rahi hoon, Boss — batayein kya play ya search karu?";
                devReply = appLabel + " खोल रही हूँ Boss — बताइए क्या play या search करूँ?";
            }
            if (!"female".equals(voiceGender)) {
                rawReply = rawReply.replace("kar rahi hoon", "kar raha hoon");
            }
        } else {
            rawReply = ("female".equals(voiceGender)
                ? appLabel + " open kar rahi hoon, Boss!"
                : appLabel + " open kar raha hoon, Boss!");
            devReply = null;
        }
        final String reply = rawReply;
        final boolean expectFollowUp = isInteractiveApp;

        if (mainHandler != null) {
            mainHandler.post(() -> {
                boolean hasOverlay =
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
                DeviceActionExecutor.ActionResult res =
                    DeviceActionExecutor.launchApp(this, appLabel, "");
                if (res.needsAppChoice && res.appOptions != null && !res.appOptions.isEmpty()) {
                    pendingAppRequestName = appLabel;
                    pendingAppOptions = res.appOptions;
                    pendingSimOptions = null;
                    pendingChoiceSetAtMs = System.currentTimeMillis();
                    promptAndListenForChoice(buildAppChoicePrompt(appLabel, res.appOptions), null);
                    return;
                }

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

                    if (isInteractiveApp) {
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
                        sess.put("awaitingStep", (normLabel.contains("google") || normLabel.contains("maps")) ? "site_action" : "song_name");
                        AlarmStore.setBgWebSession(this, sess);
                    }
                } catch (Exception ignored) {}

                if (!res.opened || !hasOverlay) {
                    if (res.fallbackIntent != null) {
                        postActionFallbackNotification(appLabel, res.fallbackIntent);
                    }
                    speakText(hasOverlay ? reply : "Allow BG Launch permission chahiye Boss — notification tap karke " + appLabel + " kholein!");
                    waitUntilTtsDoneAndRun(() -> {
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) {
                            scheduleNextVadMonitor(1200L);
                        }
                    });
                    return;
                }

                allowBargeInDuringTts = !expectFollowUp;
                if (devReply != null) {
                    speakText(reply, devReply);
                } else {
                    speakText(reply);
                }
                waitUntilTtsDoneAndRun(() -> {
                    if (expectFollowUp && shouldListen && !isDestroyed && mainHandler != null) {
                        mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 520L);
                    } else {
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) {
                            scheduleNextVadMonitor(1200L);
                        }
                    }
                });
            });
        } else {
            isExecutingCommand = false;
        }
        return true;
    }

    private boolean tryLocalFastRidingMode(String rawCmd) {
        String lower = rawCmd != null ? rawCmd.toLowerCase(Locale.ROOT).trim() : "";
        if (!lower.matches(".*\\b(riding\\s*mode|ride\\s*mode|bike\\s*mode|writing\\s*mode|reading\\s*mode|ryding\\s*mode|riding\\s*mod|riding\\s*more|turn\\s+(?:on|off)\\s+riding|riding\\s+(?:on|off|band|deactivate|activate|start|stop|chalu|khatam|hata|hatao))\\b.*")) {
            return false;
        }
        boolean deactivate = lower.matches(".*\\b(off|stop|deactivate|disable|band|close|khatam|exit|hata|hatao|rok|roko)\\b.*");
        boolean enable = !deactivate;
        AlarmStore.setRidingModeActive(this, enable);

        final String reply = enable
            ? ("female".equals(voiceGender)
                ? "Riding Mode activate kar diya hai, Boss! Incoming call aane par main naam bolkar Accept ya Decline puchungi."
                : "Riding Mode activate kar diya hai, Boss! Incoming call aane par main naam bolkar Accept ya Decline puchunga.")
            : "Riding Mode deactivate kar diya hai, Boss!";
        final String devReply = enable
            ? "Riding Mode activate कर दिया है Boss!"
            : "Riding Mode बंद कर दिया है Boss!";

        try {
            JSONObject logEntry = new JSONObject();
            logEntry.put("userText", rawCmd);
            logEntry.put("replyText", reply);
            JSONObject act = new JSONObject();
            act.put("actionType", "riding_mode");
            act.put("targetName", enable ? "Riding Mode ON" : "Riding Mode OFF");
            act.put("ridingModeAction", enable ? "activate" : "deactivate");
            logEntry.put("deviceAction", act);
            logEntry.put("timestamp", System.currentTimeMillis());
            AlarmStore.appendPendingBgHistory(this, logEntry);
            AlarmStore.appendBgChatTurn(this, rawCmd, reply);
        } catch (Exception ignored) {}

        if (mainHandler != null) {
            mainHandler.post(() -> {
                speakText(reply, devReply);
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

    private boolean tryLocalFastMediaControl(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        if (lower.matches(".*\\b(riding|reading|writing|bike|mode|alarm|reminder|listen)\\b.*")) {
            return false;
        }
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

    private void clearPendingChoice() {
        pendingChoiceSetAtMs = 0L;
        pendingSimContactName = "";
        pendingSimPhoneNumber = "";
        pendingSimOptions = null;
        pendingAppRequestName = "";
        pendingAppOptions = null;
        pendingCallTargetAsk = false;
        pendingContactSuggestions = null;
        pendingSuggestionSimHint = "";
    }

    private String buildContactSuggestionPrompt(
        String heardName,
        List<RidingCallManager.ContactMatch> suggestions
    ) {
        if (suggestions == null || suggestions.isEmpty()) {
            return "Contacts mein " + heardName + " nahi mila Boss — kisko call karu?";
        }
        if (suggestions.size() == 1) {
            return heardName + " nahi mila Boss — kya aap " + suggestions.get(0).displayName
                + " ko call karna chahte hain? Haan ya Nahi boliye.";
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < suggestions.size(); i++) {
            if (i > 0) sb.append(i == suggestions.size() - 1 ? " ya " : ", ");
            sb.append(i + 1).append(") ").append(suggestions.get(i).displayName);
        }
        return heardName + " nahi mila Boss — kya inmein se kisi ko call karu: " + sb + "?";
    }

    private String buildSimChoicePrompt(String contactName, List<RidingCallManager.SimSlot> sims) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < sims.size(); i++) {
            if (i > 0) sb.append(i == sims.size() - 1 ? " ya " : ", ");
            sb.append(sims.get(i).label);
        }
        return "Do SIM hain Boss: " + sb + " — " + contactName + " ko kis SIM se call karu?";
    }

    private String buildAppChoicePrompt(String appName, List<DeviceActionExecutor.AppCandidate> apps) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < apps.size(); i++) {
            if (i > 0) sb.append(i == apps.size() - 1 ? " ya " : ", ");
            sb.append(i + 1).append(") ").append(apps.get(i).label);
        }
        return "Aapke phone mein " + apps.size() + " apps mile hain Boss: " + sb + " — kaunsa open karu?";
    }

    private void promptAndListenForChoice(String spokenPrompt, String devTtsOverride) {
        if (mainHandler == null) {
            isExecutingCommand = false;
            return;
        }
        Runnable runPrompt = () -> {
            allowBargeInDuringTts = false;
            requestTransientDuckFocus();
            if (devTtsOverride != null && !devTtsOverride.isEmpty()) {
                speakText(spokenPrompt, devTtsOverride);
            } else {
                speakText(spokenPrompt);
            }
            waitUntilTtsDoneAndRun(() -> {
                if (shouldListen && !isDestroyed && mainHandler != null) {
                    mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 260L);
                } else {
                    isExecutingCommand = false;
                }
            });
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runPrompt.run();
        } else {
            mainHandler.post(runPrompt);
        }
    }

    private boolean tryResolvePendingChoice(String rawCmd) {
        boolean hasSim = pendingSimOptions != null && !pendingSimOptions.isEmpty();
        boolean hasApp = pendingAppOptions != null && !pendingAppOptions.isEmpty();
        boolean hasSugg = pendingContactSuggestions != null && !pendingContactSuggestions.isEmpty();
        if (!hasSim && !hasApp && !hasSugg && !pendingCallTargetAsk) return false;
        if (System.currentTimeMillis() - pendingChoiceSetAtMs > 45_000L) {
            clearPendingChoice();
            return false;
        }

        String lower = rawCmd != null ? rawCmd.toLowerCase(Locale.ROOT).trim() : "";
        if (lower.matches(".*\\b(cancel|rehne\\s*do|mat\\s*karo|chhodo|chhod|chordo|nahi|nope|band\\s*karo|na|no)\\b.*")) {
            clearPendingChoice();
            if (mainHandler != null) {
                mainHandler.post(() -> {
                    speakText("Theek hai Boss, cancel kar diya.");
                    waitUntilTtsDoneAndRun(() -> {
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1000L);
                    });
                });
            } else {
                isExecutingCommand = false;
            }
            return true;
        }

        if (hasSugg) {
            List<RidingCallManager.ContactMatch> suggs = pendingContactSuggestions;
            String savedSimHint = pendingSuggestionSimHint;
            RidingCallManager.ContactMatch picked = null;
            if (lower.matches(".*\\b(haan|hanji|ha|yes|yeah|yep|yup|ok|okay|theek\\s*hai|kar\\s*do|kardo|lagao|laga\\s*do|dial|1|first|pehla|pehli|one|ek|yahi|wohi|wahi|same)\\b.*")) {
                picked = suggs.get(0);
            } else if (suggs.size() >= 2 && lower.matches(".*\\b(2|two|do|second|2nd|dusra|dusri|doosra|doosri)\\b.*")) {
                picked = suggs.get(1);
            } else if (suggs.size() >= 3 && lower.matches(".*\\b(3|three|teen|third|3rd|tisra|tisri|teesra|teesri)\\b.*")) {
                picked = suggs.get(2);
            } else {
                String normCmd = RidingCallManager.normalizeHinglishPhonetic(lower);
                for (RidingCallManager.ContactMatch cm : suggs) {
                    String normName = RidingCallManager.normalizeHinglishPhonetic(cm.displayName);
                    if (!normCmd.isEmpty() && (normName.contains(normCmd) || normCmd.contains(normName))) {
                        picked = cm;
                        break;
                    }
                }
            }

            if (picked == null) {
                // If Boss asked a totally new command or spoke another name, clear suggestion and process normally
                clearPendingChoice();
                if (lower.matches(".*\\b(open|kholo|play|song|music|alarm|reminder|search|weather|riding)\\b.*")) {
                    return false;
                }
                return tryLocalFastPhoneCall("call " + rawCmd);
            }

            clearPendingChoice();
            RidingCallManager.CallPlaceResult callRes = RidingCallManager.placeCallWithSimHint(
                this, picked.phoneNumber, picked.displayName, savedSimHint, 0
            );
            if (callRes.needsSimChoice && callRes.simOptions != null && !callRes.simOptions.isEmpty()) {
                pendingSimContactName = picked.displayName;
                pendingSimPhoneNumber = picked.phoneNumber;
                pendingSimOptions = callRes.simOptions;
                pendingChoiceSetAtMs = System.currentTimeMillis();
                promptAndListenForChoice(buildSimChoicePrompt(picked.displayName, callRes.simOptions), null);
                return true;
            }
            final String reply = (!callRes.initiated && callRes.intent != null)
                ? picked.displayName + " ko call karne ke liye notification tap karein Boss."
                : picked.displayName + ("female".equals(voiceGender) ? " ko call laga rahi hoon, Boss!" : " ko call laga raha hoon, Boss!");
            if (!callRes.initiated && callRes.intent != null) {
                postActionFallbackNotification("Call " + picked.displayName, callRes.intent);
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

        if (pendingCallTargetAsk && !hasSim && !hasApp) {
            pendingCallTargetAsk = false;
            if (lower.matches(".*\\b(open|kholo|play|song|music|alarm|reminder|search|weather|riding)\\b.*")) {
                clearPendingChoice();
                return false;
            }
            return tryLocalFastPhoneCall("call " + rawCmd);
        }

        if (hasSim) {
            RidingCallManager.SimSlot chosen = RidingCallManager.matchRequestedSim(pendingSimOptions, lower);
            if (chosen == null) {
                // If Boss issued a brand new command, clear stale SIM prompt and run it
                if (lower.matches(".*\\b(open|kholo|play|song|music|alarm|reminder|search|weather|whatsapp|youtube)\\b.*")) {
                    clearPendingChoice();
                    return false;
                }
                promptAndListenForChoice(
                    "Clear nahi hua Boss — SIM 1 ya SIM 2 boliye, ya cancel boliye.",
                    null
                );
                return true;
            }

            final String targetName = pendingSimContactName;
            final String targetNum = pendingSimPhoneNumber;
            final RidingCallManager.SimSlot picked = chosen;
            clearPendingChoice();

            RidingCallManager.CallPlaceResult callRes = RidingCallManager.placeCallWithSimHint(
                this, targetNum, targetName, "", picked.slotIndex
            );
            final String reply = (!callRes.initiated && callRes.intent != null)
                ? targetName + " ko call karne ke liye notification tap karein Boss."
                : picked.label + " se " + targetName + (
                    "female".equals(voiceGender) ? " ko call laga rahi hoon, Boss!" : " ko call laga raha hoon, Boss!"
                );
            if (!callRes.initiated && callRes.intent != null) {
                postActionFallbackNotification("Call " + targetName, callRes.intent);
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

        // Pending Dual App resolution
        List<DeviceActionExecutor.AppCandidate> choices = pendingAppOptions;
        DeviceActionExecutor.AppCandidate chosenApp = null;
        if (lower.matches(".*\\b(2|two|do|second|2nd|dusra|dusri|doosra|doosri|dual|clone|cloned|parallel|work)\\b.*")) {
            for (DeviceActionExecutor.AppCandidate c : choices) {
                String lbl = c.label.toLowerCase(Locale.ROOT);
                if (c.isClonedProfile || lbl.contains("dual") || lbl.contains("business") || lbl.contains("lite")) {
                    chosenApp = c;
                    break;
                }
            }
            if (chosenApp == null && choices.size() >= 2) chosenApp = choices.get(1);
        } else if (lower.matches(".*\\b(1|one|ek|first|1st|pehla|pehli|main|original|primary|normal)\\b.*")) {
            for (DeviceActionExecutor.AppCandidate c : choices) {
                if (!c.isClonedProfile) {
                    chosenApp = c;
                    break;
                }
            }
            if (chosenApp == null) chosenApp = choices.get(0);
        } else {
            for (DeviceActionExecutor.AppCandidate c : choices) {
                String lbl = c.label.toLowerCase(Locale.ROOT);
                String[] parts = lower.split("\\s+");
                for (String p : parts) {
                    if (p.length() >= 3 && lbl.contains(p)) {
                        chosenApp = c;
                        break;
                    }
                }
                if (chosenApp != null) break;
            }
        }

        if (chosenApp == null) {
            if (lower.matches(".*\\b(call|play|song|music|alarm|reminder|search|weather)\\b.*")) {
                clearPendingChoice();
                return false;
            }
            promptAndListenForChoice(
                "Kaunsa open karu Boss — pehla (Main) ya doosra (Dual)?",
                null
            );
            return true;
        }

        final DeviceActionExecutor.AppCandidate pickedApp = chosenApp;
        clearPendingChoice();
        final String reply = ("female".equals(voiceGender)
            ? pickedApp.label + " open kar rahi hoon, Boss!"
            : pickedApp.label + " open kar raha hoon, Boss!");

        if (mainHandler != null) {
            mainHandler.post(() -> {
                DeviceActionExecutor.ActionResult res = DeviceActionExecutor.launchAppSpecific(
                    this, pickedApp.label, "", pickedApp.packageName, pickedApp.userSerial
                );
                if (!res.opened && res.fallbackIntent != null) {
                    postActionFallbackNotification(pickedApp.label, res.fallbackIntent);
                }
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

    private boolean tryLocalFastPhoneCall(String rawCmd) {
        String lower = rawCmd.toLowerCase(Locale.ROOT).trim();
        if (!lower.matches(".*\\b(call|dial|phone\\s*lagao|phone\\s*karo|redial|callback)\\b.*")
                || lower.matches(".*\\b(alarm|reminder)\\b.*")) {
            return false;
        }
        String simHint = RidingCallManager.extractSimHint(rawCmd);
        boolean wantsRecent = RidingCallManager.isRecentCallQuery(rawCmd);

        RidingCallManager.ContactMatch match;
        if (wantsRecent) {
            match = RidingCallManager.findRecentCallContact(this, rawCmd);
            if (match == null) {
                boolean hasCallLog = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CALL_LOG)
                    == PackageManager.PERMISSION_GRANTED;
                if (!hasCallLog) {
                    if (mainHandler != null) {
                        mainHandler.post(() -> {
                            speakText("Recent call dekhne ke liye Call Log permission allow karein Boss — Riding Mode Permissions tap karein.");
                            waitUntilTtsDoneAndRun(() -> {
                                isExecutingCommand = false;
                                if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1000L);
                            });
                        });
                    }
                    return true;
                }
                pendingCallTargetAsk = true;
                pendingChoiceSetAtMs = System.currentTimeMillis();
                promptAndListenForChoice("Recent call list mein koi number nahi mila Boss — kisko call karu?", null);
                return true;
            }
        } else {
            String targetName = RidingCallManager.stripSimPhraseFromTarget(lower)
                .replaceAll("\\b(call|another|person|second|dusre|ko|se|mein|mai|me|pe|par|kisi|koi|somebody|someone|anybody|anyone|dial|phone|lagao|laga|karo|kro|kardo|krdo|kar|do|de|please|pls|plz|bhai|yaar|boss|ultron|and|merge|the|conference|bhi|on|redial|callback|back|wapas|dubara|doobara)\\b", " ")
                .replaceAll("\\s+", " ")
                .trim();
            if (targetName.length() < 2 || RidingCallManager.isVagueNonNameCallQuery(targetName)) {
                pendingCallTargetAsk = true;
                pendingChoiceSetAtMs = System.currentTimeMillis();
                promptAndListenForChoice("Kisko call lagani hai, Boss?", "किसको call लगानी है Boss?");
                return true;
            }

            RidingCallManager.ContactLookupResult lookup =
                RidingCallManager.findContactLookup(this, targetName);
            match = lookup.exactOrStrongMatch;
            if (match == null) {
                boolean hasContacts = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS)
                    == PackageManager.PERMISSION_GRANTED;
                if (!hasContacts) {
                    if (mainHandler != null) {
                        mainHandler.post(() -> {
                            speakText("Contacts permission chahiye Boss — Riding Mode ke permissions grant kar dein.");
                            waitUntilTtsDoneAndRun(() -> {
                                isExecutingCommand = false;
                                if (shouldListen && !isDestroyed) scheduleNextVadMonitor(1000L);
                            });
                        });
                    }
                    return true;
                }
                if (!lookup.suggestions.isEmpty()) {
                    pendingContactSuggestions = lookup.suggestions;
                    pendingSuggestionSimHint = simHint;
                    pendingSimOptions = null;
                    pendingAppOptions = null;
                    pendingCallTargetAsk = false;
                    pendingChoiceSetAtMs = System.currentTimeMillis();
                    promptAndListenForChoice(buildContactSuggestionPrompt(targetName, lookup.suggestions), null);
                    return true;
                }
                pendingCallTargetAsk = true;
                pendingChoiceSetAtMs = System.currentTimeMillis();
                promptAndListenForChoice(
                    "Contacts mein " + targetName + " nahi mila Boss — kisi aur ka naam boliye?",
                    null
                );
                return true;
            }
        }

        RidingCallManager.CallPlaceResult callRes =
            RidingCallManager.placeCallWithSimHint(this, match.phoneNumber, match.displayName, simHint, 0);

        if (callRes.needsSimChoice && callRes.simOptions != null && !callRes.simOptions.isEmpty()) {
            pendingSimContactName = match.displayName;
            pendingSimPhoneNumber = match.phoneNumber;
            pendingSimOptions = callRes.simOptions;
            pendingAppOptions = null;
            pendingCallTargetAsk = false;
            pendingChoiceSetAtMs = System.currentTimeMillis();
            String simPrompt = (wantsRecent ? "Recent call " + match.displayName + " ki thi — " : "")
                + buildSimChoicePrompt(match.displayName, callRes.simOptions);
            promptAndListenForChoice(simPrompt, null);
            return true;
        }

        final String reply;
        String recentTag = wantsRecent ? "Recent call — " : "";
        if (callRes.callAlreadyActive) {
            reply = "female".equals(voiceGender)
                ? recentTag + match.displayName + " ko doosri call dial kar rahi hoon Boss — Android auto-merge allow nahi karta, dialer par Merge tap kar dein."
                : recentTag + match.displayName + " ko doosri call dial kar raha hoon Boss — Android auto-merge allow nahi karta, dialer par Merge tap kar dein.";
        } else if (!callRes.initiated && callRes.intent != null) {
            postActionFallbackNotification("Call " + match.displayName, callRes.intent);
            reply = match.displayName + " ko call karne ke liye notification tap karein ya Allow BG Launch ON karein, Boss.";
        } else {
            reply = "female".equals(voiceGender)
                ? recentTag + match.displayName + " ko call laga rahi hoon, Boss!"
                : recentTag + match.displayName + " ko call laga raha hoon, Boss!";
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
        if (tryResolvePendingChoice(cmd)) {
            return;
        }
        if (tryLocalFastRidingMode(cmd)) {
            return;
        }
        if (tryLocalFastMediaControl(cmd)) {
            return;
        }
        if (tryLocalFastPhoneCall(cmd)) {
            return;
        }
        if (tryLocalFastAppLaunch(cmd)) {
            return;
        }
        sendCommandToChatApi(cmd, null);
    }

    private void sendCommandToChatApi(String cmdOrHint, String audioWavBase64) {
        isExecutingCommand = true;
        if (networkExecutor == null || networkExecutor.isShutdown()) {
            networkExecutor = Executors.newSingleThreadExecutor();
        }

        networkExecutor.execute(() -> {
            JSONObject replyResult = new JSONObject();
            String replyText = "";
            String speakableText = "";
            String nextInteractionId = "";
            String finalUserCmd = cmdOrHint != null ? cmdOrHint.trim() : "";
            boolean onlyWakeFromServer = false;
            JSONObject nextWebSession = null;
            JSONObject deviceActionObj = null;
            JSONObject reminderActionObj = null;
            boolean offlineNow = isNetworkOffline();
            boolean weakNow = !offlineNow && isNetworkWeak();

            if (!offlineNow) {
                try {
                    URL url = new URL(CHAT_ENDPOINT);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(weakNow ? 6000 : 10000);
                    conn.setReadTimeout(weakNow ? 10000 : 22000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Accept", "application/json");

                JSONObject payload = new JSONObject();
                payload.put("message", finalUserCmd);
                if (audioWavBase64 != null && !audioWavBase64.isEmpty()) {
                    payload.put("audioBase64", audioWavBase64);
                    payload.put("audioMimeType", "audio/wav");
                }
                payload.put("voiceGender", voiceGender);
                payload.put("wakeWord", wakeWord);
                payload.put("pg13Mode", AlarmStore.isPg13Enabled(this));
                payload.put("timeZone", TimeZone.getDefault().getID());
                payload.put("ridingMode", AlarmStore.isRidingModeActive(this));
                payload.put("clientPlatform", "android");

                if (UltronAccessibilityService.isServiceConnected()) {
                    String lowerScreenCheck = finalUserCmd != null ? finalUserCmd.toLowerCase(Locale.ROOT) : "";
                    boolean includeImg = lowerScreenCheck.contains("screen")
                        || lowerScreenCheck.contains("dekh")
                        || lowerScreenCheck.contains("padh")
                        || lowerScreenCheck.contains("read")
                        || lowerScreenCheck.contains("click")
                        || lowerScreenCheck.contains("tap")
                        || lowerScreenCheck.contains("type")
                        || lowerScreenCheck.contains("likh")
                        || lowerScreenCheck.contains("send")
                        || lowerScreenCheck.contains("bhej")
                        || lowerScreenCheck.contains("chat")
                        || lowerScreenCheck.contains("1st")
                        || lowerScreenCheck.contains("first")
                        || lowerScreenCheck.contains("2nd")
                        || lowerScreenCheck.contains("second")
                        || lowerScreenCheck.contains("pehli")
                        || lowerScreenCheck.contains("video")
                        || lowerScreenCheck.contains("kya likha")
                        || lowerScreenCheck.contains("kya khula");
                    JSONObject androidSnap = UltronAccessibilityService.captureScreenSnapshot(includeImg);
                    if (androidSnap != null) {
                        payload.put("androidScreen", androidSnap);
                    }
                }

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
                    onlyWakeFromServer = replyResult.optBoolean("onlyWake", false);
                    String serverTranscript = replyResult.optString("transcript", "").trim();
                    if (!serverTranscript.isEmpty()) {
                        finalUserCmd = serverTranscript;
                    }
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
            }

            if (onlyWakeFromServer) {
                if (mainHandler != null) {
                    mainHandler.post(() -> {
                        if (shouldListen && !isDestroyed) {
                            onWakeDetected("");
                        } else {
                            isExecutingCommand = false;
                        }
                    });
                } else {
                    isExecutingCommand = false;
                }
                return;
            }

            final String loggedCmd = !finalUserCmd.isEmpty() ? finalUserCmd : "Voice command";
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
                AlarmStore.appendBgChatTurn(this, loggedCmd, finalReply);
            }

            // Schedule native alarm immediately if a reminder was created
            if (finalReminderAction != null) {
                try {
                    String rid = finalReminderAction.optString("id", "rem_bg_" + System.currentTimeMillis());
                    String title = finalReminderAction.optString("title", loggedCmd);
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
                logEntry.put("userText", loggedCmd);
                logEntry.put("replyText", finalReply);
                if (finalDeviceAction != null) logEntry.put("deviceAction", finalDeviceAction);
                if (finalReminderAction != null) logEntry.put("reminderAction", finalReminderAction);
                logEntry.put("timestamp", System.currentTimeMillis());
                AlarmStore.appendPendingBgHistory(this, logEntry);
            } catch (Exception ignored) {}

            final String awaitingAfterReply =
                nextWebSession != null ? nextWebSession.optString("awaitingStep", "").trim() : "";
            final boolean expectsFollowUp =
                !awaitingAfterReply.isEmpty() || finalReply.trim().endsWith("?");
            final boolean isSilentAction =
                finalDeviceAction != null && finalDeviceAction.optBoolean("silentExecution", false);

            if (mainHandler != null) {
                mainHandler.post(() -> {
                    boolean overridePromptOnly = false;
                    String overrideSpeech = "";
                    if (finalDeviceAction != null) {
                        boolean hasOverlay =
                            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
                        DeviceActionExecutor.ActionResult res =
                            DeviceActionExecutor.executeDeviceActionJson(this, finalDeviceAction);
                        if (res.needsAccessibilityPermission) {
                            overridePromptOnly = true;
                            overrideSpeech = res.statusMessage;
                        }
                        if (res.needsContactSuggestion && res.contactSuggestions != null && !res.contactSuggestions.isEmpty()) {
                            pendingContactSuggestions = res.contactSuggestions;
                            pendingSuggestionSimHint = res.pendingContactSimHint;
                            pendingSimOptions = null;
                            pendingAppOptions = null;
                            pendingCallTargetAsk = false;
                            pendingChoiceSetAtMs = System.currentTimeMillis();
                            promptAndListenForChoice(
                                buildContactSuggestionPrompt(res.queriedContactName, res.contactSuggestions),
                                null
                            );
                            return;
                        }
                        if (res.needsSimChoice && res.simOptions != null && !res.simOptions.isEmpty()) {
                            pendingSimContactName = res.simContactName;
                            pendingSimPhoneNumber = res.simPhoneNumber;
                            pendingSimOptions = res.simOptions;
                            pendingAppOptions = null;
                            pendingChoiceSetAtMs = System.currentTimeMillis();
                            promptAndListenForChoice(buildSimChoicePrompt(res.simContactName, res.simOptions), null);
                            return;
                        }
                        if (res.needsAppChoice && res.appOptions != null && !res.appOptions.isEmpty()) {
                            pendingAppRequestName = res.requestedAppName;
                            pendingAppOptions = res.appOptions;
                            pendingSimOptions = null;
                            pendingChoiceSetAtMs = System.currentTimeMillis();
                            promptAndListenForChoice(buildAppChoicePrompt(res.requestedAppName, res.appOptions), null);
                            return;
                        }
                        if (!res.needsAccessibilityPermission && (!res.opened || !hasOverlay)) {
                            String label = finalDeviceAction.optString("targetName", "Action");
                            if (res.fallbackIntent != null) {
                                postActionFallbackNotification(label, res.fallbackIntent);
                            }
                        }
                    }

                    if ("call_target".equals(awaitingAfterReply)) {
                        pendingCallTargetAsk = true;
                        pendingChoiceSetAtMs = System.currentTimeMillis();
                    }

                    if (overridePromptOnly && !overrideSpeech.isEmpty()) {
                        allowBargeInDuringTts = true;
                        speakText(overrideSpeech, overrideSpeech);
                        isExecutingCommand = false;
                        if (shouldListen && !isDestroyed) {
                            scheduleNextVadMonitor(450L);
                        }
                        return;
                    }

                    if (expectsFollowUp && shouldListen && !isDestroyed) {
                        allowBargeInDuringTts = false;
                        requestTransientDuckFocus();
                        speakText(finalReply, finalSpeak);
                        waitUntilTtsDoneAndRun(() -> {
                            if (shouldListen && !isDestroyed && mainHandler != null) {
                                mainHandler.postDelayed(() -> startSpeechRecognitionOnce(true, false), 450L);
                            } else {
                                isExecutingCommand = false;
                            }
                        });
                        return;
                    }

                    if (!isSilentAction) {
                        allowBargeInDuringTts = true;
                        speakText(finalReply, finalSpeak);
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

        String wakeHint = "Hey " + wakeWord;
        String engineTag = voskUsesStrictGrammar ? " [Grammar]" : " [N-Best]";
        String statusSub = pausedForUiMic
            ? "Paused while In-App Mic is active"
            : (voskModel != null
                ? ("Offline Wake Ready" + engineTag + (lastVoskHeardDebug != null && !lastVoskHeardDebug.isEmpty()
                    ? " (Heard: \"" + lastVoskHeardDebug + "\")"
                    : " — Say \"" + wakeHint + "\""))
                : (voskLoading
                    ? "Loading offline wake engine..."
                    : (!lastVoskError.isEmpty()
                        ? "Fallback VAD (" + lastVoskError + ") — Say \"" + wakeHint + "\""
                        : "Say \"" + wakeHint + "\" or tap Speak Command")));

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
        if (ttsExecutor != null) {
            ttsExecutor.shutdownNow();
            ttsExecutor = null;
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
