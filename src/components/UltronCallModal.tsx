"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Clock,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Send,
  Volume2,
} from "lucide-react";
import {
  loadMemories,
  loadVoiceGender,
  mergeExtractedMemories,
  saveMemories,
  selectRelevantMemories,
  upsertReminder,
} from "@/lib/memory";
import type {
  MemoryCategory,
  ReminderItem,
} from "@/lib/types";
import {
  getSpeechRecognitionCtor,
  isMobileBrowser,
  playHudChime,
  speakWithElevenLabs,
  stopSpeaking,
  type SpeechRecognitionInstance,
} from "@/lib/voice";

export interface ActiveUltronCall {
  item: ReminderItem;
  spokenText: string;
  spokenTtsText: string;
  timeStr: string;
  autoSpeak: boolean;
}

interface CallTurn {
  role: "assistant" | "user";
  text: string;
}

interface UltronCallModalProps {
  call: ActiveUltronCall | null;
  onClose: () => void;
  onSnooze: (item: ReminderItem) => void;
}

type LiveCallPhase = "ringing" | "speaking" | "listening" | "thinking" | "idle";

const HANGUP_RE =
  /^(?:ok\s+)?(?:bye|goodbye|bye bye|end call|cut call|cut the call|hang up|rakho|call rakho|rakh do|band karo|bas|that's all|nothing else)\b/i;

function playFuturisticRingBurst(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 660, start: 0, dur: 0.16 },
      { freq: 880, start: 0.18, dur: 0.22 },
      { freq: 660, start: 0.52, dur: 0.16 },
      { freq: 988, start: 0.7, dur: 0.28 },
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.09, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1250);
  } catch {
    // Ignore autoplay restriction before gesture
  }
}

