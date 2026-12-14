"use client";

import { loadPg13Enabled, loadVoiceGender, loadWakeWord } from "./memory";
import { speakOfflineNative, stopOfflineSpeechNative } from "./native-bridge";
import { getNetworkQuality } from "./offline-commands";
import type { VoiceGender } from "./types";

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      length: number;
      [altIndex: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start: (audioTrack?: MediaStreamTrack) => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
}

export function getSpeechRecognitionCtor():
  | (new () => SpeechRecognitionInstance)
  | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const WAKE_REGEX =
  /(?:\b(?:hey|he|hi|hello|ok|okay|yo|suno|oye|a|ae)?\s*(?:ultron|ultran|ultro|ultrom|ultram|altron|altran|altram|eltron|oltron|oltran|alltron|all\s*tron|old\s*tron|hello\s*tron|alt\s*ron|alt\s*run|utron|otron|atron|altrone|ultorn)\b|\b(?:hey|he|hi|hello|ok|okay|yo|suno|oye|a|ae)\s+(?:ultra|ulta|ultra\s*on|ultra\s*one|elton|alton|electron|patron|all\s*done|al\s*turn|i'll\s*turn|tron)\b|(?:हे|ओके|सुनो|अरे|ए|है)?\s*(?:अल्ट्रॉन|अल्ट्रोन|अल्ट्रान|अल्टरन|अल्टरॉन|ओल्ट्रॉन|ओल्ट्रान|ऑल्ट्रॉन|एल्ट्रॉन|इलेक्ट्रॉन|इलैक्ट्रॉन|अल्ट्रा))[:,.!?\s]*(.*)$/i;

const LEADING_WAKE_REGEX = new RegExp(`^${WAKE_REGEX.source}`, "i");
const WAKE_PREFIX_WORDS = new Set([
  "hey",
  "he",
  "hi",
  "hello",
  "ok",
  "okay",
  "yo",
  "suno",
  "oye",
  "a",
  "ae",
  "हे",
  "ओके",
  "सुनो",
  "अरे",
]);

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

function isPhoneticUltronWord(word: string, hasPrefix: boolean): boolean {
  const clean = word.toLowerCase().replace(/[^a-z\u0900-\u097f]/g, "");
  if (!clean) return false;
  if (/(अल्ट्र|ओल्ट्र|अल्टर|ऑल्ट्र|एल्ट्र)/.test(clean)) return true;
  if (clean.length < 4 || clean.length > 9) return false;

  const dist = Math.min(
    editDistance(clean, "ultron"),
    editDistance(clean, "altron"),
    editDistance(clean, "oltron"),
    editDistance(clean, "eltron")
  );
  if (dist <= 1 && clean.length >= 5) return true;
  if (hasPrefix && dist <= 2 && /^[aeiou]/.test(clean)) return true;
  return false;
}

function consonantSkeleton(word: string): string {
  return word.toLowerCase().replace(/[^a-z]/g, "").replace(/[aeiouyhw]/g, "");
}

function isCustomSingleTokenMatch(
  clean: string,
  target: string,
  hasPrefix: boolean
): boolean {
  if (!clean || !target) return false;
  if (clean === target) return true;
  if (target.length <= 3) {
    return hasPrefix && editDistance(clean, target) <= 1;
  }
  const dist = editDistance(clean, target);
  if (dist <= (hasPrefix && clean.length >= 5 ? 2 : 1)) return true;
  if (Math.abs(clean.length - target.length) <= 2) {
    const skA = consonantSkeleton(clean);
    const skB = consonantSkeleton(target);
    if (skA.length >= 3 && skA === skB) return true;
  }
  return false;
}

export function parseWakePhrase(
  transcript: string,
  customWakeWord = "Ultron"
): {
  detected: boolean;
  command: string;
} {
  const trimmed = transcript.trim();
  if (!trimmed) {
    return { detected: false, command: "" };
  }

  const normalizedWake = customWakeWord
    .trim()
    .toLowerCase()
    .replace(/\b(?:hey|hi|hello|ok|okay|suno|oye)\s+/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalizedWake || normalizedWake === "ultron") {
    const match = trimmed.match(WAKE_REGEX);
    let command = "";
    let matched = false;

    if (match) {
      matched = true;
      command = (match[1] || "").trim();
    } else {
      const tokens = trimmed.split(/\s+/);
      for (let i = 0; i < tokens.length; i++) {
        const prevClean =
          i > 0
            ? tokens[i - 1].toLowerCase().replace(/[^a-z\u0900-\u097f]/g, "")
            : "";
        const hasPrefix = WAKE_PREFIX_WORDS.has(prevClean);
        if (isPhoneticUltronWord(tokens[i], hasPrefix)) {
          matched = true;
          command = tokens.slice(i + 1).join(" ").trim();
          break;
        }
      }
    }

    if (!matched) {
      return { detected: false, command: "" };
    }

    while (command && LEADING_WAKE_REGEX.test(command)) {
      const inner = command.match(LEADING_WAKE_REGEX);
      if (!inner || inner[1] === command) break;
      command = (inner[1] || "").trim();
    }
    return {
      detected: true,
      command,
    };
  }

  const wakeTokens = normalizedWake
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9\u0900-\u097f]/g, ""))
    .filter(Boolean);
  if (wakeTokens.length === 0) {
    return parseWakePhrase(trimmed, "Ultron");
  }

  const rawTokens = trimmed.split(/\s+/);
  const mergedTarget = wakeTokens.join("");

  for (let i = 0; i < rawTokens.length; i++) {
    const clean = rawTokens[i]
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f]/g, "");
    if (!clean) continue;
    const prevClean =
      i > 0
        ? rawTokens[i - 1]
            .toLowerCase()
            .replace(/[^a-z0-9\u0900-\u097f]/g, "")
        : "";
    const hasPrefix = WAKE_PREFIX_WORDS.has(prevClean);

    if (wakeTokens.length === 1) {
      const w = wakeTokens[0];
      if (isCustomSingleTokenMatch(clean, w, hasPrefix)) {
        const cmd = rawTokens
          .slice(i + 1)
          .join(" ")
          .replace(/^[,:.!?\s]+/, "")
          .trim();
        return { detected: true, command: cmd };
      }
      if (i + 1 < rawTokens.length && w.length >= 4) {
        const nextClean = rawTokens[i + 1]
          .toLowerCase()
          .replace(/[^a-z0-9\u0900-\u097f]/g, "");
        if (clean + nextClean === w) {
          const cmd = rawTokens
            .slice(i + 2)
            .join(" ")
            .replace(/^[,:.!?\s]+/, "")
            .trim();
          return { detected: true, command: cmd };
        }
      }
    } else {
      if (i + wakeTokens.length <= rawTokens.length) {
        let allMatch = true;
        for (let wIdx = 0; wIdx < wakeTokens.length; wIdx++) {
          const tok = rawTokens[i + wIdx]
            .toLowerCase()
            .replace(/[^a-z0-9\u0900-\u097f]/g, "");
          if (!isCustomSingleTokenMatch(tok, wakeTokens[wIdx], wIdx === 0 && hasPrefix)) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          const cmd = rawTokens
            .slice(i + wakeTokens.length)
            .join(" ")
            .replace(/^[,:.!?\s]+/, "")
            .trim();
          return { detected: true, command: cmd };
        }
      }
      if (clean === mergedTarget) {
        const cmd = rawTokens
          .slice(i + 1)
          .join(" ")
          .replace(/^[,:.!?\s]+/, "")
          .trim();
        return { detected: true, command: cmd };
      }
    }
  }

  return { detected: false, command: "" };
}

