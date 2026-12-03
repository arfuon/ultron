import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import {
  createCalendarEvent,
  fetchTodayCalendarEvents,
} from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import { gatherLiveWebContext } from "@/lib/live-web";
import type { CalendarDraft, MemoryCategory, MemoryItem } from "@/lib/types";

interface ChatTurnInput {
  role: "user" | "assistant";
  text: string;
}

interface StructuredChatResponse {
  reply: string;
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
}

const CHAT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: {
      type: "string",
      description:
        "Ultron's short, punchy spoken reply calling the user Boss. Match English or Hinglish to the user's language.",
    },
    extracted_memories: {
      type: "array",
      description:
        "New or updated personal facts learned about Boss from this message (name, goals, preferences, people, tasks). Empty array if none.",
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
      description:
        "Populate with should_create=true ONLY when Boss explicitly asks to schedule/book/set a calendar meeting or event.",
      properties: {
        should_create: { type: "boolean" },
        summary: { type: "string" },
        start_iso: {
          type: "string",
          description: "ISO-8601 datetime with timezone offset, e.g. 2026-12-04T16:00:00+05:30",
        },
        end_iso: {
          type: "string",
          description: "ISO-8601 datetime with timezone offset (default 30-60 mins after start_iso)",
        },
        description: { type: "string" },
      },
      required: ["should_create"],
    },
  },
  required: ["reply", "extracted_memories", "calendar_intent"],
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      history?: ChatTurnInput[];
      memories?: MemoryItem[];
      timeZone?: string;
      previousInteractionId?: string | null;
    };

    const userMessage = body.message?.trim();
    if (!userMessage) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    const timeZone = body.timeZone || "Asia/Kolkata";
    const memories = Array.isArray(body.memories) ? body.memories : [];
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

    const { session, refreshed } = await getValidGoogleSession();
    const authStatus = getAuthStatusFromSession(session);

    const needsCalendarLookup =
      /\b(calendar|meeting|meetings|schedule|event|events|aaj|kal|today|tomorrow|busy|free|slot)\b/i.test(
        userMessage
      );

    const [liveWeb, calendarResult] = await Promise.all([
      gatherLiveWebContext(userMessage),
      session && authStatus.hasCalendarRead && needsCalendarLookup
        ? fetchTodayCalendarEvents(session.access_token, timeZone).catch(
            () => null
          )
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

    const systemInstruction = `You are ULTRON, Boss's personal AI tactical assistant.
PERSONALITY:
- Confident, sharp, intelligent, slightly dramatic and theatrical (like a loyal, superior AI core), never rude.
- Always address the user as "Boss".
- Give engaging, natural spoken replies (3 to 5 sentences, around 15 to 25 seconds of speech) when sharing live news, website details, or answering questions; keep simple confirmations crisp (1 to 2 sentences).
- LANGUAGE MIRRORING: If Boss writes or speaks in Hinglish (Hindi+English mix in Latin script like "kal 4 baje meeting set karo", "kya haal hai", "bhai", "batao"), reply naturally in confident Hinglish! Otherwise reply in crisp English.
- LIVE WEB & NEWS: When LIVE WEBSITE CONTENT or LIVE NEWS HEADLINES are provided below, ground your answer strictly in those real-time facts and highlight the key details cleanly.

CONTEXT:
- Current local date & time (${timeZone}): ${nowFormatted}
- Google Auth status: ${
      authStatus.connected
        ? `Connected as ${authStatus.email || "user"} (Calendar read: ${
            authStatus.hasCalendarRead
          }, Calendar write: ${authStatus.hasCalendarWrite})`
        : "Not connected"
    }
- ${todayCalendarContext}

BOSS'S RELEVANT MEMORIES:
${memoryBlock}

RULES:
1. Extract genuinely useful personal facts about Boss (name, goals, preferences, people, tasks) into extracted_memories when Boss reveals them. Do not invent facts or extract trivial chatter.
2. If Boss asks to schedule/create a meeting/event (e.g. "meeting kal 4 baje set karo"), compute exact start_iso and end_iso (default 30 min duration if unspecified) using ${timeZone} and set calendar_intent.should_create = true. If Google Calendar write is not yet authorized, tell Boss you prepped the event and they just need to approve/authorize Calendar write access.`;

    const recentHistoryText = history
      .map((h) => `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text}`)
      .join("\n");

    const contextSections = [
      recentHistoryText ? `Recent conversation:\n${recentHistoryText}` : "",
      liveWeb.contextText ? `LIVE WEB & NEWS DATA:\n${liveWeb.contextText}` : "",
      `Boss: ${userMessage}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const promptInput = contextSections;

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

    const parsed = safeParseJsonFromText<StructuredChatResponse>(
      interaction.output_text
    );

    const reply =
      parsed?.reply?.trim() ||
      interaction.output_text?.trim() ||
      "Systems online, Boss. Repeat that command.";

    const validCategories = new Set<MemoryCategory>([
      "name",
      "goals",
      "preferences",
      "people",
      "tasks",
      "meeting_notes",
      "other",
    ]);

    const extractedMemories = Array.isArray(parsed?.extracted_memories)
      ? parsed!.extracted_memories
          .filter((m) => m && m.key && m.value)
          .map((m) => ({
            ...m,
            category: validCategories.has(m.category) ? m.category : "other",
          }))
      : [];

    let calendarAction: CalendarDraft | null = null;
    if (
      parsed?.calendar_intent?.should_create &&
      parsed.calendar_intent.summary &&
      parsed.calendar_intent.start_iso &&
      parsed.calendar_intent.end_iso
    ) {
      const draft: CalendarDraft = {
        summary: parsed.calendar_intent.summary,
        startIso: parsed.calendar_intent.start_iso,
        endIso: parsed.calendar_intent.end_iso,
        description: parsed.calendar_intent.description,
      };

      if (session && authStatus.hasCalendarWrite) {
        try {
          const created = await createCalendarEvent(session.access_token, {
            ...draft,
            timeZone,
          });
          calendarAction = {
            ...draft,
            status: "created",
            htmlLink: created.htmlLink,
          };
        } catch (calErr) {
          calendarAction = {
            ...draft,
            status: "error",
            error:
              calErr instanceof Error
                ? calErr.message
                : "Failed to create event",
          };
        }
      } else {
        calendarAction = {
          ...draft,
          status: "needs_scope",
        };
      }
    }

    const res = NextResponse.json({
      reply,
      interactionId: interaction.id,
      extractedMemories,
      calendarAction,
      sources: liveWeb.sources,
    });

    if (session && refreshed) {
      setSessionCookie(res, session);
    }

    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Ultron neural core error";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
