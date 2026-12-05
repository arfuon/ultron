import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  extractGroundingSources,
  safeParseJsonFromText,
} from "@/lib/gemini";
import {
  fetchTodayCalendarEvents,
  fetchYouTubeDashboard,
} from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import { fetchGoogleNewsRss } from "@/lib/live-web";
import type {
  CalendarEventItem,
  GroundingSource,
  MemoryItem,
  VoiceGender,
  YouTubeChannelStats,
} from "@/lib/types";

const DISCLAIMER = "General info, not investment advice";

interface StructuredBrief {
  calendarSummary: string;
  youtubeSummary: string;
  marketBrief: string;
  fullSpokenBrief: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      watchlist?: string[];
      memories?: MemoryItem[];
      timeZone?: string;
      voiceGender?: VoiceGender;
    };

    const voiceGender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";
    const timeZone = body.timeZone || "Asia/Kolkata";
    const watchlist =
      Array.isArray(body.watchlist) && body.watchlist.length > 0
        ? body.watchlist
        : ["RELIANCE", "TCS", "HDFCBANK", "NVDA", "AAPL"];
    const memories = Array.isArray(body.memories) ? body.memories : [];

    const { session, refreshed } = await getValidGoogleSession();
    const authStatus = getAuthStatusFromSession(session);

    const newsQuery = `${watchlist.slice(0, 5).join(" OR ")} stock market news`;

    const [calendarEvents, ytData, rssHeadlines] = await Promise.all([
      session && authStatus.hasCalendarRead
        ? fetchTodayCalendarEvents(session.access_token, timeZone).catch(
            () => [] as CalendarEventItem[]
          )
        : Promise.resolve([] as CalendarEventItem[]),
      session && authStatus.hasYouTubeRead
        ? fetchYouTubeDashboard(session.access_token).catch(() => null)
        : Promise.resolve(null),
      fetchGoogleNewsRss(newsQuery, 8),
    ]);

    const youtubeStats: YouTubeChannelStats | null = ytData?.channel || null;

    const nowFormatted = new Intl.DateTimeFormat("en-IN", {
      timeZone,
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date());

    const liveNewsBlock =
      rssHeadlines.length > 0
        ? rssHeadlines
            .map(
              (n, i) =>
                `${i + 1}. ${n.title} (${n.source}${
                  n.pubDate ? `, ${n.pubDate}` : ""
                })`
            )
            .join("\n")
        : "No RSS headlines fetched.";

    const prompt = `Prepare Boss's Morning Brief before market opens.
Current Date/Time (${timeZone}): ${nowFormatted}

1. CALENDAR DATA:
${
  authStatus.hasCalendarRead
    ? calendarEvents.length > 0
      ? JSON.stringify(calendarEvents)
      : "No meetings scheduled today."
    : "Google Calendar not connected yet."
}

2. YOUTUBE CHANNEL DATA:
${
  authStatus.hasYouTubeRead && youtubeStats
    ? JSON.stringify(youtubeStats)
    : "YouTube not connected yet."
}

3. STOCK WATCHLIST:
${watchlist.join(", ")}

4. LIVE MARKET & WATCHLIST HEADLINES:
${liveNewsBlock}

5. RELEVANT BOSS MEMORIES:
${
  memories
    .slice(0, 10)
    .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
    .join("\n") || "None"
}

Combine the live headlines above (and Google Search if available) to summarize market cues and recent news for ${watchlist.join(", ")}.
Return ONLY valid JSON matching this exact structure (no markdown fences):
{
  "calendarSummary": "Concise 1-2 sentence summary of today's meetings.",
  "youtubeSummary": "Concise 1-2 sentence summary of YouTube channel numbers (or note if disconnected).",
  "marketBrief": "Crisp bulleted or short paragraph brief covering the watchlist stocks and live news cues. End with: General info, not investment advice.",
  "fullSpokenBrief": "A rich 5-7 sentence spoken Morning Brief addressing Boss directly in Ultron's voice, covering calendar, YouTube numbers, watchlist headlines, and ending with: General info, not investment advice."
}`;

    const genderNote =
      voiceGender === "female"
        ? "You are speaking as a female AI voice persona; if using any Hindi/Hinglish phrases, use feminine verbs (e.g. bata rahi hoon, kar dungi)."
        : "You are speaking as a male AI voice persona; if using any Hindi/Hinglish phrases, use masculine verbs (e.g. bata raha hoon, kar dunga).";

    const sysInstruction = `You are ULTRON delivering Boss's pre-market Morning Brief. Be sharp, engaging, accurate with live news facts, ${genderNote} ALWAYS include the exact phrase "${DISCLAIMER}" in both marketBrief and fullSpokenBrief.`;

    let interaction;
    let searchFallbackNote = "";
    try {
      interaction = await createInteractionWithFallback({
        input: prompt,
        tools: [{ type: "google_search" }],
        system_instruction: sysInstruction,
      });
    } catch {
      searchFallbackNote =
        rssHeadlines.length > 0
          ? ""
          : " (Note: Live search quota unavailable on current API tier.)";
      interaction = await createInteractionWithFallback({
        input: prompt,
        system_instruction: sysInstruction,
      });
    }

    const modelSources = extractGroundingSources(interaction);
    const rssSources: GroundingSource[] = rssHeadlines.slice(0, 6).map((n) => ({
      title: `${n.source}: ${n.title}`,
      url: n.link,
    }));
    const seenUrls = new Set<string>();
    const sources: GroundingSource[] = [...modelSources, ...rssSources].filter(
      (s) => {
        if (!s.url || seenUrls.has(s.url)) return false;
        seenUrls.add(s.url);
        return true;
      }
    );
    const parsed = safeParseJsonFromText<StructuredBrief>(
      interaction.output_text
    );

    const ensureDisclaimer = (txt: string) =>
      txt.toLowerCase().includes("not investment advice")
        ? txt
        : `${txt}\n\n${DISCLAIMER}.`;

    const calendarSummary =
      parsed?.calendarSummary ||
      (authStatus.hasCalendarRead
        ? calendarEvents.length > 0
          ? `${calendarEvents.length} meeting(s) on your radar today, Boss.`
          : "Your calendar is completely clear today, Boss."
        : "Google Calendar isn't linked yet, Boss.");

    const youtubeSummary =
      parsed?.youtubeSummary ||
      (youtubeStats
        ? `${youtubeStats.title}: ${youtubeStats.subscriberCount} subscribers, ${youtubeStats.viewCount} total views across ${youtubeStats.videoCount} videos.`
        : "YouTube channel isn't linked yet, Boss.");

    const marketBrief =
      ensureDisclaimer(
        parsed?.marketBrief ||
          interaction.output_text ||
          "Unable to parse market brief."
      ) + searchFallbackNote;

    const fullSpokenBrief = ensureDisclaimer(
      parsed?.fullSpokenBrief ||
        `Good morning, Boss. ${calendarSummary} ${youtubeSummary} ${marketBrief}`
    );

    const res = NextResponse.json({
      generatedAt: new Date().toISOString(),
      disclaimer: DISCLAIMER,
      calendarSummary,
      youtubeSummary,
      marketBrief,
      fullSpokenBrief,
      sources,
      calendarEvents,
      youtubeStats,
      watchlist,
    });

    if (session && refreshed) {
      setSessionCookie(res, session);
    }

    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate Morning Brief";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