const SILENT_INTERRUPT_REGEX =
  /^(?:please\s+|bhai\s+|yaar\s+|ultron\s+|oye\s+)*(?:stop(?:\s+it|\s+speaking|\s+talking|\s+now)?|shut\s*up|shutup|quiet|silence|bas(?:\s+karo|\s+kar|\s+bhai)?|band\s+karo|chup(?:\s+raho|\s+ho\s+jao)?|बस(?:\s+करो)?|बंद\s+करो|चुप(?:\s+रहो)?|स्टॉप)[!.,?\s]*$/i;

const BARGE_IN_RESUME_REGEX =
  /^(?:please\s+|bhai\s+|yaar\s+|oye\s+)*(?:ruko|ruk(?:\s+ja|\s+jao)?|rukiye|wait|hold\s+on|excuse\s+me|one\s+second|ek\s+minute|suno|sun(?:\s+bhai)?|रुको|रुक\s+जाओ|रुकिए|सुनो|वेट)[,:!.\s]*(.*)$/i;

/**
 * Checks whether heard speech during TTS playback is a deliberate user interruption
 * ("Hey <WakeWord> ...", "ruko ...", "stop", "bas", "chup") while ignoring ULTRON's own speaker echo.
 */
export function parseInterruptPhrase(
  transcript: string,
  currentSpokenText = "",
  customWakeWord = "Ultron"
): { interrupted: boolean; silentOnly: boolean; command: string } {
  const trimmed = transcript.trim();
  if (!trimmed) {
    return { interrupted: false, silentOnly: false, command: "" };
  }

  const wake = parseWakePhrase(trimmed, customWakeWord);
  if (wake.detected) {
    const post = wake.command.trim();
    if (post && SILENT_INTERRUPT_REGEX.test(post)) {
      return { interrupted: true, silentOnly: true, command: "" };
    }
    return { interrupted: true, silentOnly: false, command: post };
  }

  const spokenLower = currentSpokenText.toLowerCase();
  const heardLower = trimmed.toLowerCase().replace(/[.!?,]+$/g, "").trim();

  if (SILENT_INTERRUPT_REGEX.test(trimmed)) {
    const looksLikeEcho =
      heardLower.length <= 5 &&
      Boolean(spokenLower) &&
      spokenLower.includes(heardLower);
    if (!looksLikeEcho) {
      return { interrupted: true, silentOnly: true, command: "" };
    }
  }

  const resumeMatch = trimmed.match(BARGE_IN_RESUME_REGEX);
  if (resumeMatch) {
    const tail = (resumeMatch[1] || "").trim();
    const looksLikeEcho =
      tail.length === 0 &&
      heardLower.length <= 6 &&
      Boolean(spokenLower) &&
      spokenLower.includes(heardLower);
    if (!looksLikeEcho) {
      return { interrupted: true, silentOnly: false, command: tail };
    }
  }

  return { interrupted: false, silentOnly: false, command: "" };
}

