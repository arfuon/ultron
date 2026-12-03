"use client";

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
  start: () => void;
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
  /(?:\b(?:hey|he|ok|hi|hello|yo|a)?\s*(?:ultron|ultran|altron|altran|eltron|electron|alltron|all\s*tron|old\s*tron|ultra\s*on|ultra)\b|(?:हे|ओके)?\s*(?:अल्ट्रॉन|अल्ट्रोन|इलेक्ट्रॉन))[:,]?\s*(.*)$/i;

export function parseWakePhrase(transcript: string): {
  detected: boolean;
  command: string;
} {
  const match = transcript.trim().match(WAKE_REGEX);
  if (!match) {
    return { detected: false, command: "" };
  }
  return {
    detected: true,
    command: (match[1] || "").trim(),
  };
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
    activeAudio.pause();
    activeAudio.src = "";
    activeAudio = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

export interface SpeakOptions {
  onStart?: () => void;
  onLevel?: (level: number) => void;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

/**
 * Streams ElevenLabs TTS from /api/tts with MediaSource for ultra-fast start
 * on Chrome/Edge/Android and seamless Blob fallback on Safari/iOS.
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

  try {
    const resp = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: cleanText }),
      signal: controller.signal,
    });

    if (!resp.ok || !resp.body) {
      const errData = (await resp.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(errData.error || `TTS HTTP ${resp.status}`);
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
          // Subtle synthetic modulation fallback if MediaElementSource yields silence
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
      typeof window !== "undefined" &&
      "MediaSource" in window &&
      MediaSource.isTypeSupported("audio/mpeg");

    if (canUseMse) {
      await new Promise<void>((resolve, reject) => {
        const ms = new MediaSource();
        const url = URL.createObjectURL(ms);
        activeObjectUrl = url;
        audio.src = url;

        let started = false;
        audio.onplay = () => {
          if (!started) {
            started = true;
            options.onStart?.();
            startLevelMeter();
          }
        };
        audio.onended = () => {
          cleanup();
          options.onEnd?.();
          resolve();
        };
        audio.onerror = () => {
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
              if (sb.updating) return;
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
              const { done, value } = await reader.read();
              if (done) {
                streamEnded = true;
                appendNext();
                break;
              }
              if (value && value.length > 0) {
                queue.push(value);
                appendNext();
                if (!playTriggered) {
                  playTriggered = true;
                  audio.play().catch(() => {});
                }
              }
            }
          } catch (streamErr) {
            reject(streamErr);
          }
        });
      });
    } else {
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      activeObjectUrl = url;
      audio.src = url;

      await new Promise<void>((resolve, reject) => {
        audio.onplay = () => {
          options.onStart?.();
          startLevelMeter();
        };
        audio.onended = () => {
          cleanup();
          options.onEnd?.();
          resolve();
        };
        audio.onerror = () => {
          cleanup();
          reject(new Error("Audio playback failed"));
        };
        audio.play().catch(reject);
      });
    }
  } catch (err) {
    if (controller.signal.aborted) {
      options.onLevel?.(0);
      options.onEnd?.();
      return;
    }
    const msg = err instanceof Error ? err.message : "Voice synthesis error";
    options.onLevel?.(0);
    options.onError?.(msg);
    options.onEnd?.();
  }
}
