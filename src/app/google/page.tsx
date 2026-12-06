"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Hash,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { InstagramCreatorPanel } from "@/components/InstagramCreatorPanel";
import { SearchConsolePanel } from "@/components/SearchConsolePanel";
import { loadVoiceGender } from "@/lib/memory";
import { startGoogleOAuthLogin } from "@/lib/native-bridge";
import { speakWithElevenLabs, stopSpeaking } from "@/lib/voice";
import type {
  CalendarEventItem,
  GoogleAuthStatus,
  YouTubeChannelStats,
  YouTubeCommentItem,
  YouTubeGrowthAudit,
  YouTubeStrategyAdvice,
  YouTubeVideoIdea,
  YouTubeVideoItem,
} from "@/lib/types";

interface StatusApiResponse extends GoogleAuthStatus {
  configured: boolean;
  redirectUri?: string;
}

export default function GoogleHubPage() {
  const [auth, setAuth] = useState<StatusApiResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Calendar state
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);
  const [evSummary, setEvSummary] = useState("");
  const [evStart, setEvStart] = useState("");
  const [evEnd, setEvEnd] = useState("");
  const [creatingEvent, setCreatingEvent] = useState(false);

  // YouTube state
  const [channel, setChannel] = useState<YouTubeChannelStats | null>(null);
  const [videos, setVideos] = useState<YouTubeVideoItem[]>([]);
  const [comments, setComments] = useState<YouTubeCommentItem[]>([]);
  const [ytAudit, setYtAudit] = useState<YouTubeGrowthAudit | null>(null);
  const [loadingYt, setLoadingYt] = useState(false);

  // AI YouTube Ideas, Growth Blueprint & Comment Drafts
  const [generatingAi, setGeneratingAi] = useState(false);
  const [ideas, setIdeas] = useState<YouTubeVideoIdea[]>([]);
  const [ytStrategy, setYtStrategy] = useState<YouTubeStrategyAdvice | null>(
    null
  );
  const [ytCopiedKey, setYtCopiedKey] = useState<string | null>(null);
  const [speakingYt, setSpeakingYt] = useState(false);
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [postingReplyId, setPostingReplyId] = useState<string | null>(null);
  const [postedReplyIds, setPostedReplyIds] = useState<Record<string, boolean>>(
    {}
  );

  const loadGoogleData = useCallback(async (status: StatusApiResponse) => {
    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

    if (status.hasCalendarRead) {
      setLoadingCal(true);
      fetch(`/api/google/calendar/events?timeZone=${encodeURIComponent(timeZone)}`)
        .then((r) => r.json())
        .then((d: { events?: CalendarEventItem[] }) => {
          setEvents(d.events || []);
        })
        .catch(() => {})
        .finally(() => setLoadingCal(false));
    }

    if (status.hasYouTubeRead) {
      setLoadingYt(true);
      fetch("/api/google/youtube")
        .then((r) => r.json())
        .then(
          (d: {
            channel?: YouTubeChannelStats | null;
            videos?: YouTubeVideoItem[];
            comments?: YouTubeCommentItem[];
            audit?: YouTubeGrowthAudit | null;
          }) => {
            setChannel(d.channel || null);
            setVideos(d.videos || []);
            setComments(d.comments || []);
            setYtAudit(d.audit || null);
          }
        )
        .catch(() => {})
        .finally(() => setLoadingYt(false));
    }
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const resp = await fetch("/api/auth/google/status");
      const data = (await resp.json()) as StatusApiResponse;
      setAuth(data);
      if (data.connected) {
        await loadGoogleData(data);
      }
    } catch {
      setError("Failed to inspect Google OAuth status.");
    } finally {
      setLoadingAuth(false);
    }
  }, [loadGoogleData]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resp = await fetch("/api/auth/google/status");
        const data = (await resp.json()) as StatusApiResponse;
        if (!active) return;
        setAuth(data);
        if (data.connected) {
          await loadGoogleData(data);
        }
      } catch {
        if (active) setError("Failed to inspect Google OAuth status.");
      } finally {
        if (active) setLoadingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadGoogleData]);

  const handleDisconnect = async () => {
    await fetch("/api/auth/google/status", { method: "DELETE" });
    setEvents([]);
    setChannel(null);
    setVideos([]);
    setComments([]);
    setYtAudit(null);
    setYtStrategy(null);
    setIdeas([]);
    await fetchAuthStatus();
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evSummary.trim() || !evStart || !evEnd) return;
    setCreatingEvent(true);
    setError(null);

    try {
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
      const resp = await fetch("/api/google/calendar/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: evSummary.trim(),
          startIso: new Date(evStart).toISOString(),
          endIso: new Date(evEnd).toISOString(),
          timeZone,
        }),
      });
      const data = (await resp.json()) as {
        needsScope?: string;
        error?: string;
      };
      if (resp.status === 403 && data.needsScope === "calendar") {
        await startGoogleOAuthLogin(
          "/api/auth/google/login?upgrade=calendar&returnTo=/google"
        );
        return;
      }
      if (!resp.ok) throw new Error(data.error || "Failed to create event");
      setEvSummary("");
      await fetchAuthStatus();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create event"
      );
    } finally {
      setCreatingEvent(false);
    }
  };

  const handleGenerateYouTubeAi = async () => {
    setGeneratingAi(true);
    setError(null);
    try {
      const resp = await fetch("/api/google/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          videos,
          comments,
          audit: ytAudit,
          voiceGender: loadVoiceGender(),
        }),
      });
      const data = (await resp.json()) as {
        audit?: YouTubeGrowthAudit | null;
        strategy?: YouTubeStrategyAdvice | null;
        ideas?: YouTubeVideoIdea[];
        commentDrafts?: Array<{ commentId: string; suggestedReply: string }>;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || "AI draft generation failed");
      if (data.audit) setYtAudit(data.audit);
      setYtStrategy(data.strategy || null);
      setIdeas(data.ideas || []);
      const map: Record<string, string> = { ...draftReplies };
      for (const d of data.commentDrafts || []) {
        map[d.commentId] = d.suggestedReply;
      }
      setDraftReplies(map);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to generate YouTube drafts"
      );
    } finally {
      setGeneratingAi(false);
    }
  };

  const copyYtText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setYtCopiedKey(key);
    setTimeout(() => {
      setYtCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const toggleSpeakYt = () => {
    if (!ytStrategy?.spokenSummary) return;
    if (speakingYt) {
      stopSpeaking();
      setSpeakingYt(false);
      return;
    }
    setSpeakingYt(true);
    void speakWithElevenLabs(ytStrategy.spokenSummary, {
      voiceGender: loadVoiceGender(),
      onEnd: () => setSpeakingYt(false),
      onError: () => setSpeakingYt(false),
    });
  };

  const handleApproveAndPostReply = async (commentId: string) => {
    const text = draftReplies[commentId]?.trim();
    if (!text) return;

    setPostingReplyId(commentId);
    setError(null);
    try {
      const resp = await fetch("/api/google/youtube/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId: commentId, text }),
      });
      const data = (await resp.json()) as {
        needsScope?: string;
        error?: string;
      };

      if (resp.status === 403 && data.needsScope === "youtube") {
        await startGoogleOAuthLogin(
          "/api/auth/google/login?upgrade=youtube&returnTo=/google"
        );
        return;
      }

      if (!resp.ok) throw new Error(data.error || "Reply failed");
      setPostedReplyIds((prev) => ({ ...prev, [commentId]: true }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to post YouTube reply"
      );
    } finally {
      setPostingReplyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 space-y-6">
      <div>
        <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
          <Globe className="w-5 h-5 text-[#00e5ff]" />
          GOOGLE TACTICAL UPLINK
        </h1>
        <p className="text-xs font-mono text-zinc-400 mt-1">
          Read-only OAuth scopes requested first. Write permissions are only
          requested when you approve creating events or posting YouTube replies.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-[#ff3046]/50 bg-[#ff3046]/10 p-3 text-xs font-mono text-red-200">
          {error}
        </div>
      )}

      {/* OAuth Status Card */}
      <section className="rounded-2xl border border-[#00e5ff]/30 bg-zinc-950/90 p-5 space-y-4">
        {loadingAuth ? (
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#00e5ff]" />
            Checking Google OAuth link...
          </div>
        ) : !auth?.configured ? (
          <div className="space-y-2 text-xs font-mono text-amber-200">
            <p>
              GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in your
              environment yet.
            </p>
            <p className="text-zinc-400">
              Add them to <code>.env.local</code> (or Vercel Env Vars) and set
              your Authorized Redirect URI to{" "}
              <code className="text-[#00e5ff]">
                /api/auth/google/callback
              </code>
              .
            </p>
          </div>
        ) : !auth.connected ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">
                  Connect Google Account (Read-Only First)
                </div>
                <p className="text-xs text-zinc-400">
                  Requests <code>youtube.readonly</code>,{" "}
                  <code>calendar.readonly</code>, and{" "}
                  <code>webmasters.readonly</code> initially. See{" "}
                  <Link href="/privacy" className="text-cyan-300 underline">
                    Privacy Policy
                  </Link>{" "}
                  &amp;{" "}
                  <Link href="/terms" className="text-cyan-300 underline">
                    Terms
                  </Link>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void startGoogleOAuthLogin(
                    "/api/auth/google/login?returnTo=/google"
                  )
                }
                className="px-4 py-2.5 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase tracking-wider glow-red transition cursor-pointer"
              >
                Sign in with Google (Read-Only)
              </button>
            </div>
            {auth.redirectUri && (
              <div className="rounded-xl border border-zinc-800 bg-black/80 px-3 py-2 text-[11px] font-mono text-zinc-400 break-all">
                Authorized Redirect URI (add in Google Cloud Console):{" "}
                <span className="text-[#00e5ff]">{auth.redirectUri}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ShieldCheck className="w-5 h-5 text-[#00e5ff]" />
                <div>
                  <div className="text-sm font-semibold text-white">
                    {auth.name || auth.email || "Google Connected"}
                  </div>
                  <div className="text-xs font-mono text-zinc-400">
                    {auth.email}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDisconnect}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-800 text-xs font-mono text-zinc-400 hover:text-[#ff3046] hover:border-[#ff3046]/40 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Disconnect
              </button>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              <span className="px-2.5 py-1 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 text-cyan-200">
                Calendar Read: {auth.hasCalendarRead ? "ACTIVE" : "OFF"}
              </span>
              <span className="px-2.5 py-1 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 text-cyan-200">
                YouTube Read: {auth.hasYouTubeRead ? "ACTIVE" : "OFF"}
              </span>
              {auth.hasSearchConsoleRead ? (
                <span className="px-2.5 py-1 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 text-cyan-200">
                  Search Console: ACTIVE
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void startGoogleOAuthLogin(
                      "/api/auth/google/login?upgrade=searchconsole&returnTo=/google"
                    )
                  }
                  className="px-2.5 py-1 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  + Grant Search Console Read
                </button>
              )}
              {auth.hasCalendarWrite ? (
                <span className="px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-200">
                  Calendar Write: GRANTED
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void startGoogleOAuthLogin(
                      "/api/auth/google/login?upgrade=calendar&returnTo=/google"
                    )
                  }
                  className="px-2.5 py-1 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  + Grant Calendar Write
                </button>
              )}
              {auth.hasYouTubeWrite ? (
                <span className="px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-200">
                  YouTube Reply: GRANTED
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void startGoogleOAuthLogin(
                      "/api/auth/google/login?upgrade=youtube&returnTo=/google"
                    )
                  }
                  className="px-2.5 py-1 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  + Grant YouTube Reply
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <InstagramCreatorPanel />

      {auth?.connected && (
        <>
          <SearchConsolePanel
            hasSearchConsoleRead={auth.hasSearchConsoleRead}
          />

          {/* GOOGLE CALENDAR SECTION */}
          <section className="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff] flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                Today&apos;s Google Calendar
              </h2>
              {loadingCal && (
                <Loader2 className="w-4 h-4 animate-spin text-[#00e5ff]" />
              )}
            </div>

            {events.length === 0 ? (
              <p className="text-xs font-mono text-zinc-500">
                No meetings on your calendar today, Boss.
              </p>
            ) : (
              <div className="space-y-2">
                {events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-zinc-800 bg-black/80 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-white">{ev.summary}</div>
                      <div className="font-mono text-[11px] text-zinc-400">
                        {new Date(ev.start).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}{" "}
                        –{" "}
                        {new Date(ev.end).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {ev.location ? ` · ${ev.location}` : ""}
                      </div>
                    </div>
                    {ev.htmlLink && (
                      <a
                        href={ev.htmlLink}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#00e5ff] hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleCreateEvent}
              className="pt-3 border-t border-zinc-900 grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input
                type="text"
                value={evSummary}
                onChange={(e) => setEvSummary(e.target.value)}
                placeholder="New event title..."
                className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
              />
              <input
                type="datetime-local"
                value={evStart}
                onChange={(e) => setEvStart(e.target.value)}
                className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200"
              />
              <input
                type="datetime-local"
                value={evEnd}
                onChange={(e) => setEvEnd(e.target.value)}
                className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200"
              />
              <button
                type="submit"
                disabled={creatingEvent}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-cyan-100 text-xs font-mono uppercase cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {auth.hasCalendarWrite ? "Create Event" : "Authorize & Add"}
              </button>
            </form>
          </section>

          {/* YOUTUBE STUDIO SECTION */}
          <section className="rounded-2xl border border-[#ff3046]/30 bg-zinc-950/90 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046] flex items-center gap-2">
                <Video className="w-4 h-4" />
                YouTube Studio Intelligence
              </h2>
              <button
                type="button"
                onClick={handleGenerateYouTubeAi}
                disabled={generatingAi || loadingYt}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase cursor-pointer disabled:opacity-50"
              >
                {generatingAi ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Drafting...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Analyze Views, Captions, Tags &amp; Drafts
                  </>
                )}
              </button>
            </div>

            {loadingYt ? (
              <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#ff3046]" />
                Loading channel stats, videos &amp; comments...
              </div>
            ) : !channel ? (
              <p className="text-xs font-mono text-zinc-500">
                No YouTube channel found on this Google account.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-1 rounded-xl border border-zinc-800 bg-black/80 p-3">
                    <div className="text-xs font-semibold text-white truncate">
                      {channel.title}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {channel.customUrl || channel.channelId}
                    </div>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
                    <div className="text-base font-mono text-white">
                      {Number(channel.subscriberCount).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      SUBSCRIBERS
                    </div>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
                    <div className="text-base font-mono text-white">
                      {Number(channel.viewCount).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      TOTAL VIEWS
                    </div>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-black/80 p-3">
                    <div className="text-base font-mono text-white">
                      {Number(channel.videoCount).toLocaleString()}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      VIDEOS
                    </div>
                  </div>
                </div>

                {ytAudit && ytAudit.analyzedVideos > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                    <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
                      Recent Avg ({ytAudit.analyzedVideos} vids):{" "}
                      <span className="text-[#00e5ff]">
                        {ytAudit.avgViewsRecent.toLocaleString()} views
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
                      Engagement:{" "}
                      <span className="text-emerald-300">
                        {ytAudit.avgEngagementPct}%
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
                      Shorts Avg ({ytAudit.shortsCount}):{" "}
                      <span className="text-[#ff3046]">
                        {ytAudit.shortsAvgViews.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-black/70 px-3 py-2 text-zinc-300">
                      Long-Form Avg ({ytAudit.longFormCount}):{" "}
                      <span className="text-amber-300">
                        {ytAudit.longAvgViews.toLocaleString()}
                      </span>
                    </div>
                  </div>
                )}

                {ytStrategy && (
                  <div className="rounded-2xl border border-[#ff3046]/35 bg-black/85 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono text-xs uppercase text-[#00e5ff] flex items-center gap-1.5">
                        <TrendingUp className="w-4 h-4" />
                        ULTRON YouTube Deep Growth Blueprint
                      </div>
                      <button
                        type="button"
                        onClick={toggleSpeakYt}
                        className="flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#00e5ff]/45 bg-[#00e5ff]/10 text-cyan-200 text-[11px] font-mono cursor-pointer"
                      >
                        {speakingYt ? (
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
                      {ytStrategy.performanceDiagnosis}
                    </p>

                    {ytStrategy.viewsImprovementFixes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                          Views &amp; CTR Improvement Plan
                        </div>
                        <ul className="space-y-1.5 text-xs text-zinc-300">
                          {ytStrategy.viewsImprovementFixes.map((fix, idx) => (
                            <li
                              key={idx}
                              className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 px-3 py-2"
                            >
                              {fix}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {ytStrategy.captions.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#00e5ff]">
                          Ready-to-Copy Descriptions &amp; Hook Captions
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          {ytStrategy.captions.map((cap, idx) => {
                            const key = `yt_cap_${idx}`;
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
                                  onClick={() => copyYtText(key, cap.text)}
                                  className="self-end flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-700 hover:border-[#00e5ff]/50 text-[10px] font-mono text-zinc-200 cursor-pointer"
                                >
                                  {ytCopiedKey === key ? (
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
                    )}

                    {(ytStrategy.trendingHashtags.length > 0 ||
                      ytStrategy.nicheHashtags.length > 0) && (
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                            <Hash className="w-3.5 h-3.5" />
                            YouTube Trending &amp; Niche Hashtags
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              copyYtText(
                                "yt_all_tags",
                                [
                                  ...ytStrategy.trendingHashtags,
                                  ...ytStrategy.nicheHashtags,
                                ].join(" ")
                              )
                            }
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono text-amber-200 cursor-pointer"
                          >
                            {ytCopiedKey === "yt_all_tags" ? (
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
                        <div className="flex flex-wrap gap-1.5">
                          {ytStrategy.trendingHashtags.map((tag, i) => (
                            <span
                              key={`tr_${i}`}
                              className="px-2 py-0.5 rounded-full border border-[#ff3046]/35 bg-[#ff3046]/10 text-red-200 text-[11px] font-mono"
                            >
                              {tag.startsWith("#") ? tag : `#${tag}`}
                            </span>
                          ))}
                          {ytStrategy.nicheHashtags.map((tag, i) => (
                            <span
                              key={`ni_${i}`}
                              className="px-2 py-0.5 rounded-full border border-[#00e5ff]/30 bg-[#00e5ff]/10 text-cyan-200 text-[11px] font-mono"
                            >
                              {tag.startsWith("#") ? tag : `#${tag}`}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* AI Video Ideas */}
                {ideas.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-mono text-[11px] uppercase text-[#00e5ff]">
                      Ultron Video &amp; Shorts Ideas
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {ideas.map((idea, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#00e5ff]/25 bg-black/80 p-3 space-y-1.5 text-xs"
                        >
                          {idea.format && (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-mono border border-[#ff3046]/40 bg-[#ff3046]/10 text-red-200">
                              {idea.format}
                            </span>
                          )}
                          <div className="font-semibold text-white">
                            {idea.title}
                          </div>
                          <p className="text-cyan-200/85 text-[11px]">
                            Hook: {idea.hook}
                          </p>
                          <p className="text-zinc-400 text-[11px]">
                            {idea.angle}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Latest Videos */}
                {videos.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-mono text-[11px] uppercase text-zinc-400">
                      Latest Videos ({videos.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {videos.slice(0, 8).map((v) => (
                        <div
                          key={v.videoId}
                          className="rounded-xl border border-zinc-800 bg-black/80 p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-white line-clamp-1">
                              {v.title}
                            </span>
                            {v.isShort && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono border border-[#ff3046]/40 bg-[#ff3046]/10 text-red-200 shrink-0">
                                SHORT
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400">
                            {Number(v.viewCount).toLocaleString()} views ·{" "}
                            {Number(v.likeCount).toLocaleString()} likes ·{" "}
                            {Number(v.commentCount).toLocaleString()} comments
                            {typeof v.engagementRatePct === "number"
                              ? ` · ${v.engagementRatePct}% eng`
                              : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Top Comments + Approval Flow */}
                {comments.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="font-mono text-[11px] uppercase text-[#ff3046] flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" />
                      Top Comments (Approval Required Before Posting)
                    </div>
                    {comments.map((c) => {
                      const posted = postedReplyIds[c.commentId];
                      return (
                        <div
                          key={c.commentId}
                          className="rounded-xl border border-zinc-800 bg-black/80 p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-cyan-200">
                              {c.authorDisplayName}
                            </span>
                            {c.videoTitle && (
                              <span className="font-mono text-[10px] text-zinc-500 truncate max-w-xs">
                                on {c.videoTitle}
                              </span>
                            )}
                          </div>
                          <p className="text-zinc-200">{c.textDisplay}</p>

                          <div className="pt-1 space-y-2">
                            <textarea
                              rows={2}
                              value={draftReplies[c.commentId] ?? ""}
                              onChange={(e) =>
                                setDraftReplies((prev) => ({
                                  ...prev,
                                  [c.commentId]: e.target.value,
                                }))
                              }
                              placeholder="Draft reply (generate with AI or type your own)..."
                              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
                            />
                            <div className="flex items-center justify-end gap-2">
                              {posted ? (
                                <span className="flex items-center gap-1 text-emerald-400 font-mono text-[11px]">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Reply Posted
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    !draftReplies[c.commentId]?.trim() ||
                                    postingReplyId === c.commentId
                                  }
                                  onClick={() =>
                                    void handleApproveAndPostReply(c.commentId)
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-cyan-100 font-mono text-[11px] uppercase cursor-pointer disabled:opacity-40"
                                >
                                  {postingReplyId === c.commentId
                                    ? "Posting..."
                                    : auth.hasYouTubeWrite
                                    ? "Approve & Post Reply"
                                    : "Authorize & Post Reply"}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
