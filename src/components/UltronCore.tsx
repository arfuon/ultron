"use client";

import React from "react";

export type CoreState =
  | "idle"
  | "wake_listening"
  | "listening"
  | "thinking"
  | "speaking"
  | "meeting";

interface UltronCoreProps {
  state: CoreState;
  audioLevel?: number;
  wakeWord?: string;
  onCoreTap?: () => void;
}

const STATE_LABEL: Record<CoreState, string> = {
  idle: "CORE STANDBY",
  wake_listening: 'ARMED // SAY "HEY ULTRON"',
  listening: "LISTENING TO BOSS",
  thinking: "NEURAL PROCESSING",
  speaking: 'SPEAKING // SAY "RUKO" OR TAP',
  meeting: "MEETING CAPTURE ACTIVE",
};

export function UltronCore({
  state,
  audioLevel = 0,
  wakeWord = "Ultron",
  onCoreTap,
}: UltronCoreProps) {
  const isListening = state === "listening" || state === "meeting";
  const isSpeaking = state === "speaking";
  const isThinking = state === "thinking";
  const isWake = state === "wake_listening";

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const orbScale = isSpeaking
    ? 1 + clampedLevel * 0.24
    : isListening
    ? 1.07
    : isThinking
    ? 0.96
    : 1;

  const orbShadow = isSpeaking
    ? `0 0 ${32 + clampedLevel * 45}px rgba(255,48,70,${
        0.65 + clampedLevel * 0.35
      }), 0 0 ${70 + clampedLevel * 70}px rgba(255,48,70,0.45), inset 0 0 28px rgba(255,255,255,0.5)`
    : isListening
    ? "0 0 42px rgba(255,48,70,0.85), 0 0 90px rgba(0,229,255,0.35), inset 0 0 24px rgba(255,255,255,0.45)"
    : isThinking
    ? "0 0 36px rgba(0,229,255,0.6), 0 0 70px rgba(255,48,70,0.35), inset 0 0 18px rgba(0,229,255,0.45)"
    : "0 0 28px rgba(255,48,70,0.5), 0 0 65px rgba(255,48,70,0.22), inset 0 0 18px rgba(255,150,165,0.35)";

  return (
    <div className="flex flex-col items-center justify-center select-none">
      <button
        type="button"
        onClick={onCoreTap}
        aria-label="Ultron Core"
        className="relative flex items-center justify-center w-56 h-56 sm:w-64 sm:h-64 rounded-full focus:outline-none group cursor-pointer"
      >
        {/* Ambient outer cyan + red aura */}
        <div
          className="absolute inset-0 rounded-full blur-2xl transition-all duration-300 pointer-events-none"
          style={{
            background: isThinking
              ? "radial-gradient(circle, rgba(0,229,255,0.28) 0%, rgba(255,48,70,0.16) 55%, transparent 72%)"
              : `radial-gradient(circle, rgba(255,48,70,${
                  isSpeaking ? 0.35 + clampedLevel * 0.35 : 0.25
                }) 0%, rgba(0,229,255,0.12) 55%, transparent 72%)`,
          }}
        />

        {/* Expanding radar waves while listening or meeting capture */}
        {(isListening || isWake) && (
          <>
            <span
              className={`absolute inset-4 rounded-full border ${
                isListening
                  ? "border-[#ff3046]/70 animate-pulse-wave"
                  : "border-[#00e5ff]/35 animate-pulse-wave"
              }`}
            />
            {isListening && (
              <span
                className="absolute inset-4 rounded-full border border-[#00e5ff]/55 animate-pulse-wave"
                style={{ animationDelay: "0.9s" }}
              />
            )}
          </>
        )}

        {/* Outer rotating cyan telemetry SVG ring */}
        <svg
          viewBox="0 0 260 260"
          className={`absolute inset-0 w-full h-full pointer-events-none ${
            isThinking ? "animate-spin-fast" : "animate-spin-slow"
          }`}
        >
          <circle
            cx="130"
            cy="130"
            r="122"
            fill="none"
            stroke="#00e5ff"
            strokeOpacity={isWake || isThinking || isListening ? 0.55 : 0.26}
            strokeWidth="1.5"
            strokeDasharray="18 10 4 10"
          />
          <circle
            cx="130"
            cy="130"
            r="112"
            fill="none"
            stroke="#ff3046"
            strokeOpacity="0.4"
            strokeWidth="1"
            strokeDasharray="40 24"
          />
        </svg>

        {/* Inner counter-rotating crimson segmented reactor ring */}
        <svg
          viewBox="0 0 260 260"
          className="absolute inset-0 w-full h-full pointer-events-none animate-spin-reverse"
        >
          <circle
            cx="130"
            cy="130"
            r="96"
            fill="none"
            stroke="#ff3046"
            strokeOpacity={isListening || isSpeaking ? 0.85 : 0.52}
            strokeWidth="2.5"
            strokeDasharray="52 16 14 16"
          />
          <circle
            cx="130"
            cy="130"
            r="84"
            fill="none"
            stroke="#00e5ff"
            strokeOpacity={isSpeaking ? 0.6 + clampedLevel * 0.4 : 0.32}
            strokeWidth="1.5"
            strokeDasharray="8 14"
          />
        </svg>

        {/* Audio-reactive radial ticks when speaking or listening */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          {Array.from({ length: 16 }).map((_, idx) => {
            const angle = idx * 22.5;
            const wave = isSpeaking
              ? 6 +
                Math.round(
                  clampedLevel * 18 * (0.6 + 0.4 * Math.sin(idx * 1.7 + clampedLevel * 8))
                )
              : isListening
              ? 8 + (idx % 3) * 4
              : 4;
            return (
              <span
                key={idx}
                className="absolute w-[2px] rounded-full transition-all duration-75"
                style={{
                  height: `${wave}px`,
                  background:
                    idx % 2 === 0
                      ? "rgba(255,48,70,0.85)"
                      : "rgba(0,229,255,0.75)",
                  transform: `rotate(${angle}deg) translateY(-70px)`,
                }}
              />
            );
          })}
        </div>

        {/* Central Ultron Plasma Core */}
        <div
          className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-full transition-transform duration-75 flex items-center justify-center ${
            state === "idle" ? "animate-core-breathe" : ""
          }`}
          style={{
            transform: `scale(${orbScale})`,
            boxShadow: orbShadow,
            background:
              "radial-gradient(circle at 38% 35%, #fff5f6 0%, #ff6b7c 22%, #ff3046 58%, #6d0010 100%)",
          }}
        >
          <div className="w-12 h-12 rounded-full border border-white/40 bg-gradient-to-br from-white/50 to-transparent blur-[1px]" />
          <span className="absolute inset-2 rounded-full border border-[#00e5ff]/40 pointer-events-none" />
        </div>
      </button>

      {/* Telemetry State Pill */}
      <div className="mt-2 flex items-center gap-2 px-3 py-1 rounded-full border border-[#00e5ff]/25 bg-black/80 backdrop-blur-md">
        <span
          className={`h-2 w-2 rounded-full ${
            isListening
              ? "bg-[#ff3046] animate-ping"
              : isSpeaking
              ? "bg-[#ff3046]"
              : isThinking || isWake
              ? "bg-[#00e5ff] animate-pulse"
              : "bg-zinc-500"
          }`}
        />
        <span className="font-mono text-[11px] tracking-[0.2em] text-cyan-200/90 uppercase">
          {state === "wake_listening"
            ? `ARMED // SAY "HEY ${wakeWord.toUpperCase()}"`
            : STATE_LABEL[state]}
        </span>
      </div>
    </div>
  );
}