export function UltronCallModal({
  call,
  onClose,
  onSnooze,
}: UltronCallModalProps) {
  const [phase, setPhase] = useState<LiveCallPhase>("ringing");
  const [callSeconds, setCallSeconds] = useState(0);
  const [turns, setTurns] = useState<CallTurn[]>([]);
  const [liveSpeech, setLiveSpeech] = useState("");
  const [typedInput, setTypedInput] = useState("");
  const [twoWayAutoListen, setTwoWayAutoListen] = useState(true);
  const [callError, setCallError] = useState<string | null>(null);

  const callOpenRef = useRef(false);
  const activeCallRef = useRef<ActiveUltronCall | null>(null);
  const turnsRef = useRef<CallTurn[]>([]);
  const interactionIdRef = useRef<string | null>(null);
  const twoWayRef = useRef(true);
  const callRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callClockRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoAnswerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startListeningRef = useRef<() => void>(() => {});
  const endCallRef = useRef<() => void>(() => {});

  useEffect(() => {
    twoWayRef.current = twoWayAutoListen;
  }, [twoWayAutoListen]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  const stopCallMic = useCallback(() => {
    if (listenDelayRef.current) {
      clearTimeout(listenDelayRef.current);
      listenDelayRef.current = null;
    }
    if (callRecRef.current) {
      callRecRef.current.onend = null;
      callRecRef.current.abort();
      callRecRef.current = null;
    }
    setLiveSpeech("");
  }, []);

  const stopRingingSignals = useCallback(() => {
    if (ringTimerRef.current) {
      clearInterval(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (autoAnswerRef.current) {
      clearTimeout(autoAnswerRef.current);
      autoAnswerRef.current = null;
    }
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore vibrate cleanup error
      }
    }
  }, []);

  const handleEndCall = useCallback(() => {
    callOpenRef.current = false;
    stopRingingSignals();
    stopCallMic();
    stopSpeaking();
    if (callClockRef.current) {
      clearInterval(callClockRef.current);
      callClockRef.current = null;
    }
    onClose();
  }, [onClose, stopCallMic, stopRingingSignals]);

  useEffect(() => {
    endCallRef.current = handleEndCall;
  }, [handleEndCall]);

  const speakTurnAndListen = useCallback(
    async (text: string, ttsText?: string) => {
      if (!callOpenRef.current) return;
      stopCallMic();
      setPhase("speaking");
      await speakWithElevenLabs(text, {
        ttsText,
        onStart: () => {
          if (callOpenRef.current) setPhase("speaking");
        },
        onError: (err) => {
          if (callOpenRef.current) setCallError(err);
        },
        onEnd: () => {
          if (!callOpenRef.current) return;
          if (twoWayRef.current) {
            const delay = isMobileBrowser() ? 220 : 120;
            listenDelayRef.current = setTimeout(() => {
              if (callOpenRef.current) startListeningRef.current();
            }, delay);
          } else {
            setPhase("idle");
          }
        },
      }).catch(() => {});
    },
    [stopCallMic]
  );

  const sendCallReply = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      const active = activeCallRef.current;
      if (!clean || !active || !callOpenRef.current) return;

      stopCallMic();
      stopSpeaking();
      setCallError(null);

      const userTurn: CallTurn = { role: "user", text: clean };
      const updatedTurns = [...turnsRef.current, userTurn];
      setTurns(updatedTurns);

      if (HANGUP_RE.test(clean)) {
        const gender = loadVoiceGender();
        const byeText =
          gender === "female"
            ? "Theek hai Boss, call end kar rahi hoon. Koi kaam ho toh bulana."
            : "Theek hai Boss, call end kar raha hoon. Koi kaam ho toh bulana.";
        setTurns((prev) => [...prev, { role: "assistant", text: byeText }]);
        setPhase("speaking");
        await speakWithElevenLabs(byeText).catch(() => {});
        if (callOpenRef.current) {
          endCallRef.current();
        }
        return;
      }

      setPhase("thinking");

      try {
        const currentMemories = loadMemories();
        const relevantMemories = selectRelevantMemories(currentMemories, clean);
        const timeZone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

        const contextualMessage = `[LIVE TWO-WAY REMINDER CALL about "${active.item.title}" scheduled for ${active.timeStr}] Boss says: ${clean}`;

        const resp = await fetch("/api/chat?stream=1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: contextualMessage,
            history: updatedTurns.slice(-8),
            memories: relevantMemories,
            timeZone,
            voiceGender: loadVoiceGender(),
            previousInteractionId: interactionIdRef.current,
          }),
        });

        if (!resp.ok || !resp.body) {
          throw new Error(`Call reply failed (${resp.status})`);
        }

        type CallDonePayload = {
          reply?: string;
          ttsText?: string;
          interactionId?: string;
          extractedMemories?: Array<{
            category: MemoryCategory;
            key: string;
            value: string;
          }>;
          reminderAction?: ReminderItem | null;
        };

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";
        let donePayload: CallDonePayload | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const eventLine = frame
              .split("\n")
              .find((l) => l.startsWith("event:"));
            const dataLine = frame
              .split("\n")
              .find((l) => l.startsWith("data:"));
            if (!eventLine || !dataLine) continue;
            const eventName = eventLine.slice(6).trim();
            const payload = JSON.parse(dataLine.slice(5).trim()) as Record<
              string,
              unknown
            >;
            if (eventName === "delta" && typeof payload.text === "string") {
              streamedText += payload.text;
            } else if (eventName === "done") {
              donePayload = payload as unknown as CallDonePayload;
            }
          }
        }

        if (!callOpenRef.current) return;
        if (donePayload?.interactionId) {
          interactionIdRef.current = donePayload.interactionId;
        }

        if (
          donePayload?.extractedMemories &&
          donePayload.extractedMemories.length > 0
        ) {
          const merged = mergeExtractedMemories(
            currentMemories,
            donePayload.extractedMemories,
            "auto"
          );
          if (merged.addedCount > 0) {
            saveMemories(merged.updated);
          }
        }

        if (donePayload?.reminderAction) {
          upsertReminder(donePayload.reminderAction);
        }

        const reply =
          donePayload?.reply?.trim() ||
          streamedText.trim() ||
          "Samajh gaya Boss, noted.";

        setTurns((prev) => [...prev, { role: "assistant", text: reply }]);
        await speakTurnAndListen(reply, donePayload?.ttsText);
      } catch (err) {
        if (!callOpenRef.current) return;
        setCallError(
          err instanceof Error ? err.message : "Could not process reply"
        );
        setPhase("idle");
      }
    },
    [speakTurnAndListen, stopCallMic]
  );

  const startCallMic = useCallback(() => {
    if (!callOpenRef.current) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setCallError("Voice input unavailable in this browser — type below.");
      setPhase("idle");
      return;
    }

    stopSpeaking();
    stopCallMic();
    setCallError(null);
    setLiveSpeech(
      loadVoiceGender() === "female"
        ? "Sun rahi hoon — boliye Boss..."
        : "Sun raha hoon — boliye Boss..."
    );

    const mobile = isMobileBrowser();
    const rec = new Ctor();
    callRecRef.current = rec;
    rec.continuous = !mobile;
    rec.interimResults = true;
    rec.lang = "en-IN";
    rec.maxAlternatives = 1;

    let latest = "";
    let handled = false;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;

    const commit = () => {
      if (handled || !callOpenRef.current) return;
      if (silenceTimer) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
      }
      if (latest) {
        handled = true;
        playHudChime("send");
        try {
          rec.stop();
        } catch {
          // Ignore stop race
        }
        void sendCallReply(latest);
      }
    };

    rec.onstart = () => {
      if (callOpenRef.current) setPhase("listening");
    };

    rec.onresult = (event) => {
      let combined = "";
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        combined += `${event.results[i][0].transcript} `;
        if (event.results[i].isFinal) hasFinal = true;
      }
      latest = combined.trim();
      setLiveSpeech(latest);
      if (silenceTimer) clearTimeout(silenceTimer);
      if (latest) {
        silenceTimer = setTimeout(commit, hasFinal ? 1200 : 1900);
      }
    };

    rec.onerror = (ev) => {
      if (silenceTimer) clearTimeout(silenceTimer);
      callRecRef.current = null;
      if (!callOpenRef.current) return;
      setLiveSpeech("");
      if (ev.error !== "aborted" && ev.error !== "no-speech") {
        setCallError(`Mic error: ${ev.error}`);
      }
      setPhase("idle");
    };

    rec.onend = () => {
      if (silenceTimer) clearTimeout(silenceTimer);
      callRecRef.current = null;
      if (!callOpenRef.current) return;
      if (!handled && latest) {
        handled = true;
        playHudChime("send");
        void sendCallReply(latest);
      } else if (!handled) {
        setLiveSpeech("");
        setPhase("idle");
      }
    };

    try {
      rec.start();
    } catch {
      setLiveSpeech("");
      setPhase("idle");
    }
  }, [sendCallReply, stopCallMic]);

  useEffect(() => {
    startListeningRef.current = startCallMic;
  }, [startCallMic]);

  const answerCall = useCallback(
    async (activeCall: ActiveUltronCall) => {
      stopRingingSignals();
      setCallSeconds(0);
      setTurns([{ role: "assistant", text: activeCall.spokenText }]);

      if (callClockRef.current) clearInterval(callClockRef.current);
      callClockRef.current = setInterval(() => {
        setCallSeconds((s) => s + 1);
      }, 1000);

      await speakTurnAndListen(
        activeCall.spokenText,
        activeCall.spokenTtsText
      );
    },
    [speakTurnAndListen, stopRingingSignals]
  );

  useEffect(() => {
    activeCallRef.current = call;
    if (!call) {
      callOpenRef.current = false;
      return;
    }

    callOpenRef.current = true;
    interactionIdRef.current = null;
    queueMicrotask(() => {
      setPhase("ringing");
      setCallSeconds(0);
      setTurns([]);
      setLiveSpeech("");
      setCallError(null);
    });

    const ringCycle = () => {
      playFuturisticRingBurst();
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate([320, 160, 320]);
        } catch {
          // Ignore vibrate error
        }
      }
    };

    ringCycle();
    ringTimerRef.current = setInterval(ringCycle, 2200);

    if (call.autoSpeak) {
      autoAnswerRef.current = setTimeout(() => {
        void answerCall(call);
      }, 6500);
    }

    return () => {
      callOpenRef.current = false;
      stopRingingSignals();
      stopCallMic();
      if (callClockRef.current) {
        clearInterval(callClockRef.current);
        callClockRef.current = null;
      }
    };
  }, [answerCall, call, stopCallMic, stopRingingSignals]);

  if (!call) return null;

  const isConnected = phase !== "ringing";

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, "0");
    const s = (sec % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  };

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!typedInput.trim() || phase === "thinking") return;
    const msg = typedInput;
    setTypedInput("");
    void sendCallReply(msg);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ULTRON Two-Way Reminder Call"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#02050b]/95 backdrop-blur-2xl px-4 py-4"
    >
      <div className="relative w-full max-w-md rounded-3xl border border-[#00e5ff]/40 bg-gradient-to-b from-[#040d18] via-[#020409] to-[#08030a] p-5 shadow-[0_0_80px_rgba(0,229,255,0.22)] flex flex-col items-center text-center gap-4 max-h-[92dvh] overflow-y-auto">
        {/* Futuristic HUD Corner Brackets */}
        <span className="pointer-events-none absolute top-3 left-3 w-4 h-4 border-t-2 border-l-2 border-[#00e5ff]/80 rounded-tl-md" />
        <span className="pointer-events-none absolute top-3 right-3 w-4 h-4 border-t-2 border-r-2 border-[#00e5ff]/80 rounded-tr-md" />
        <span className="pointer-events-none absolute bottom-3 left-3 w-4 h-4 border-b-2 border-l-2 border-[#ff3046]/80 rounded-bl-md" />
        <span className="pointer-events-none absolute bottom-3 right-3 w-4 h-4 border-b-2 border-r-2 border-[#ff3046]/80 rounded-br-md" />

        <div className="w-full flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 px-3 py-1 rounded-full border border-[#00e5ff]/45 bg-[#00e5ff]/10 font-mono text-[10px] tracking-[0.18em] uppercase text-cyan-200 shadow-[0_0_16px_rgba(0,229,255,0.2)]">
            <Radio className="w-3 h-3 text-[#ff3046] animate-pulse" />
            {isConnected
              ? `NEURAL LINK // ${formatDuration(callSeconds)}`
              : "INCOMING TRANSMISSION"}
          </div>

          {isConnected ? (
            <button
              type="button"
              onClick={() => setTwoWayAutoListen((v) => !v)}
              className={`px-2.5 py-1 rounded-full border text-[10px] font-mono cursor-pointer transition-colors ${
                twoWayAutoListen
                  ? "border-emerald-400/55 bg-emerald-500/15 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
                  : "border-zinc-800 bg-zinc-950 text-zinc-500"
              }`}
            >
              Auto-Mic: {twoWayAutoListen ? "ON" : "OFF"}
            </button>
          ) : (
            <span className="px-2.5 py-1 rounded-full border border-[#ff3046]/45 bg-[#ff3046]/10 font-mono text-[9px] tracking-[0.16em] uppercase text-red-200">
              ENCRYPTED
            </span>
          )}
        </div>

        {/* Multi-Ring Futuristic HUD Core */}
        <div className="relative flex items-center justify-center w-32 h-32 shrink-0">
          {(phase === "ringing" || phase === "listening" || phase === "speaking") && (
            <span
              className={`absolute inset-0 rounded-full border-2 animate-ping ${
                phase === "listening"
                  ? "border-emerald-400/50"
                  : phase === "speaking"
                  ? "border-[#00e5ff]/50"
                  : "border-[#ff3046]/55"
              }`}
            />
          )}
          <span
            className="absolute inset-1 rounded-full border border-dashed border-[#00e5ff]/60 animate-[spin_9s_linear_infinite]"
          />
          <span
            className={`absolute inset-3 rounded-full border-2 border-dashed animate-[spin_6s_linear_infinite_reverse] ${
              phase === "listening"
                ? "border-emerald-400/80 shadow-[0_0_24px_rgba(16,185,129,0.4)]"
                : phase === "speaking"
                ? "border-[#00e5ff]/90 shadow-[0_0_24px_rgba(0,229,255,0.45)]"
                : "border-[#ff3046]/80 shadow-[0_0_24px_rgba(255,48,70,0.45)]"
            }`}
          />
          <div className="relative z-10 w-20 h-20 rounded-full bg-gradient-to-b from-[#07192c] to-[#02060d] border border-[#00e5ff]/70 shadow-[inset_0_0_20px_rgba(0,229,255,0.28)] flex flex-col items-center justify-center">
            {phase === "listening" ? (
              <Mic className="w-6 h-6 text-emerald-400 animate-pulse" />
            ) : phase === "thinking" ? (
              <Loader2 className="w-6 h-6 text-[#00e5ff] animate-spin" />
            ) : phase === "speaking" ? (
              <Volume2 className="w-6 h-6 text-[#00e5ff] animate-pulse" />
            ) : (
              <Phone className="w-6 h-6 text-[#ff3046] animate-bounce" />
            )}
            <span className="font-display text-[9px] tracking-[0.24em] text-cyan-200 mt-1">
              ULTRON
            </span>
          </div>
        </div>

        {/* Live Telemetry Equalizer */}
        <div className="flex items-center justify-center gap-1 h-4">
          {[10, 16, 12, 18, 14, 16, 10].map((h, idx) => (
            <span
              key={idx}
              style={{
                height: `${
                  phase === "ringing" || phase === "speaking" || phase === "listening"
                    ? h
                    : 4
                }px`,
                animationDelay: `${idx * 90}ms`,
              }}
              className={`w-1 rounded-full transition-all ${
                phase === "listening"
                  ? "bg-emerald-400 animate-pulse"
                  : phase === "speaking"
                  ? "bg-[#00e5ff] animate-pulse"
                  : phase === "ringing"
                  ? "bg-[#ff3046] animate-pulse"
                  : "bg-zinc-700"
              }`}
            />
          ))}
        </div>

        {/* Reminder HUD Card */}
        <div className="w-full rounded-2xl border border-[#00e5ff]/25 bg-[#040c16]/85 px-4 py-3 space-y-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#00e5ff]/80">
            {call.item.source === "calendar"
              ? "MEETING BRIEFING"
              : "PRIORITY REMINDER"}{" "}
            {"//"} {call.timeStr}
          </div>
          <h3 className="text-base font-semibold text-white leading-snug">
            {call.item.title}
          </h3>
        </div>

        {/* Live 2-Way Call Conversation Log */}
        {isConnected && (
          <div className="w-full flex-1 min-h-24 max-h-48 overflow-y-auto rounded-2xl border border-zinc-800/80 bg-black/75 p-3 space-y-2 text-left text-xs">
            {turns.map((t, i) => (
              <div
                key={i}
                className={
                  t.role === "user"
                    ? "text-right text-cyan-200"
                    : "text-left text-zinc-200"
                }
              >
                <span className="font-mono text-[9px] uppercase text-zinc-500 block">
                  {t.role === "user" ? "Boss" : "Ultron"}
                </span>
                <span>{t.text}</span>
              </div>
            ))}
            {liveSpeech && (
              <div className="text-right text-emerald-300 font-mono text-[11px]">
                &ldquo;{liveSpeech}&rdquo;
              </div>
            )}
            {phase === "thinking" && (
              <div className="text-left text-[#00e5ff] font-mono text-[11px]">
                {loadVoiceGender() === "female"
                  ? "Ultron soch rahi hai..."
                  : "Ultron soch raha hai..."}
              </div>
            )}
          </div>
        )}

        {callError && (
          <div className="w-full rounded-lg border border-[#ff3046]/40 bg-[#ff3046]/10 px-2.5 py-1.5 text-[11px] font-mono text-red-200">
            {callError}
          </div>
        )}

        {/* Quick Text Input on Connected Call */}
        {isConnected && (
          <form
            onSubmit={handleTypedSubmit}
            className="w-full flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"
          >
            <input
              type="text"
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              placeholder="Bolo ya yahan likho (e.g. 5 min baad yaad dilana)..."
              className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!typedInput.trim() || phase === "thinking"}
              aria-label="Send call message"
              className="p-1.5 rounded-lg bg-[#00e5ff]/20 text-cyan-200 disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        {/* Call Actions */}
        <div className="w-full pt-1 flex items-center justify-center gap-3">
          {!isConnected ? (
            <>
              <button
                type="button"
                onClick={handleEndCall}
                className="flex flex-col items-center gap-1.5 cursor-pointer group"
              >
                <span className="w-14 h-14 rounded-full bg-[#ff3046] group-hover:bg-[#ff3046]/90 text-white flex items-center justify-center shadow-[0_0_24px_rgba(255,48,70,0.5)]">
                  <PhoneOff className="w-6 h-6" />
                </span>
                <span className="text-[10px] font-mono text-zinc-400 uppercase">
                  Decline
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSnooze(call.item);
                  handleEndCall();
                }}
                className="flex flex-col items-center gap-1.5 cursor-pointer group"
              >
                <span className="w-12 h-12 rounded-full border border-zinc-700 bg-zinc-900 group-hover:border-[#00e5ff]/60 text-zinc-200 flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </span>
                <span className="text-[10px] font-mono text-zinc-400 uppercase">
                  +5m
                </span>
              </button>

              <button
                type="button"
                onClick={() => void answerCall(call)}
                className="flex flex-col items-center gap-1.5 cursor-pointer group"
              >
                <span className="w-14 h-14 rounded-full bg-emerald-500 group-hover:bg-emerald-400 text-black flex items-center justify-center shadow-[0_0_24px_rgba(16,185,129,0.55)]">
                  <Phone className="w-6 h-6" />
                </span>
                <span className="text-[10px] font-mono text-emerald-300 uppercase">
                  Answer
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  if (phase === "listening") {
                    if (callRecRef.current) callRecRef.current.stop();
                  } else {
                    startCallMic();
                  }
                }}
                disabled={phase === "thinking"}
                className={`px-4 py-2.5 rounded-full border text-xs font-mono uppercase flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  phase === "listening"
                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                    : "border-[#00e5ff]/50 bg-[#00e5ff]/15 text-cyan-200"
                }`}
              >
                {phase === "listening" ? (
                  <>
                    <MicOff className="w-3.5 h-3.5" />
                    Stop Mic
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    {phase === "speaking" ? "Interrupt & Speak" : "Speak"}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onSnooze(call.item);
                  handleEndCall();
                }}
                className="px-3.5 py-2.5 rounded-full border border-zinc-700 bg-zinc-900 hover:border-[#00e5ff]/50 text-zinc-200 text-xs font-mono uppercase cursor-pointer"
              >
                +5m
              </button>

              <button
                type="button"
                onClick={handleEndCall}
                className="px-4 py-2.5 rounded-full bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase flex items-center gap-1.5 shadow-[0_0_24px_rgba(255,48,70,0.45)] cursor-pointer"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                End
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
