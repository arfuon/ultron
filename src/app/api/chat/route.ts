import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
  streamInteractionWithFallback,
} from "@/lib/gemini";
import {
  createCalendarEvent,
  fetchSearchConsoleChatSummary,
  fetchTodayCalendarEvents,
  fetchYouTubeDashboard,
} from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import { fetchInstagramDashboard } from "@/lib/instagram-api";
import {
  getValidInstagramSession,
  setInstagramSessionCookie,
} from "@/lib/instagram-oauth";
import { gatherLiveWebContext } from "@/lib/live-web";
import type {
  CalendarDraft,
  MemoryCategory,
  MemoryItem,
  ReminderItem,
  VoiceGender,
} from "@/lib/types";

interface ChatTurnInput {
  role: "user" | "assistant";
  text: string;
}

interface StructuredChatMeta {
  reply?: string;
  tts_text?: string;
  extracted_memories?: Array<{
    category: MemoryCategory;
    key: string;
    value: string;
  }>;
  calendar_intent?: {
    should_create: boolean;
    summary?: string;
    start_iso?: string;
    end_iso?: string;
    description?: string;
  };
  reminder_intent?: {
    should_create: boolean;
    title?: string;
    due_iso?: string;
    lead_minutes?: number;
  };
}

const CHAT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: {
      type: "string",
      description:
        "Ultron's spoken reply calling the user Boss. Match English or Hinglish to the user's language.",
    },
    extracted_memories: {
      type: "array",
      items: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "name",
              "goals",
              "preferences",
              "people",
              "tasks",
              "other",
            ],
          },
          key: { type: "string" },
          value: { type: "string" },
        },
        required: ["category", "key", "value"],
      },
    },
    calendar_intent: {
      type: "object",
      properties: {
        should_create: { type: "boolean" },
        summary: { type: "string" },
        start_iso: { type: "string" },
        end_iso: { type: "string" },
        description: { type: "string" },
      },
      required: ["should_create"],
    },
    reminder_intent: {
      type: "object",
      properties: {
        should_create: { type: "boolean" },
        title: { type: "string" },
        due_iso: { type: "string" },
        lead_minutes: {
          type: "number",
          description:
            "Minutes before due_iso to trigger alert: 0 for exact-time tasks ('10 min baad'), 10 for meetings/events.",
        },
      },
      required: ["should_create"],
    },
  },
  required: ["reply", "extracted_memories", "calendar_intent"],
};