let boostDisabled = false;
let sharedBoostPipeline: {
  stream: MediaStream;
  ctx: AudioContext;
  track: MediaStreamTrack;
} | null = null;

export function markMicBoostUnsupported(): void {
  boostDisabled = true;
  releaseSharedMicBoost();
}

export function releaseSharedMicBoost(): void {
  if (!sharedBoostPipeline) return;
  try {
    sharedBoostPipeline.stream.getTracks().forEach((t) => t.stop());
  } catch {
    // Ignore stop error
  }
  sharedBoostPipeline.ctx.close().catch(() => {});
  sharedBoostPipeline = null;
}

async function resumeWithTimeout(ctx: AudioContext, ms: number): Promise<boolean> {
  if (ctx.state === "running") return true;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
    ]);
  } catch {
    return false;
  }
  return (ctx.state as string) === "running";
}

async function getOrCreateBoostedTrack(): Promise<MediaStreamTrack | null> {
  if (boostDisabled || typeof window === "undefined") return null;

  if (sharedBoostPipeline) {
    const { track, ctx } = sharedBoostPipeline;
    if (track.readyState === "live" && (await resumeWithTimeout(ctx, 100))) {
      return track;
    }
    releaseSharedMicBoost();
  }

  if (!navigator.mediaDevices?.getUserMedia) return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  // Important: if browser blocks AudioContext before user gesture, do NOT hang or capture mic yet!
  const running = await resumeWithTimeout(ctx, 120);
  if (!running) {
    ctx.close().catch(() => {});
    return null;
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });

    const source = ctx.createMediaStreamSource(stream);
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 85;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -38;
    compressor.knee.value = 24;
    compressor.ratio.value = 10;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;

    const gain = ctx.createGain();
    gain.gain.value = 2.6;

    const dest = ctx.createMediaStreamDestination();
    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(gain);
    gain.connect(dest);

    const track = dest.stream.getAudioTracks()[0];
    if (!track || track.readyState !== "live") {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
      return null;
    }

    sharedBoostPipeline = { stream, ctx, track };
    return track;
  } catch {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
    return null;
  }
}

