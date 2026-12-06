"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  Hash,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { loadVoiceGender } from "@/lib/memory";
import type {
  InstagramAuthStatus,
  InstagramDashboard,
  InstagramStrategyAdvice,
} from "@/lib/types";
import { speakWithElevenLabs, stopSpeaking } from "@/lib/voice";

export function InstagramCreatorPanel() {
  const [auth, setAuth] = useState<InstagramAuthStatus | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [dashboard, setDashboard] = useState<InstagramDashboard | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [strategy, setStrategy] = useState<InstagramStrategyAdvice | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);

  // Direct Graph Token input
  const [manualToken, setManualToken] = useState("");
  const [savingToken, setSavingToken] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadingData(true);
    setError(null);
    try {
      const resp = await fetch("/api/instagram");
      const data = (await resp.json()) as InstagramDashboard & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || "Failed to load Instagram metrics");
      }
      setDashboard(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load Instagram insights"
      );
    } finally {
      setLoadingData(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const resp = await fetch("/api/auth/instagram/status");
      const data = (await resp.json()) as InstagramAuthStatus;
      setAuth(data);
      if (data.connected) {
        await loadDashboard();
      } else {
        setDashboard(null);
        setStrategy(null);
      }
    } catch {
      setError("Failed to inspect Instagram connection status.");
    } finally {
      setLoadingAuth(false);
    }
  }, [loadDashboard]);

  useEffect(() => {
    queueMicrotask(() => {
      void refreshStatus();
    });
  }, [refreshStatus]);

  const handleAnalyze = async () => {
    if (!dashboard) return;
    setAnalyzing(true);
    setError(null);
    try {
      const resp = await fetch("/api/instagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dashboard,
          voiceGender: loadVoiceGender(),
        }),
      });
      const data = (await resp.json()) as {
        strategy?: InstagramStrategyAdvice;
        error?: string;
      };
      if (!resp.ok || !data.strategy) {
        throw new Error(data.error || "Instagram analysis failed");
      }
      setStrategy(data.strategy);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not analyze Instagram"
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConnectManualToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualToken.trim()) return;
    setSavingToken(true);
    setError(null);
    try {
      const resp = await fetch("/api/auth/instagram/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: manualToken.trim() }),
      });
      const data = (await resp.json()) as InstagramAuthStatus & {
        error?: string;
      };
      if (!resp.ok || !data.connected) {
        throw new Error(data.error || "Invalid Instagram Graph token");
      }
      setManualToken("");
      await refreshStatus();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to connect Instagram token"
      );
    } finally {
      setSavingToken(false);
    }
  };

  const handleDisconnect = async () => {
    await fetch("/api/auth/instagram/status", { method: "DELETE" });
    setDashboard(null);
    setStrategy(null);
    await refreshStatus();
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const toggleSpeakSummary = () => {
    if (!strategy?.spokenSummary) return;
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    void speakWithElevenLabs(strategy.spokenSummary, {
      voiceGender: loadVoiceGender(),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  return (
    <section className="rounded-2xl border border-pink-500/35 bg-zinc-950/90 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-mono text-xs uppercase tracking-wider text-pink-400 flex items-center gap-2">
            <Camera className="w-4 h-4" />
            Instagram Creator Studio &amp; Growth AI
          </h2>
          <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
            Real Reels &amp; Posts analytics, views boost fixes, copyable viral
            captions &amp; trending hashtags.
          </p>
        </div>

        {auth?.connected && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loadingData}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 hover:border-pink-400/50 text-zinc-300 text-xs font-mono cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingData ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={analyzing || loadingData || !dashboard}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-600 to-[#ff3046] hover:opacity-95 text-white text-xs font-mono uppercase cursor-pointer disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Analyzing...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Analyze Reels, Captions &amp; Hashtags
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-zinc-800 text-[11px] font-mono text-zinc-400 hover:text-[#ff3046] cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
              Disconnect
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#ff3046]/50 bg-[#ff3046]/10 p-3 text-xs font-mono text-red-200">
          {error}
        </div>
      )}

      {loadingAuth ? (
        <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-pink-400" />
          Checking Instagram Creator uplink...
        </div>
      ) : !auth?.connected ? (
        <div className="rounded-xl border border-zinc-800 bg-black/80 p-4 space-y-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-pink-400" />
              Connect Instagram via Meta Graph Token
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Meta{" "}
              <a
                href="https://developers.facebook.com/tools/explorer/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-pink-300 underline"
              >
                Graph API Explorer
                <ExternalLink className="w-3 h-3" />
              </a>{" "}
              se token generate karein (permissions:{" "}
              <code>pages_show_list</code>, <code>instagram_basic</code>,{" "}
              <code>instagram_manage_insights</code>) aur yahan paste karein.
              Direct <code>IGAA...</code> token bhi chalega.
            </p>
          </div>

          <form
            onSubmit={handleConnectManualToken}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="password"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Paste Meta Graph Token (EAA... or IGAA...)"
              className="flex-1 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-pink-400/60"
            />
            <button
              type="submit"
              disabled={savingToken || !manualToken.trim()}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-600 to-[#ff3046] hover:opacity-95 text-white text-xs font-mono uppercase cursor-pointer disabled:opacity-50"
            >
              {savingToken ? "Verifying..." : "Connect Instagram"}
            </button>
          </form>
        </div>
      ) : loadingData && !dashboard ? (
        <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-pink-400" />
          Pulling Instagram profile, Reels views &amp; insights...
        </div>
      ) : dashboard ? (
        <div className="space-y-4">
          {dashboard.insightsWarning && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-mono text-amber-200">
              {dashboard.insightsWarning}
            </div>
          )}

          {/* Profile & Audit Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="col-span-2 sm:col-span-1 rounded-xl border border-zinc-800 bg-black/80 p-3">
              <div className="text-xs font-semibold text-white truncate">
                @{dashboard.profile.username}
              </div>
              <div className="text-[10px] font-mono text-pink-300 mt-0.5">
                {dashboard.profile.accountType || "CREATOR"} ·{" "}
                {dashboard.profile.mediaCount} posts
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
              <div className="text-base font-mono text-white">
                {dashboard.profile.followersCount.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-zinc-500">
                FOLLOWERS
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
              <div className="text-base font-mono text-cyan-200">
                {dashboard.audit.avgViews.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-zinc-500">
                AVG VIEWS ({dashboard.audit.analyzedPosts})
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
              <div className="text-base font-mono text-emerald-300">
                {dashboard.audit.avgEngagementPct}%
              </div>
              <div className="text-[10px] font-mono text-zinc-500">
                ENGAGEMENT RATE
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
              <div className="text-xs font-mono text-pink-200 truncate">
                {dashboard.audit.bestPostingHoursIst}
              </div>
              <div className="text-[10px] font-mono text-zinc-500 mt-1">
                PEAK POST WINDOW
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono">
            <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
              Reels Avg Views:{" "}
              <span className="text-pink-300">
                {dashboard.audit.reelsAvgViews.toLocaleString()}
              </span>{" "}
              ({dashboard.audit.reelsCount} Reels)
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
              Carousel/Image Avg:{" "}
              <span className="text-cyan-300">
                {dashboard.audit.nonReelsAvgViews.toLocaleString()}
              </span>{" "}
              ({dashboard.audit.carouselCount + dashboard.audit.imageCount} posts)
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
              Avg Hashtags/Post:{" "}
              <span className="text-amber-300">
                {dashboard.audit.avgHashtagsPerPost}
              </span>
            </div>
          </div>

          {/* AI Deep Growth Blueprint */}
          {strategy && (
            <div className="rounded-2xl border border-pink-500/35 bg-black/85 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-xs uppercase text-pink-300 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4" />
                  ULTRON Instagram Growth Diagnosis
                </div>
                <button
                  type="button"
                  onClick={toggleSpeakSummary}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#00e5ff]/45 bg-[#00e5ff]/10 text-cyan-200 text-[11px] font-mono cursor-pointer"
                >
                  {speaking ? (
                    <>
                      <VolumeX className="w-3.5 h-3.5 text-[#ff3046]" />
                      Stop Voice
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5" />
                      Speak Analysis
                    </>
                  )}
                </button>
              </div>

              <p className="text-xs text-zinc-200 leading-relaxed">
                {strategy.performanceDiagnosis}
              </p>

              {/* Views Fixes */}
              <div className="space-y-1.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                  Views &amp; Reach Improvement Fixes
                </div>
                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {strategy.viewsImprovementFixes.map((fix, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 px-3 py-2"
                    >
                      {fix}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Next Content Ideas */}
              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-pink-300">
                  Next Viral Content Ideas
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {strategy.contentIdeas.map((idea, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-pink-500/25 bg-zinc-950 p-3 space-y-1.5 text-xs"
                    >
                      <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-mono bg-pink-500/15 text-pink-200 border border-pink-500/35">
                        {idea.format}
                      </span>
                      <div className="font-semibold text-white">
                        {idea.title}
                      </div>
                      <p className="text-cyan-200/85 text-[11px]">
                        3s Hook: {idea.hook}
                      </p>
                      <p className="text-zinc-400 text-[11px]">{idea.angle}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* TechnoWiz Client-Acquisition Reel Scripts */}
              {Array.isArray(strategy.reelScripts) &&
                strategy.reelScripts.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                      TechnoWiz Client-Acquisition Reel Scripts
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {strategy.reelScripts.map((script, idx) => {
                        const scriptKey = `ig_script_${idx}`;
                        const fullScriptText = `${script.title}\nHook (0-3s): ${script.hook0to3s}\nBody: ${script.bodyOutline}\nClient CTA: ${script.ctaToClient}\nCaption: ${script.captionHint}`;
                        return (
                          <div
                            key={idx}
                            className="rounded-xl border border-emerald-500/30 bg-zinc-950 p-3 space-y-1.5 text-xs flex flex-col justify-between"
                          >
                            <div className="space-y-1.5">
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-200 border border-emerald-500/35">
                                {script.targetAudience}
                              </span>
                              <div className="font-semibold text-white">
                                {script.title}
                              </div>
                              <p className="text-amber-200/90 text-[11px]">
                                <span className="font-mono text-amber-300">
                                  0-3s Hook:
                                </span>{" "}
                                {script.hook0to3s}
                              </p>
                              <p className="text-zinc-300 text-[11px] leading-relaxed">
                                {script.bodyOutline}
                              </p>
                              <p className="text-cyan-200 text-[11px]">
                                <span className="font-mono text-cyan-300">
                                  Client CTA:
                                </span>{" "}
                                {script.ctaToClient}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => copyText(scriptKey, fullScriptText)}
                              className="self-end flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-700 hover:border-emerald-400/50 text-[10px] font-mono text-zinc-200 cursor-pointer"
                            >
                              {copiedKey === scriptKey ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" />
                                  Script Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy Script
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Copyable Viral Captions */}
              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#00e5ff]">
                  Ready-to-Copy Viral Captions
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {strategy.captions.map((cap, idx) => {
                    const key = `ig_cap_${idx}`;
                    return (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#00e5ff]/25 bg-zinc-950 p-3 space-y-2 text-xs flex flex-col justify-between"
                      >
                        <div className="space-y-1">
                          <div className="font-mono text-[10px] uppercase text-cyan-300">
                            {cap.label}
                          </div>
                          <p className="text-zinc-200 whitespace-pre-wrap leading-relaxed">
                            {cap.text}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(key, cap.text)}
                          className="self-end flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-700 hover:border-[#00e5ff]/50 text-[10px] font-mono text-zinc-200 cursor-pointer"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy Caption
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Trending + Niche Hashtags */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Hash className="w-3.5 h-3.5" />
                    Trending &amp; Niche Hashtag Pack
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        "ig_all_tags",
                        [
                          ...strategy.trendingHashtags,
                          ...strategy.nicheHashtags,
                        ].join(" ")
                      )
                    }
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono text-amber-200 cursor-pointer"
                  >
                    {copiedKey === "ig_all_tags" ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        All Tags Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy All Hashtags
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono text-pink-300">
                    TRENDING REACH:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {strategy.trendingHashtags.map((tag, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-full border border-pink-500/35 bg-pink-500/10 text-pink-200 text-[11px] font-mono"
                      >
                        {tag.startsWith("#") ? tag : `#${tag}`}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono text-cyan-300">
                    NICHE TARGETED:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {strategy.nicheHashtags.map((tag, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-full border border-[#00e5ff]/30 bg-[#00e5ff]/10 text-cyan-200 text-[11px] font-mono"
                      >
                        {tag.startsWith("#") ? tag : `#${tag}`}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Recent Media Breakdown */}
          {dashboard.media.length > 0 && (
            <div className="space-y-2">
              <div className="font-mono text-[11px] uppercase text-zinc-400">
                Recent Reels &amp; Posts Performance ({dashboard.media.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {dashboard.media.slice(0, 8).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-zinc-800 bg-black/80 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono border border-pink-500/35 bg-pink-500/10 text-pink-200">
                        {m.mediaProductType || m.mediaType}
                      </span>
                      <span className="font-mono text-[10px] text-emerald-300">
                        {m.engagementRatePct}% ENG
                      </span>
                    </div>
                    <div className="text-zinc-100 line-clamp-1 font-medium">
                      {m.caption || "(No caption)"}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-400">
                      {typeof m.views === "number"
                        ? `${m.views.toLocaleString()} views · `
                        : ""}
                      {typeof m.reach === "number"
                        ? `${m.reach.toLocaleString()} reach · `
                        : ""}
                      {m.likeCount.toLocaleString()} likes · {m.commentsCount}{" "}
                      comments
                      {typeof m.saved === "number" ? ` · ${m.saved} saves` : ""}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