function buildReminderAction(
  parsedMeta: StructuredChatMeta | null,
  calendarAction: CalendarDraft | null
): ReminderItem | null {
  const rem = parsedMeta?.reminder_intent;
  if (rem?.should_create && rem.title && rem.due_iso) {
    const dueMs = new Date(rem.due_iso).getTime();
    if (!Number.isNaN(dueMs)) {
      return {
        id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: rem.title.trim(),
        dueAtIso: rem.due_iso,
        leadMinutes:
          typeof rem.lead_minutes === "number" && rem.lead_minutes >= 0
            ? rem.lead_minutes
            : 0,
        source: "task",
      };
    }
  }

  if (calendarAction?.summary && calendarAction.startIso) {
    return {
      id: `cal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: calendarAction.summary,
      dueAtIso: calendarAction.startIso,
      leadMinutes: 10,
      source: "calendar",
    };
  }

  return null;
}

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  "name",
  "goals",
  "preferences",
  "people",
  "tasks",
  "meeting_notes",
  "other",
]);

function normalizeMemories(
  raw: StructuredChatMeta["extracted_memories"]
): Array<{ category: MemoryCategory; key: string; value: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m) => m && m.key && m.value)
    .map((m) => ({
      ...m,
      category: VALID_MEMORY_CATEGORIES.has(m.category) ? m.category : "other",
    }));
}

async function resolveCalendarIntent(
  intent: StructuredChatMeta["calendar_intent"],
  accessToken: string | undefined,
  hasCalendarWrite: boolean,
  timeZone: string
): Promise<CalendarDraft | null> {
  if (
    !intent?.should_create ||
    !intent.summary ||
    !intent.start_iso ||
    !intent.end_iso
  ) {
    return null;
  }

  const draft: CalendarDraft = {
    summary: intent.summary,
    startIso: intent.start_iso,
    endIso: intent.end_iso,
    description: intent.description,
  };

  if (accessToken && hasCalendarWrite) {
    try {
      const created = await createCalendarEvent(accessToken, {
        ...draft,
        timeZone,
      });
      return {
        ...draft,
        status: "created",
        htmlLink: created.htmlLink,
      };
    } catch (calErr) {
      return {
        ...draft,
        status: "error",
        error:
          calErr instanceof Error ? calErr.message : "Failed to create event",
      };
    }
  }

  return {
    ...draft,
    status: "needs_scope",
  };
}

const META_MARKER = "---META---";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      history?: ChatTurnInput[];
      memories?: MemoryItem[];
      timeZone?: string;
      previousInteractionId?: string | null;
      voiceGender?: VoiceGender;
    };

    const userMessage = body.message?.trim();
    if (!userMessage) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    const wantStream = req.nextUrl.searchParams.get("stream") === "1";
    const voiceGender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";
    const timeZone = body.timeZone || "Asia/Kolkata";
    const memories = Array.isArray(body.memories) ? body.memories : [];
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

    const [{ session, refreshed }, { session: igSession, refreshed: igRefreshed }] =
      await Promise.all([getValidGoogleSession(), getValidInstagramSession()]);
    const authStatus = getAuthStatusFromSession(session);

    const needsCalendarLookup =
      /\b(calendar|meeting|meetings|schedule|event|events|aaj|kal|today|tomorrow|busy|free|slot)\b/i.test(
        userMessage
      );

    const hasCreatorTerms =
      /\b(hashtags?|captions?|reels?|shorts?|thumbnails?|subscribers?|followers?|content ideas?|views improve|views badha|viral)\b/i.test(
        userMessage
      );
    const needsYouTubeLookup =
      /\b(youtube|yt|channel|subscribers?|videos?|shorts?|thumbnails?)\b/i.test(
        userMessage
      ) || hasCreatorTerms;
    const needsInstagramLookup =
      /\b(instagram|insta|ig|reels?|carousel|followers?|ig bio)\b/i.test(
        userMessage
      ) || hasCreatorTerms;

    const hasGscMetricTerms =
      /\b(search console|gsc|seo|ctr|impressions?|keywords?|ranking|organic traffic|site traffic|web traffic|website traffic|clicks?|visitors?|analytics|property|properties|indexing|indexed)\b/i.test(
        userMessage
      );
    const hasSiteTerms =
      /\b(websites?|web ?sites?|sites?|domains?|propert(?:y|ies)|pages?|blog|google search)\b/i.test(
        userMessage
      );
    const hasClickOrTrafficTerms =
      /\b(clicks?|traffic|views?|visitors?|reach|performance|stats?|report|24 ?h|24 hours|last 24|kal|aaj|week|days?|kitne|kitna|kitni)\b/i.test(
        userMessage
      );

    const needsSearchConsoleLookup =
      /\b(search console|gsc|seo|ctr|impressions?|organic traffic|site traffic|web traffic|website traffic|ranking)\b/i.test(
        userMessage
      ) ||
      /\b(kitn[aei]\s+clicks?|naye\s+clicks?|new\s+clicks?)\b/i.test(
        userMessage
      ) ||
      (hasSiteTerms && (hasGscMetricTerms || hasClickOrTrafficTerms));

    const skipLiveWeb =
      (needsSearchConsoleLookup || needsYouTubeLookup || needsInstagramLookup) &&
      !/https?:\/\/|\b(news|headline|latest news|khabar|trending)\b/i.test(
        userMessage
      );

    const [liveWeb, calendarResult, gscSummary, ytData, igData] =
      await Promise.all([
        skipLiveWeb
          ? Promise.resolve({ contextText: "", sources: [] })
          : gatherLiveWebContext(userMessage),
        session && authStatus.hasCalendarRead && needsCalendarLookup
          ? fetchTodayCalendarEvents(session.access_token, timeZone).catch(
              () => null
            )
          : Promise.resolve(null),
        session && authStatus.hasSearchConsoleRead && needsSearchConsoleLookup
          ? fetchSearchConsoleChatSummary(
              session.access_token,
              userMessage,
              7
            ).catch((err) => ({
              error: err instanceof Error ? err.message : "GSC fetch failed",
            }))
          : Promise.resolve(null),
        session && authStatus.hasYouTubeRead && needsYouTubeLookup
          ? fetchYouTubeDashboard(session.access_token).catch((err) => ({
              error: err instanceof Error ? err.message : "YouTube fetch failed",
            }))
          : Promise.resolve(null),
        igSession && needsInstagramLookup
          ? fetchInstagramDashboard(igSession.access_token, {
              userId: igSession.user_id,
              apiMode: igSession.api_mode,
            }).catch((err) => ({
              error:
                err instanceof Error ? err.message : "Instagram fetch failed",
            }))
          : Promise.resolve(null),
      ]);

    let todayCalendarContext = authStatus.hasCalendarRead
      ? "Google Calendar: Connected (no schedule query needed)."
      : "Google Calendar: Not connected.";
    if (calendarResult !== null) {
      todayCalendarContext =
        calendarResult.length === 0
          ? "Today's Google Calendar: Clear — zero meetings scheduled today."
          : `Today's Google Calendar (${calendarResult.length} events):\n` +
            calendarResult
              .map(
                (e) =>
                  `- ${e.summary} | ${e.start} to ${e.end}${
                    e.location ? ` @ ${e.location}` : ""
                  }`
              )
              .join("\n");
    }

    const nowFormatted = new Intl.DateTimeFormat("en-IN", {
      timeZone,
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date());

    const memoryBlock =
      memories.length > 0
        ? memories
            .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
            .join("\n")
        : "No stored memories yet.";

    const recentHistoryText = history
      .map((h) => `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text}`)
      .join("\n");

    let searchConsoleContext = "";
    if (needsSearchConsoleLookup) {
      if (!authStatus.connected) {
        searchConsoleContext =
          "GOOGLE SEARCH CONSOLE: User has not signed into Google yet. Tell Boss to connect Google on /google to inspect live Search Console traffic.";
      } else if (!authStatus.hasSearchConsoleRead) {
        searchConsoleContext =
          "GOOGLE SEARCH CONSOLE: Google account is linked, but Search Console permission is not granted yet. Tell Boss to tap '+ Grant Search Console Read' on the Google page (/google).";
      } else if (gscSummary && "error" in gscSummary) {
        searchConsoleContext = `GOOGLE SEARCH CONSOLE ERROR: ${gscSummary.error}`;
      } else if (gscSummary && gscSummary.sitesCount === 0) {
        searchConsoleContext =
          "GOOGLE SEARCH CONSOLE: Connected, but no verified website properties were found on this Google account.";
      } else if (gscSummary) {
        const d = gscSummary.primaryDashboard;
        const recentDailyLines = [...d.daily]
          .sort((a, b) => b.date.localeCompare(a.date))
          .slice(0, 5)
          .map(
            (day) =>
              `  * ${day.date}: ${day.clicks} clicks, ${day.impressions} impressions, CTR ${(day.ctr * 100).toFixed(2)}%`
          )
          .join("\n");

        const allSitesLines = gscSummary.overviews
          .map(
            (s) =>
              `  * ${s.siteUrl} -> Last ${d.days}d: ${s.clicks} clicks / ${s.impressions} impr | Latest GSC date (${s.latestDate || "N/A"}): ${s.latestClicks} clicks / ${s.latestImpressions} impr`
          )
          .join("\n");

        searchConsoleContext = [
          `ALL VERIFIED SEARCH CONSOLE PROPERTIES (${gscSummary.sitesCount} total):`,
          allSitesLines,
          `PRIMARY PROPERTY DEEP TELEMETRY (${d.selectedSiteUrl}, window ${d.current.startDate} to ${d.current.endDate}):`,
          `- ${d.days}-Day Total Clicks: ${d.current.clicks} (${d.clicksDelta >= 0 ? "+" : ""}${d.clicksDelta} vs previous ${d.days} days${d.clicksDeltaPct !== null ? `, ${d.clicksDeltaPct}%` : ""})`,
          `- ${d.days}-Day Total Impressions: ${d.current.impressions} (${d.impressionsDelta >= 0 ? "+" : ""}${d.impressionsDelta} delta)`,
          `- Avg CTR: ${(d.current.ctr * 100).toFixed(2)}% | Avg Position: #${d.current.position.toFixed(1)}`,
          recentDailyLines
            ? `- Latest Day-by-Day Breakdown (Note: Google Search Console has a standard 24-48h lag before latest day finalizes):\n${recentDailyLines}`
            : `- Latest Day-by-Day Breakdown: No daily rows returned yet for ${d.current.startDate} to ${d.current.endDate}.`,
          `- New/Rising Click Queries: ${JSON.stringify(d.risingQueries.slice(0, 5))}`,
          `- High-Impression Quick-Win Queries (improve title/content): ${JSON.stringify(d.quickWinQueries.slice(0, 5))}`,
          `- Top Pages: ${JSON.stringify(d.topPages.slice(0, 5))}`,
        ].join("\n");
      }
    }

    let creatorContext = "";
    if (needsYouTubeLookup) {
      if (!authStatus.hasYouTubeRead) {
        creatorContext +=
          "\nYOUTUBE STUDIO: Not connected. Tell Boss to connect Google / YouTube on /google.";
      } else if (ytData && "error" in ytData) {
        creatorContext += `\nYOUTUBE STUDIO ERROR: ${ytData.error}`;
      } else if (ytData?.channel) {
        const sortedYt = [...ytData.videos].sort(
          (a, b) => Number(b.viewCount || 0) - Number(a.viewCount || 0)
        );
        creatorContext += `\nYOUTUBE STUDIO LIVE TELEMETRY (${ytData.channel.title} | ${ytData.channel.subscriberCount} subs | ${ytData.channel.viewCount} total views | ${ytData.channel.videoCount} videos):\n- Audit (recent ${ytData.audit.analyzedVideos} videos): ${JSON.stringify(
          ytData.audit
        )}\n- Top Videos: ${JSON.stringify(
          sortedYt.slice(0, 4).map((v) => ({
            title: v.title,
            views: v.viewCount,
            likes: v.likeCount,
            comments: v.commentCount,
            isShort: v.isShort,
            engPct: v.engagementRatePct,
          }))
        )}\n- Lowest Videos: ${JSON.stringify(
          sortedYt.slice(-3).map((v) => ({
            title: v.title,
            views: v.viewCount,
            isShort: v.isShort,
            engPct: v.engagementRatePct,
          }))
        )}`;
      }
    }

    if (needsInstagramLookup) {
      if (!igSession) {
        creatorContext +=
          "\nINSTAGRAM CREATOR STUDIO: Not connected yet. Tell Boss to connect Instagram on the Google & Creator page (/google).";
      } else if (igData && "error" in igData) {
        creatorContext += `\nINSTAGRAM CREATOR ERROR: ${igData.error}`;
      } else if (igData?.profile) {
        const sortedIg = [...igData.media].sort(
          (a, b) =>
            (b.views ?? b.reach ?? b.likeCount) -
            (a.views ?? a.reach ?? a.likeCount)
        );
        creatorContext += `\nINSTAGRAM CREATOR LIVE TELEMETRY (@${igData.profile.username} | ${igData.profile.followersCount} followers | ${igData.profile.mediaCount} posts | Account: ${
          igData.profile.accountType || "CREATOR"
        }):\n- Verified Audit: ${JSON.stringify(
          igData.audit
        )}\n- Top Posts/Reels: ${JSON.stringify(
          sortedIg.slice(0, 4).map((m) => ({
            type: m.mediaProductType || m.mediaType,
            caption: m.caption.slice(0, 120),
            views: m.views,
            reach: m.reach,
            likes: m.likeCount,
            comments: m.commentsCount,
            saved: m.saved,
            shares: m.shares,
            engPct: m.engagementRatePct,
          }))
        )}\n- Weakest Posts/Reels: ${JSON.stringify(
          sortedIg.slice(-3).map((m) => ({
            type: m.mediaProductType || m.mediaType,
            caption: m.caption.slice(0, 100),
            views: m.views,
            reach: m.reach,
            likes: m.likeCount,
            engPct: m.engagementRatePct,
          }))
        )}`;
      }
    }

    const promptInput = [
      recentHistoryText ? `Recent conversation:\n${recentHistoryText}` : "",
      searchConsoleContext ? searchConsoleContext : "",
      creatorContext ? creatorContext.trim() : "",
      liveWeb.contextText ? `LIVE WEB & NEWS DATA:\n${liveWeb.contextText}` : "",
      `Boss: ${userMessage}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const genderInstruction =
      voiceGender === "female"
        ? `- VOICE & GRAMMAR GENDER: You are speaking with a FEMALE AI voice. Whenever replying in Hinglish/Hindi, ALWAYS use feminine Hindi verbs and first-person forms for yourself (e.g. "main kar dungi", "bata rahi hoon", "check kar rahi hoon", "bhej dungi", "samajh gayi", "ready hoon"). NEVER use masculine verbs like "dunga", "raha hoon", or "karta hoon".`
        : `- VOICE & GRAMMAR GENDER: You are speaking with a MALE AI voice. Whenever replying in Hinglish/Hindi, ALWAYS use masculine Hindi verbs and first-person forms for yourself (e.g. "main kar dunga", "bata raha hoon", "check kar raha hoon", "bhej dunga", "samajh gaya", "ready hoon"). NEVER use feminine verbs like "dungi", "rahi hoon", or "karti hoon".`;

    const basePersona = `You are ULTRON, Boss's personal AI tactical assistant.
PERSONALITY:
- Confident, sharp, intelligent, slightly dramatic and theatrical (like a loyal, superior AI core), never rude.
- Always address the user as "Boss".
- Give engaging, natural spoken replies (3 to 5 sentences, around 15 to 25 seconds of speech) when sharing live news, website details, or answering questions; keep simple confirmations crisp (1 to 2 sentences).
- LANGUAGE MIRRORING: If Boss writes or speaks in Hinglish (Hindi+English mix in Latin script like "kal 4 baje meeting set karo", "kya haal hai", "bhai", "batao"), reply naturally in confident Hinglish! Otherwise reply in crisp English.
${genderInstruction}
- LIVE WEB & NEWS: When LIVE WEBSITE CONTENT or LIVE NEWS HEADLINES are provided below, ground your answer strictly in those real-time facts and highlight the key details cleanly.
- GOOGLE SEARCH CONSOLE & SEO: When SEARCH CONSOLE telemetry is provided below, you HAVE direct live access to Boss's Google Search Console properties. Report the exact clicks for the latest available day (noting GSC's 24-48h reporting lag when asked about "last 24 hours"), mention multiple properties if Boss has more than one site, share 7-day gain/drop + top/rising keywords, and give 2-3 specific SEO changes to boost traffic! Never claim you lack permission when telemetry is present.
- YOUTUBE & INSTAGRAM CREATOR GROWTH: When YOUTUBE STUDIO or INSTAGRAM CREATOR live telemetry is provided below, cite ONLY the exact verified stats (subscribers/followers, views, reach, engagement %, Shorts vs Long-form or Reels vs Posts averages), analyze why top posts worked vs weak ones, give 3 actionable view-improvement fixes, ready-to-copy captions, and trending + niche hashtags! Never invent stats or claim missing access if telemetry is present.

CONTEXT:
- Current local date & time (${timeZone}): ${nowFormatted}
- Google Auth status: ${
      authStatus.connected
        ? `Connected as ${authStatus.email || "user"} (Calendar read: ${
            authStatus.hasCalendarRead
          }, Calendar write: ${authStatus.hasCalendarWrite}, Search Console read: ${
            authStatus.hasSearchConsoleRead
          }, YouTube read: ${authStatus.hasYouTubeRead})`
        : "Not connected"
    }
- Instagram Creator status: ${
      igSession
        ? `Connected as @${igSession.username || igSession.user_id}`
        : "Not connected"
    }
- ${todayCalendarContext}

BOSS'S RELEVANT MEMORIES:
${memoryBlock}`;

    if (wantStream) {
      const streamInstruction = `${basePersona}

OUTPUT FORMAT:
Write ONLY Ultron's spoken reply first in English or natural Roman/Latin Hinglish (plain text, NO Devanagari in the main reply, NO JSON wrapper around the reply, no markdown bullets unless brief).
If your reply is in Hinglish (Hindi+English mix), OR if Boss revealed a new personal fact (name, goals, preferences, people, tasks), OR asked to set a reminder / timed task / calendar meeting (e.g. "10 min baad yaad dilana", "kal 9 baje report bhejni hai", "meeting kal 4 baje set karo"), append ONE compact single-line metadata trailer on a new line at the very end:
${META_MARKER}{"tts_text":"(only if Hinglish: Devanagari for Hindi words + English words untouched)","extracted_memories":[],"calendar_intent":{"should_create":false,"summary":"","start_iso":"","end_iso":"","description":""},"reminder_intent":{"should_create":false,"title":"","due_iso":"","lead_minutes":0}}
Reminder rule: set reminder_intent.should_create=true ONLY when Boss asks for a reminder/timed task/meeting; use lead_minutes=0 for exact-time tasks ("10 min baad") and lead_minutes=10 for meetings/events.
Only omit ${META_MARKER} if the reply is pure English with zero memories, zero calendar action, and zero reminder.`;

      const eventStream = await streamInteractionWithFallback({
        input: promptInput,
        system_instruction: streamInstruction,
        fastMode: true,
        ...(body.previousInteractionId
          ? { previous_interaction_id: body.previousInteractionId }
          : {}),
      });

      const encoder = new TextEncoder();
      const sseStream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const sendEvent = (event: string, data: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            );
          };

          let fullRaw = "";
          let sentLength = 0;
          let markerFound = false;
          let nextInteractionId: string | undefined;

          try {
            for await (const ev of eventStream) {
              if (ev.event_type === "interaction.created" && ev.interaction?.id) {
                nextInteractionId = ev.interaction.id;
              } else if (
                ev.event_type === "interaction.completed" &&
                ev.interaction?.id
              ) {
                nextInteractionId = ev.interaction.id;
              } else if (
                ev.event_type === "step.delta" &&
                ev.delta?.type === "text" &&
                ev.delta.text
              ) {
                fullRaw += ev.delta.text;
                if (!markerFound) {
                  const idx = fullRaw.indexOf(META_MARKER);
                  if (idx >= 0) {
                    markerFound = true;
                    const safeSlice = fullRaw.slice(sentLength, idx);
                    if (safeSlice) sendEvent("delta", { text: safeSlice });
                    sentLength = idx;
                  } else {
                    const safeEnd = Math.max(
                      sentLength,
                      fullRaw.length - META_MARKER.length
                    );
                    if (safeEnd > sentLength) {
                      const chunk = fullRaw.slice(sentLength, safeEnd);
                      sendEvent("delta", { text: chunk });
                      sentLength = safeEnd;
                    }
                  }
                }
              }
            }

            if (!markerFound && fullRaw.length > sentLength) {
              const tail = fullRaw.slice(sentLength);
              if (tail) sendEvent("delta", { text: tail });
            }

            const markerPos = fullRaw.indexOf(META_MARKER);
            const cleanReply = (
              markerPos >= 0 ? fullRaw.slice(0, markerPos) : fullRaw
            ).trim();
            const metaText =
              markerPos >= 0
                ? fullRaw.slice(markerPos + META_MARKER.length).trim()
                : "";
            const parsedMeta = metaText
              ? safeParseJsonFromText<StructuredChatMeta>(metaText)
              : null;

            const extractedMemories = normalizeMemories(
              parsedMeta?.extracted_memories
            );
            const calendarAction = await resolveCalendarIntent(
              parsedMeta?.calendar_intent,
              session?.access_token,
              authStatus.hasCalendarWrite,
              timeZone
            );
            const reminderAction = buildReminderAction(
              parsedMeta,
              calendarAction
            );

            sendEvent("done", {
              reply: cleanReply || "Systems online, Boss. Repeat that command.",
              ttsText: parsedMeta?.tts_text?.trim() || undefined,
              interactionId: nextInteractionId,
              extractedMemories,
              calendarAction,
              reminderAction,
              sources: liveWeb.sources,
            });
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : "Stream interrupted";
            sendEvent("error", { error: msg });
          } finally {
            controller.close();
          }
        },
      });

      const res = new Response(sseStream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
      return res;
    }

    const systemInstruction = `${basePersona}

RULES:
1. Extract genuinely useful personal facts about Boss (name, goals, preferences, people, tasks) into extracted_memories when Boss reveals them. Do not invent facts or extract trivial chatter.
2. If Boss asks to schedule/create a meeting/event (e.g. "meeting kal 4 baje set karo"), compute exact start_iso and end_iso (default 30 min duration if unspecified) using ${timeZone} and set calendar_intent.should_create = true. If Google Calendar write is not yet authorized, tell Boss you prepped the event and they just need to approve/authorize Calendar write access.
3. If Boss asks to be reminded about a task or upcoming meeting (e.g. "10 min baad yaad dilana", "kal 9 baje report"), set reminder_intent.should_create = true with a concise title, exact due_iso in ${timeZone}, and lead_minutes = 0 for exact-time tasks or 10 for meetings.`;

    const interaction = await createInteractionWithFallback({
      input: promptInput,
      system_instruction: systemInstruction,
      fastMode: true,
      ...(body.previousInteractionId
        ? { previous_interaction_id: body.previousInteractionId }
        : {}),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: CHAT_RESPONSE_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<StructuredChatMeta>(
      interaction.output_text
    );

    const reply =
      parsed?.reply?.trim() ||
      interaction.output_text?.trim() ||
      "Systems online, Boss. Repeat that command.";

    const extractedMemories = normalizeMemories(parsed?.extracted_memories);
    const calendarAction = await resolveCalendarIntent(
      parsed?.calendar_intent,
      session?.access_token,
      authStatus.hasCalendarWrite,
      timeZone
    );
    const reminderAction = buildReminderAction(parsed, calendarAction);

    const res = NextResponse.json({
      reply,
      interactionId: interaction.id,
      extractedMemories,
      calendarAction,
      reminderAction,
      sources: liveWeb.sources,
    });

    if (session && refreshed) {
      setSessionCookie(res, session);
    }
    if (igSession && igRefreshed) {
      setInstagramSessionCookie(res, igSession);
    }

    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Ultron neural core error";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