export function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * Attaches a persistent far-field boosted microphone track (highpass + autoGain +
 * compression + 2.6x gain) ONLY on supporting desktop browsers where track-based
 * SpeechRecognition works reliably; mobile browsers always use native rec.start()
 * so OS SpeechRecognizer never conflicts with getUserMedia / WebAudio routing.
 */
export async function startRecognitionWithBoost(
  rec: SpeechRecognitionInstance,
  isCancelled?: () => boolean
): Promise<{ cleanup: () => void; boosted: boolean }> {
  const supportsTrackStart = !isMobileBrowser() && "processLocally" in rec;
  if (!boostDisabled && supportsTrackStart) {
    const boostedTrack = await getOrCreateBoostedTrack();
    if (isCancelled?.()) {
      return { cleanup: () => {}, boosted: false };
    }
    if (boostedTrack && boostedTrack.readyState === "live") {
      try {
        rec.start(boostedTrack);
        return { cleanup: () => {}, boosted: true };
      } catch {
        markMicBoostUnsupported();
      }
    }
  }

  if (!isCancelled?.()) {
    rec.start();
  }
  return { cleanup: () => {}, boosted: false };
}

let keepAliveState: {
  ctx: AudioContext;
  osc: OscillatorNode;
  audio: HTMLAudioElement;
} | null = null;

/**
 * Keeps Desktop PWA audio session active during background tabs.
 * Skipped on mobile phones where active audio playback steals Android audio
 * focus and prevents native SpeechRecognition from capturing the microphone.
 */
export async function startBackgroundKeepAlive(
  onResumeRequest?: () => void
): Promise<boolean> {
  if (typeof window === "undefined" || isMobileBrowser()) return false;
  if (keepAliveState) {
    const running = await resumeWithTimeout(keepAliveState.ctx, 120);
    if (running) return true;
    stopBackgroundKeepAlive();
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return false;

  const ctx = new AudioCtx();
  const running = await resumeWithTimeout(ctx, 120);
  if (!running) {
    ctx.close().catch(() => {});
    return false;
  }

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 30;
    gain.gain.value = 0.0001;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain);
    gain.connect(dest);
    osc.start();

    const audio = new Audio();
    audio.srcObject = dest.stream;
    audio.volume = 0.01;
    await audio.play().catch(() => {});

    keepAliveState = { ctx, osc, audio };

    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "ULTRON Voice Core",
        artist: `Standing by — Say 'Hey ${loadWakeWord()}'`,
        album: "ULTRON MK-IV",
      });
      navigator.mediaSession.playbackState = "playing";
      navigator.mediaSession.setActionHandler("play", () => {
        audio.play().catch(() => {});
        onResumeRequest?.();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        stopBackgroundKeepAlive();
      });
    }

    return true;
  } catch {
    ctx.close().catch(() => {});
    return false;
  }
}

export function stopBackgroundKeepAlive(): void {
  if (!keepAliveState) return;
  try {
    keepAliveState.osc.stop();
  } catch {
    // Ignore stop race
  }
  try {
    keepAliveState.audio.pause();
    keepAliveState.audio.srcObject = null;
  } catch {
    // Ignore cleanup error
  }
  keepAliveState.ctx.close().catch(() => {});
  keepAliveState = null;

  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = "none";
    } catch {
      // Ignore
    }
  }
}

export async function isMicPermissionDenied(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return false;
  }
  try {
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    return status.state === "denied";
  } catch {
    return false;
  }
}

export function playHudChime(type: "wake" | "send" | "ready"): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (type === "wake") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (type === "send") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.11);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(740, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.13);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context block
  }
}

let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;
let activeObjectUrl: string | null = null;
let activeRaf: number | null = null;
let activePcmCtx: AudioContext | null = null;
let activePlaybackCancel: (() => void) | null = null;

