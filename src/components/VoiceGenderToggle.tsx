"use client";

import React, { useEffect, useState } from "react";
import { loadVoiceGender, saveVoiceGender } from "@/lib/memory";
import type { VoiceGender } from "@/lib/types";
import { stopSpeaking } from "@/lib/voice";

export function VoiceGenderToggle() {
  const [voiceGender, setVoiceGender] = useState<VoiceGender>("male");

  useEffect(() => {
    const sync = () => {
      setVoiceGender(loadVoiceGender());
    };
    queueMicrotask(sync);
    window.addEventListener("ultron-voice-gender-updated", sync);
    return () => {
      window.removeEventListener("ultron-voice-gender-updated", sync);
    };
  }, []);

  return (
    <div
      role="group"
      aria-label="AI Voice Gender"
      className="flex items-center rounded-full border border-zinc-800 bg-zinc-950 p-0.5 font-mono"
    >
      {(["male", "female"] as const).map((g) => (
        <button
          key={g}
          type="button"
          onClick={() => {
            if (voiceGender !== g) {
              stopSpeaking();
              setVoiceGender(g);
              saveVoiceGender(g);
            }
          }}
          className={`px-2.5 py-1 rounded-full text-[10px] uppercase tracking-wider transition cursor-pointer ${
            voiceGender === g
              ? "bg-[#00e5ff]/20 text-cyan-200 border border-[#00e5ff]/50"
              : "text-zinc-500 hover:text-zinc-300 border border-transparent"
          }`}
        >
          {g}
        </button>
      ))}
    </div>
  );
}
