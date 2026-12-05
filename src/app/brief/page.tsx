"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  Loader2,
  Plus,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
  Video,
} from "lucide-react";
import {
  loadMemories,
  loadVoiceGender,
  loadWatchlist,
  saveWatchlist,
  selectRelevantMemories,
} from "@/lib/memory";
import type { MorningBriefResponse } from "@/lib/types";
import { speakWithElevenLabs, stopSpeaking } from "@/lib/voice";

export default function MorningBriefPage() {
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [tickerInput, setTickerInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brief, setBrief] = useState<MorningBriefResponse | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      setWatchlist(loadWatchlist());
    });
    return () => stopSpeaking();
  }, []);

  const addTicker = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = tickerInput.trim().toUpperCase();
    if (!sym) return;
    const next = Array.from(new Set([...watchlist, sym]));
    setWatchlist(next);
    saveWatchlist(next);
    setTickerInput("");
  };

  const removeTicker = (sym: string) => {
    const next = watchlist.filter((w) => w !== sym);
    setWatchlist(next);
    saveWatchlist(next);
  };

  const generateBrief = async () => {
    setLoading(true);
    setError(null);
    stopSpeaking();
    setSpeaking(false);

    try {
      const memories = selectRelevantMemories(
        loadMemories(),
        watchlist.join(" "),
        12
      );
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

      const resp = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watchlist,
          memories,
          timeZone,
          voiceGender: loadVoiceGender(),
        }),
      });

      const data = (await resp.json()) as MorningBriefResponse & {
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(data.error || "Failed to generate Morning Brief");
      }

      setBrief(data);

      // Speak automatically on one-tap brief
      if (data.fullSpokenBrief) {
        setSpeaking(true);
        await speakWithElevenLabs(data.fullSpokenBrief, {
          onEnd: () => setSpeaking(false),
          onError: () => setSpeaking(false),
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to run Morning Brief"
      );
    } finally {
      setLoading(false);
    }
  };

  const toggleSpeak = async () => {
    if (!brief?.fullSpokenBrief) return;
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    await speakWithElevenLabs(brief.fullSpokenBrief, {
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
            <Sun className="w-5 h-5 text-[#ff3046]" />
            PRE-MARKET MORNING BRIEF
          </h1>
          <p className="text-xs font-mono text-zinc-400 mt-1">
            One-tap tactical sync: Today&apos;s Calendar + YouTube Numbers +
            Live Watchlist News via Google Search.
          </p>
        </div>

        <button
          type="button"
          onClick={generateBrief}
          disabled={loading}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase tracking-wider glow-red transition cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Scanning Markets...
            </>
          ) : (
            <>
              <Sun className="w-4 h-4" />
              Run Morning Brief
            </>
          )}
        </button>
      </div>

      {/* Prominent Mandatory Disclaimer */}
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 flex items-center gap-2.5 text-xs font-mono text-amber-200">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
        <span>General info, not investment advice.</span>
      </div>

      {/* Stock Watchlist Manager */}
      <section className="rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff] flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4" />
            Stock Watchlist
          </h2>
          <form onSubmit={addTicker} className="flex items-center gap-2">
            <input
              type="text"
              value={tickerInput}
              onChange={(e) => setTickerInput(e.target.value)}
              placeholder="Add ticker (e.g. INFY)"
              className="w-36 sm:w-44 bg-black border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white uppercase focus:outline-none focus:border-[#00e5ff]/50"
            />
            <button
              type="submit"
              className="p-1.5 rounded-lg border border-[#00e5ff]/40 bg-[#00e5ff]/10 text-[#00e5ff] hover:bg-[#00e5ff]/20 cursor-pointer"
              aria-label="Add stock ticker"
            >
              <Plus className="w-4 h-4" />
            </button>
          </form>
        </div>

        <div className="flex flex-wrap gap-2">
          {watchlist.map((sym) => (
            <span
              key={sym}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-zinc-800 bg-black text-xs font-mono text-zinc-200"
            >
              {sym}
              <button
                type="button"
                onClick={() => removeTicker(sym)}
                aria-label={`Remove ${sym}`}
                className="text-zinc-500 hover:text-[#ff3046] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-[#ff3046]/50 bg-[#ff3046]/10 p-3 text-xs font-mono text-red-200">
          {error}
        </div>
      )}

      {brief && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] text-zinc-500">
              GENERATED: {new Date(brief.generatedAt).toLocaleString()}
            </span>
            <button
              type="button"
              onClick={toggleSpeak}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#ff3046]/45 bg-[#ff3046]/10 text-red-200 text-xs font-mono cursor-pointer"
            >
              {speaking ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  Stop Voice
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" />
                  Speak Brief
                </>
              )}
            </button>
          </div>

          {/* Calendar & YouTube Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 p-4 space-y-2">
              <div className="font-mono text-xs uppercase text-[#00e5ff] flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                Today&apos;s Calendar
              </div>
              <p className="text-sm text-zinc-200 leading-relaxed">
                {brief.calendarSummary}
              </p>
              {brief.calendarEvents.length > 0 && (
                <ul className="space-y-1 pt-1">
                  {brief.calendarEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="text-xs font-mono text-zinc-400 border-l-2 border-[#00e5ff]/40 pl-2"
                    >
                      {ev.summary} —{" "}
                      {new Date(ev.start).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-[#ff3046]/30 bg-zinc-950/90 p-4 space-y-2">
              <div className="font-mono text-xs uppercase text-[#ff3046] flex items-center gap-2">
                <Video className="w-4 h-4" />
                YouTube Numbers
              </div>
              <p className="text-sm text-zinc-200 leading-relaxed">
                {brief.youtubeSummary}
              </p>
              {brief.youtubeStats && (
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="rounded-lg bg-black border border-zinc-800 p-2">
                    <div className="text-xs font-mono text-white">
                      {Number(
                        brief.youtubeStats.subscriberCount
                      ).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      SUBS
                    </div>
                  </div>
                  <div className="rounded-lg bg-black border border-zinc-800 p-2">
                    <div className="text-xs font-mono text-white">
                      {Number(brief.youtubeStats.viewCount).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      VIEWS
                    </div>
                  </div>
                  <div className="rounded-lg bg-black border border-zinc-800 p-2">
                    <div className="text-xs font-mono text-white">
                      {Number(brief.youtubeStats.videoCount).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      VIDEOS
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Grounded Market Brief */}
          <div className="rounded-2xl border border-[#00e5ff]/30 bg-zinc-950/95 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
                Market &amp; Watchlist Brief (Google Search Grounded)
              </h2>
              <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-200">
                {brief.disclaimer}
              </span>
            </div>
            <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
              {brief.marketBrief}
            </p>

            {brief.sources.length > 0 && (
              <div className="pt-2 border-t border-zinc-900">
                <div className="font-mono text-[10px] uppercase text-zinc-500 mb-1.5">
                  Sources
                </div>
                <div className="flex flex-wrap gap-2">
                  {brief.sources.map((src, idx) => (
                    <a
                      key={idx}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-zinc-800 bg-black text-[11px] font-mono text-cyan-300 hover:border-[#00e5ff]/50"
                    >
                      {src.title}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