export function stopSpeaking(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeRaf !== null) {
    cancelAnimationFrame(activeRaf);
    activeRaf = null;
  }
  if (activeAudio) {
    activeAudio.onplay = null;
    activeAudio.onended = null;
    activeAudio.onerror = null;
    try {
      activeAudio.pause();
      activeAudio.src = "";
    } catch {
      // Ignore audio teardown race
    }
    activeAudio = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  if (activePcmCtx) {
    activePcmCtx.close().catch(() => {});
    activePcmCtx = null;
  }
  stopOfflineSpeechNative();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancel error
    }
  }
  if (activePlaybackCancel) {
    const finish = activePlaybackCancel;
    activePlaybackCancel = null;
    finish();
  }
}

async function playPcmStream(
  body: ReadableStream<Uint8Array>,
  sampleRate: number,
  options: SpeakOptions,
  signal: AbortSignal
): Promise<void> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Web Audio API unavailable");
  }

  const ctx = new AudioCtx({ sampleRate });
  activePcmCtx = ctx;
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 64;
  analyser.connect(ctx.destination);
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  let started = false;
  let nextPlayTime = ctx.currentTime + 0.04;
  let lastEndTime = nextPlayTime;
  let pendingByte: number | null = null;

  const startMeter = () => {
    const tick = () => {
      if (!activePcmCtx || activePcmCtx !== ctx) return;
      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < freqData.length; i++) sum += freqData[i];
      const level = Math.min(1, sum / (freqData.length * 130));
      options.onLevel?.(level);
      activeRaf = requestAnimationFrame(tick);
    };
    activeRaf = requestAnimationFrame(tick);
  };

  const reader = body.getReader();
  try {
    while (true) {
      if (signal.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;

      let bytes: Uint8Array;
      if (pendingByte !== null) {
        bytes = new Uint8Array(value.length + 1);
        bytes[0] = pendingByte;
        bytes.set(value, 1);
        pendingByte = null;
      } else {
        bytes = value;
      }

      if (bytes.length % 2 === 1) {
        pendingByte = bytes[bytes.length - 1];
        bytes = bytes.subarray(0, bytes.length - 1);
      }
      if (bytes.length < 2) continue;

      const sampleCount = bytes.length / 2;
      const audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
      const channel = audioBuffer.getChannelData(0);
      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength
      );
      for (let i = 0; i < sampleCount; i++) {
        channel[i] = view.getInt16(i * 2, true) / 32768;
      }

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(analyser);

      const startAt = Math.max(ctx.currentTime + 0.02, nextPlayTime);
      source.start(startAt);
      nextPlayTime = startAt + audioBuffer.duration;
      lastEndTime = nextPlayTime;

      if (!started) {
        started = true;
        options.onStart?.();
        startMeter();
      }
    }

    if (!signal.aborted && started) {
      const remainingMs = Math.max(0, (lastEndTime - ctx.currentTime) * 1000);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, remainingMs + 60);
      });
    }
  } finally {
    if (activeRaf !== null) {
      cancelAnimationFrame(activeRaf);
      activeRaf = null;
    }
    if (activePcmCtx === ctx) {
      ctx.close().catch(() => {});
      activePcmCtx = null;
    }
    options.onLevel?.(0);
  }
}

