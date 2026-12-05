"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { loadVoiceGender } from "@/lib/memory";
import { startGoogleOAuthLogin } from "@/lib/native-bridge";
import type {
  SearchConsoleDashboard,
  SearchConsoleSeoAdvice,
} from "@/lib/types";
import { speakWithElevenLabs, stopSpeaking } from "@/lib/voice";

interface SearchConsolePanelProps {
  hasSearchConsoleRead: boolean;
}

export function SearchConsolePanel({
  hasSearchConsoleRead,
}: SearchConsolePanelProps) {
  const [dashboard, setDashboard] = useState<SearchConsoleDashboard | null>(
    null
  );
  const [selectedSite, setSelectedSite] = useState<string>("");
  const [days, setDays] = useState<number>(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [advice, setAdvice] = useState<SearchConsoleSeoAdvice | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const loadMetrics = useCallback(
    async (siteOverride?: string, daysOverride?: number) => {
      if (!hasSearchConsoleRead) return;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        const targetSite =
          siteOverride !== undefined ? siteOverride : selectedSite;
        const targetDays = daysOverride !== undefined ? daysOverride : days;
        if (targetSite) params.set("siteUrl", targetSite);
        params.set("days", String(targetDays));

        const resp = await fetch(
          `/api/google/search-console?${params.toString()}`
        );
        const data = (await resp.json()) as {
          dashboard?: SearchConsoleDashboard;
          error?: string;
        };
        if (!resp.ok || !data.dashboard) {
          throw new Error(data.error || "Failed to load Search Console data");
        }
        setDashboard(data.dashboard);
        setSelectedSite(data.dashboard.selectedSiteUrl);
        setAdvice(null);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Search Console telemetry unavailable"
        );
      } finally {
        setLoading(false);
      }
    },
    [days, hasSearchConsoleRead, selectedSite]
  );

  useEffect(() => {
    if (hasSearchConsoleRead) {
      queueMicrotask(() => {
        void loadMetrics("", 7);
      });
    }
    return () => {
      stopSpeaking();
    };
    // Initial load when permission becomes active
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSearchConsoleRead]);

  const handleAnalyzeSeo = async () => {
    if (!dashboard || !dashboard.selectedSiteUrl) return;
    setAnalyzing(true);
    setError(null);
    stopSpeaking();
    setSpeaking(false);

    try {
      const resp = await fetch("/api/google/search-console", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dashboard,
          voiceGender: loadVoiceGender(),
        }),
      });
      const data = (await resp.json()) as {
        advice?: SearchConsoleSeoAdvice;
        error?: string;
      };
      if (!resp.ok || !data.advice) {
        throw new Error(data.error || "SEO analysis failed");
      }
      setAdvice(data.advice);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to generate SEO advice"
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleToggleSpeak = async () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (!advice?.spokenSummary) return;
    setSpeaking(true);
    await speakWithElevenLabs(advice.spokenSummary, {
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const maxDailyClicks =
    dashboard?.daily.reduce((max, d) => Math.max(max, d.clicks), 0) || 1;

  return (
    <section
      id="search-console"
      className="rounded-2xl border border-[#00e5ff]/30 bg-zinc-950/90 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff] flex items-center gap-2">
            <Search className="w-4 h-4" />
            Google Search Console // Website Traffic &amp; SEO
          </h2>
          <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
            Live clicks, impressions, new rising queries, and AI growth suggestions.
          </p>
        </div>

        {hasSearchConsoleRead && dashboard && dashboard.sites.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Search Console property"
              value={selectedSite}
              onChange={(e) => {
                const nextSite = e.target.value;
                setSelectedSite(nextSite);
                void loadMetrics(nextSite, days);
              }}
              className="bg-black border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-200 max-w-[230px]"
            >
              {dashboard.sites.map((s) => (
                <option key={s.siteUrl} value={s.siteUrl}>
                  {s.siteUrl}
                </option>
              ))}
            </select>

            <div className="flex items-center rounded-lg border border-zinc-800 bg-black p-0.5 font-mono">
              {[7, 14, 28].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setDays(d);
                    void loadMetrics(selectedSite, d);
                  }}
                  className={`px-2 py-1 rounded text-[10px] cursor-pointer ${
                    days === d
                      ? "bg-[#00e5ff]/20 text-cyan-200"
                      : "text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {d}D
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadMetrics(selectedSite, days)}
              disabled={loading}
              aria-label="Refresh Search Console metrics"
              className="p-1.5 rounded-lg border border-zinc-800 bg-black text-zinc-300 hover:border-[#00e5ff]/50 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        )}
      </div>

      {!hasSearchConsoleRead ? (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-200">
              Search Console Read Permission Required
            </div>
            <p className="text-[11px] font-mono text-amber-200/80">
              Authorize read-only <code>webmasters.readonly</code> access so
              ULTRON can inspect website clicks, impressions, and SEO wins.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void startGoogleOAuthLogin(
                "/api/auth/google/login?upgrade=searchconsole&returnTo=/google"
              )
            }
            className="px-3.5 py-2 rounded-xl bg-[#00e5ff]/20 hover:bg-[#00e5ff]/30 border border-[#00e5ff]/50 text-cyan-100 text-xs font-mono uppercase tracking-wider cursor-pointer"
          >
            + Grant Search Console Read
          </button>
        </div>
      ) : error ? (
        <div className="rounded-xl border border-[#ff3046]/45 bg-[#ff3046]/10 p-3 text-xs font-mono text-red-200">
          {error}
        </div>
      ) : loading && !dashboard ? (
        <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#00e5ff]" />
          Pulling Search Console traffic &amp; keyword deltas...
        </div>
      ) : !dashboard || dashboard.sites.length === 0 ? (
        <p className="text-xs font-mono text-zinc-500">
          No verified website properties found in Google Search Console for this
          account yet.
        </p>
      ) : (
        <>
          {/* 4 Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-mono text-zinc-500">
                  CLICKS ({dashboard.days}D)
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 text-[10px] font-mono ${
                    dashboard.clicksDelta >= 0
                      ? "text-emerald-400"
                      : "text-[#ff3046]"
                  }`}
                >
                  {dashboard.clicksDelta >= 0 ? (
                    <ArrowUpRight className="w-3 h-3" />
                  ) : (
                    <ArrowDownRight className="w-3 h-3" />
                  )}
                  {dashboard.clicksDelta >= 0 ? "+" : ""}
                  {dashboard.clicksDelta}
                  {dashboard.clicksDeltaPct !== null
                    ? ` (${dashboard.clicksDeltaPct}%)`
                    : ""}
                </span>
              </div>
              <div className="text-lg font-mono font-semibold text-white">
                {dashboard.current.clicks.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-mono text-zinc-500">
                  IMPRESSIONS
                </span>
                <span
                  className={`text-[10px] font-mono ${
                    dashboard.impressionsDelta >= 0
                      ? "text-emerald-400"
                      : "text-[#ff3046]"
                  }`}
                >
                  {dashboard.impressionsDelta >= 0 ? "+" : ""}
                  {dashboard.impressionsDelta.toLocaleString()}
                </span>
              </div>
              <div className="text-lg font-mono font-semibold text-white">
                {dashboard.current.impressions.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3 space-y-1">
              <span className="text-[10px] font-mono text-zinc-500 block">
                AVG CTR
              </span>
              <div className="text-lg font-mono font-semibold text-cyan-200">
                {(dashboard.current.ctr * 100).toFixed(2)}%
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/80 p-3 space-y-1">
              <span className="text-[10px] font-mono text-zinc-500 block">
                AVG POSITION
              </span>
              <div className="text-lg font-mono font-semibold text-white">
                #{dashboard.current.position.toFixed(1)}
              </div>
            </div>
          </div>

          {/* Daily Clicks Trend Strip */}
          {dashboard.daily.length > 0 && (
            <div className="rounded-xl border border-zinc-800/80 bg-black/70 p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                <span className="flex items-center gap-1.5 uppercase text-[#00e5ff]">
                  <BarChart3 className="w-3.5 h-3.5" />
                  Daily Clicks ({dashboard.current.startDate} to{" "}
                  {dashboard.current.endDate})
                </span>
                <span>Prev: {dashboard.previous.clicks.toLocaleString()} clicks</span>
              </div>
              <div className="flex items-end gap-1 h-16 pt-2">
                {dashboard.daily.map((d) => {
                  const pct = Math.max(
                    8,
                    Math.round((d.clicks / maxDailyClicks) * 100)
                  );
                  return (
                    <div
                      key={d.date}
                      title={`${d.date}: ${d.clicks} clicks, ${d.impressions} impr`}
                      className="flex-1 flex flex-col items-center justify-end h-full group"
                    >
                      <div
                        style={{ height: `${pct}%` }}
                        className="w-full rounded-t bg-gradient-to-t from-[#00e5ff]/40 to-[#00e5ff] group-hover:from-[#ff3046]/60 group-hover:to-[#ff3046] transition-all"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Action Button: AI SEO Advisor */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void handleAnalyzeSeo()}
              disabled={analyzing}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {analyzing
                ? "Analyzing Traffic & Keywords..."
                : "Analyze Traffic & Suggest Changes"}
            </button>

            {advice && (
              <button
                type="button"
                onClick={() => void handleToggleSpeak()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#00e5ff]/40 bg-[#00e5ff]/10 text-cyan-200 text-xs font-mono cursor-pointer"
              >
                {speaking ? (
                  <VolumeX className="w-3.5 h-3.5 text-[#ff3046]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                {speaking ? "Stop Voice" : "Speak SEO Brief"}
              </button>
            )}
          </div>

          {/* AI SEO Advice Card */}
          {advice && (
            <div className="rounded-xl border border-[#00e5ff]/35 bg-[#00e5ff]/5 p-4 space-y-3">
              <div>
                <div className="text-xs font-semibold text-cyan-200">
                  {advice.headline}
                </div>
                <p className="text-xs text-zinc-200 mt-1 leading-relaxed">
                  {advice.trafficSummary}
                </p>
              </div>
              <div className="space-y-2">
                {advice.actions.map((act, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-zinc-800 bg-black/80 p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                          act.priority === "HIGH"
                            ? "bg-[#ff3046]/20 text-[#ff3046] border border-[#ff3046]/40"
                            : "bg-[#00e5ff]/15 text-[#00e5ff] border border-[#00e5ff]/35"
                        }`}
                      >
                        {act.priority}
                      </span>
                      <span className="font-mono text-cyan-200 truncate">
                        {act.target}
                      </span>
                    </div>
                    <div className="text-zinc-400 text-[11px]">{act.issue}</div>
                    <div className="text-zinc-100">{act.recommendation}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* New Rising Queries + Quick-Win Keywords */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-zinc-800 bg-black/75 p-3 space-y-2">
              <div className="font-mono text-[11px] uppercase text-emerald-300 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                New Clicks &amp; Rising Keywords
              </div>
              {dashboard.risingQueries.length === 0 ? (
                <p className="text-xs font-mono text-zinc-500">
                  No positive keyword click gains yet in this window.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {dashboard.risingQueries.map((q) => (
                    <div
                      key={q.query}
                      className="flex items-center justify-between gap-2 text-xs border-b border-zinc-900 pb-1.5 last:border-b-0 last:pb-0"
                    >
                      <span className="text-zinc-200 truncate">{q.query}</span>
                      <span className="font-mono text-[11px] text-emerald-400 shrink-0">
                        +{q.gain} ({q.recentClicks} clicks · #{q.position.toFixed(1)})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-zinc-800 bg-black/75 p-3 space-y-2">
              <div className="font-mono text-[11px] uppercase text-[#ff3046]">
                High-Impression Opportunities (Fix CTR / Rank)
              </div>
              {dashboard.quickWinQueries.length === 0 ? (
                <p className="text-xs font-mono text-zinc-500">
                  No low-CTR/page-2 opportunities flagged right now.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {dashboard.quickWinQueries.map((q) => (
                    <div
                      key={q.key}
                      className="flex items-center justify-between gap-2 text-xs border-b border-zinc-900 pb-1.5 last:border-b-0 last:pb-0"
                    >
                      <span className="text-zinc-200 truncate">{q.key}</span>
                      <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                        {q.impressions.toLocaleString()} impr ·{" "}
                        {(q.ctr * 100).toFixed(1)}% CTR · #{q.position.toFixed(1)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Top Pages */}
          {dashboard.topPages.length > 0 && (
            <div className="rounded-xl border border-zinc-800 bg-black/75 p-3 space-y-2">
              <div className="font-mono text-[11px] uppercase text-zinc-400">
                Top Performing Pages
              </div>
              <div className="space-y-1.5">
                {dashboard.topPages.slice(0, 6).map((p) => (
                  <div
                    key={p.key}
                    className="flex items-center justify-between gap-3 text-xs border-b border-zinc-900 pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <span className="text-cyan-200/90 font-mono text-[11px] truncate">
                      {p.key}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                      {p.clicks} clicks · {p.impressions.toLocaleString()} impr · #
                      {p.position.toFixed(1)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