export interface SpeakOptions {
  ttsText?: string;
  voiceGender?: VoiceGender;
  onStart?: () => void;
  onLevel?: (level: number) => void;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

async function speakWithOfflineFallback(
  text: string,
  options: SpeakOptions,
  signal: AbortSignal
): Promise<boolean> {
  if (signal.aborted) return false;
  const clean = text.replace(/[*#_`~]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return false;
  const voiceGender = options.voiceGender || loadVoiceGender();

  options.onStart?.();
  options.onLevel?.(0.32);

  // 1. Prefer Android native TextToSpeech engine inside Capacitor APK
  const nativeSpoken = await speakOfflineNative(clean, voiceGender);
  if (signal.aborted) {
    options.onLevel?.(0);
    return false;
  }
  if (nativeSpoken) {
    options.onLevel?.(0);
    options.onEnd?.();
    return true;
  }

  // 2. Fallback to browser Web Speech API (desktop/mobile browser offline/weak net)
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    const spoken = await new Promise<boolean>((resolve) => {
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.lang = "en-IN";
        utter.rate = 1.02;
        utter.pitch = voiceGender === "female" ? 1.08 : 0.88;
        let done = false;
        const finish = (ok: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          resolve(ok);
        };
        const guard = setTimeout(() => finish(true), 14000);
        utter.onend = () => finish(true);
        utter.onerror = () => finish(false);
        synth.speak(utter);
      } catch {
        resolve(false);
      }
    });
    if (signal.aborted) {
      options.onLevel?.(0);
      return false;
    }
    if (spoken) {
      options.onLevel?.(0);
      options.onEnd?.();
      return true;
    }
  }

  options.onLevel?.(0);
  return false;
}

/**
 * Streams neural TTS audio from /api/tts using MediaSource (for MP3 streams)
 * or Web Audio PCM playback (for Gemini fallback) with Blob fallback on iOS Safari.
 * Automatically falls back to offline device TTS ONLY when offline or /api/tts stalls/fails.
 */
export async function speakWithElevenLabs(
  text: string,
  options: SpeakOptions = {}
): Promise<void> {
  stopSpeaking();
  const cleanText = text.trim();
  if (!cleanText) {
    options.onEnd?.();
    return;
  }

  const controller = new AbortController();
  activeAbort = controller;
  const net = getNetworkQuality();
  let timedOut = false;
  let ttsTimer: ReturnType<typeof setTimeout> | null = null;

  try {
    if (net.offline) {
      const ok = await speakWithOfflineFallback(cleanText, options, controller.signal);
      if (!ok && !controller.signal.aborted) {
        options.onError?.("Offline voice synthesis unavailable on this device.");
        options.onEnd?.();
      }
      return;
    }

    const voiceGender = options.voiceGender || loadVoiceGender();
    const firstByteTimeoutMs = net.weak ? 3200 : 7500;
    ttsTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, firstByteTimeoutMs);

    const resp = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: cleanText,
        voiceGender,
        pg13Mode: loadPg13Enabled(),
        ...(options.ttsText ? { ttsText: options.ttsText } : {}),
      }),
      signal: controller.signal,
    });
    if (ttsTimer) {
      clearTimeout(ttsTimer);
      ttsTimer = null;
    }

    if (!resp.ok || !resp.body) {
      const errData = (await resp.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(errData.error || `TTS HTTP ${resp.status}`);
    }

    const contentType = (resp.headers.get("content-type") || "").toLowerCase();

    if (contentType.includes("audio/l16")) {
      const rateMatch = contentType.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      await playPcmStream(resp.body, sampleRate, options, controller.signal);
      if (!controller.signal.aborted) {
        options.onEnd?.();
      }
      return;
    }

    const audio = new Audio();
    activeAudio = audio;
    audio.preload = "auto";

    let analyserCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    const startLevelMeter = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          analyserCtx = new AudioCtx();
          const source = analyserCtx.createMediaElementSource(audio);
          analyser = analyserCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyser.connect(analyserCtx.destination);
          freqData = new Uint8Array(analyser.frequencyBinCount);
        }
      } catch {
        analyser = null;
      }

      const tick = () => {
        if (!activeAudio || activeAudio !== audio) return;
        let level = 0;
        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i];
          level = Math.min(1, sum / (freqData.length * 140));
        }
        if (level < 0.04 && !audio.paused) {
          level = 0.25 + 0.35 * Math.abs(Math.sin(performance.now() * 0.014));
        }
        options.onLevel?.(level);
        activeRaf = requestAnimationFrame(tick);
      };
      activeRaf = requestAnimationFrame(tick);
    };

    const cleanup = () => {
      if (activeRaf !== null) {
        cancelAnimationFrame(activeRaf);
        activeRaf = null;
      }
      if (analyserCtx) {
        analyserCtx.close().catch(() => {});
        analyserCtx = null;
      }
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
      }
      options.onLevel?.(0);
    };

    const canUseMse =
      contentType.includes("audio/mpeg") &&
      typeof window !== "undefined" &&
      "MediaSource" in window &&
      MediaSource.isTypeSupported("audio/mpeg");

    if (canUseMse) {
      await new Promise<void>((resolve, reject) => {
        const ms = new MediaSource();
        const url = URL.createObjectURL(ms);
        activeObjectUrl = url;
        audio.src = url;
        let settled = false;
        const finishClean = (shouldTriggerEnd: boolean) => {
          if (settled) return;
          settled = true;
          activePlaybackCancel = null;
          cleanup();
          if (shouldTriggerEnd && !controller.signal.aborted) {
            options.onEnd?.();
          }
          resolve();
        };
        activePlaybackCancel = () => finishClean(false);

        let started = false;
        audio.onplay = () => {
          if (controller.signal.aborted) return;
          if (!started) {
            started = true;
            options.onStart?.();
            startLevelMeter();
          }
        };
        audio.onended = () => {
          finishClean(true);
        };
        audio.onerror = () => {
          if (controller.signal.aborted) {
            finishClean(false);
            return;
          }
          if (settled) return;
          settled = true;
          activePlaybackCancel = null;
          cleanup();
          reject(new Error("Audio playback error"));
        };

        ms.addEventListener("sourceopen", async () => {
          try {
            const sb = ms.addSourceBuffer("audio/mpeg");
            const reader = resp.body!.getReader();
            const queue: Uint8Array[] = [];
            let streamEnded = false;

            const appendNext = () => {
              if (controller.signal.aborted || settled || sb.updating) return;
              if (queue.length > 0) {
                const chunk = queue.shift()!;
                sb.appendBuffer(new Uint8Array(chunk).buffer);
              } else if (streamEnded && ms.readyState === "open") {
                try {
                  ms.endOfStream();
                } catch {
                  // Ignore if already ended
                }
              }
            };

            sb.addEventListener("updateend", appendNext);

            let playTriggered = false;
            while (true) {
              if (controller.signal.aborted || settled) {
                await reader.cancel().catch(() => {});
                break;
              }
              const { done, value } = await reader.read();
              if (done) {
                streamEnded = true;
                appendNext();
                break;
              }
              if (value && value.length > 0) {
                queue.push(value);
                appendNext();
                if (!playTriggered && !controller.signal.aborted) {
                  playTriggered = true;
                  audio.play().catch(() => {});
                }
              }
            }
          } catch (streamErr) {
            if (controller.signal.aborted) {
              finishClean(false);
              return;
            }
            if (!settled) {
              settled = true;
              activePlaybackCancel = null;
              cleanup();
              reject(streamErr);
            }
          }
        });
      });
    } else {
      const blob = await resp.blob();
      if (controller.signal.aborted) {
        options.onLevel?.(0);
        return;
      }
      const url = URL.createObjectURL(blob);
      activeObjectUrl = url;
      audio.src = url;

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finishClean = (shouldTriggerEnd: boolean) => {
          if (settled) return;
          settled = true;
          activePlaybackCancel = null;
          cleanup();
          if (shouldTriggerEnd && !controller.signal.aborted) {
            options.onEnd?.();
          }
          resolve();
        };
        activePlaybackCancel = () => finishClean(false);

        audio.onplay = () => {
          if (controller.signal.aborted) return;
          options.onStart?.();
          startLevelMeter();
        };
        audio.onended = () => {
          finishClean(true);
        };
        audio.onerror = () => {
          if (controller.signal.aborted) {
            finishClean(false);
            return;
          }
          if (settled) return;
          settled = true;
          activePlaybackCancel = null;
          cleanup();
          reject(new Error("Audio playback failed"));
        };
        audio.play().catch((playErr) => {
          if (controller.signal.aborted) {
            finishClean(false);
            return;
          }
          if (!settled) {
            settled = true;
            activePlaybackCancel = null;
            cleanup();
            reject(playErr);
          }
        });
      });
    }
  } catch (err) {
    if (ttsTimer) {
      clearTimeout(ttsTimer);
      ttsTimer = null;
    }
    activePlaybackCancel = null;
    if (controller.signal.aborted && !timedOut) {
      options.onLevel?.(0);
      return;
    }

    // Weak network / timeout / upstream TTS failure -> try offline device TTS fallback
    const fallbackCtrl = new AbortController();
    activeAbort = fallbackCtrl;
    const offlineOk = await speakWithOfflineFallback(
      cleanText,
      options,
      fallbackCtrl.signal
    );
    if (offlineOk || fallbackCtrl.signal.aborted) {
      return;
    }

    const msg = err instanceof Error ? err.message : "Voice synthesis error";
    options.onLevel?.(0);
    options.onError?.(msg);
    options.onEnd?.();
  }
}
