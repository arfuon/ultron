import { NextRequest, NextResponse } from "next/server";
import {
  fetchTechnoWizContext,
  needsTechnoWizContext,
} from "@/lib/business-context";
import { sanitizeFilename, signDocumentSpec } from "@/lib/doc-gen";
import {
  createInteractionWithFallback,
  extractGroundingSources,
  safeParseJsonFromText,
  streamInteractionWithFallback,
  type UltronContentPart,
} from "@/lib/gemini";
import {
  createCalendarEvent,
  fetchFirstVideoInPlaylist,
  fetchSearchConsoleChatSummary,
  fetchTodayCalendarEvents,
  fetchYouTubeDashboard,
  fetchYouTubeTrendingMusicIndia,
  fetchYouTubeUserMusicContext,
  resolvePublicYouTubeVideoId,
  searchYouTubePlayableTrack,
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
import {
  fetchIndiaMusicCharts,
  gatherLiveWebContext,
  isTrendingIntent,
  needsLiveWebSearch,
  searchItunesRecentTracks,
} from "@/lib/live-web";
import { DEFAULT_MUSIC_TASTE_SEEDS } from "@/lib/memory";
import { extractOfficeAttachmentDetails } from "@/lib/office-extract";
import { embedSingleQuery } from "@/lib/rag-server";
import {
  rankChatRagHits,
  rankMemoriesHybrid,
  rankRagHits,
} from "@/lib/rag-store";
import {
  buildPg13Refusal,
  isExplicitOrAdultQuery,
  PG13_SYSTEM_RULE,
  sanitizePg13Text,
} from "@/lib/pg13";
import type {
  ActiveWebSession,
  AndroidControlSpec,
  AndroidScreenSnapshot,
  CalendarDraft,
  ChatAttachment,
  DeviceActionSpec,
  DeviceActionType,
  DocumentDraftSpec,
  DocumentFormat,
  GroundingSource,
  MediaHistoryItem,
  MemoryCategory,
  MemoryItem,
  MusicTasteMutation,
  MusicTasteSeed,
  PcControlSpec,
  PcScreenSnapshot,
  ReminderItem,
  UiDesignSpec,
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
  document_intent?: {
    should_create: boolean;
    format?: DocumentFormat;
    filename?: string;
    title?: string;
    subtitle?: string;
    sections?: Array<{
      heading?: string;
      body?: string;
      bullets?: string[];
      table?: { headers: string[]; rows: string[][] };
      callout?: string;
    }>;
  };
  ui_design_intent?: {
    should_create: boolean;
    title?: string;
    summary?: string;
    viewport?: "mobile" | "desktop";
    html_code?: string;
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
    document_intent: {
      type: "object",
      properties: {
        should_create: { type: "boolean" },
        format: { type: "string", enum: ["pdf", "docx", "pptx"] },
        filename: { type: "string" },
        title: { type: "string" },
        subtitle: { type: "string" },
        sections: {
          type: "array",
          items: {
            type: "object",
            properties: {
              heading: { type: "string" },
              body: { type: "string" },
              bullets: { type: "array", items: { type: "string" } },
              callout: { type: "string" },
            },
          },
        },
      },
      required: ["should_create"],
    },
    ui_design_intent: {
      type: "object",
      properties: {
        should_create: { type: "boolean" },
        title: { type: "string" },
        summary: { type: "string" },
        viewport: { type: "string", enum: ["mobile", "desktop"] },
        html_code: { type: "string" },
      },
      required: ["should_create"],
    },
  },
  required: ["reply", "extracted_memories", "calendar_intent"],
};

function buildDocumentAction(
  parsedMeta: StructuredChatMeta | null
): DocumentDraftSpec | null {
  const doc = parsedMeta?.document_intent;
  if (
    !doc?.should_create ||
    !doc.title ||
    !Array.isArray(doc.sections) ||
    doc.sections.length === 0
  ) {
    return null;
  }

  const format: DocumentFormat =
    doc.format === "docx" || doc.format === "pptx" ? doc.format : "pdf";
  const filename = sanitizeFilename(doc.filename || doc.title, format);
  const spec: DocumentDraftSpec = {
    format,
    filename,
    title: doc.title.trim(),
    subtitle: doc.subtitle?.trim() || undefined,
    author: "TechnoWiz / ULTRON AI",
    sections: doc.sections
      .filter(
        (s) =>
          s &&
          (s.heading ||
            s.body ||
            (s.bullets && s.bullets.length > 0) ||
            (s.table?.headers?.length && s.table?.rows?.length))
      )
      .slice(0, 45),
  };

  if (spec.sections.length === 0) return null;
  spec.downloadToken = signDocumentSpec(spec);
  return spec;
}

function buildUiDesignAction(
  parsedMeta: StructuredChatMeta | null
): UiDesignSpec | null {
  const ui = parsedMeta?.ui_design_intent;
  if (!ui?.should_create || !ui.html_code || ui.html_code.trim().length < 40) {
    return null;
  }
  return {
    title: ui.title?.trim() || "Client UI/UX Prototype",
    summary:
      ui.summary?.trim() || "Responsive high-conversion UI/UX prototype by ULTRON.",
    viewport: ui.viewport === "mobile" ? "mobile" : "desktop",
    htmlCode: ui.html_code.trim(),
  };
}

function normalizeDueIso(rawIso: string, timeZone: string): string {
  const clean = rawIso.trim();
  // If model omitted timezone offset (e.g. "2026-12-07T05:30:00"), attach IST/local offset so Vercel UTC doesn't shift it!
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(clean)) {
    const offset = timeZone === "Asia/Kolkata" ? "+05:30" : "Z";
    return `${clean}${offset}`;
  }
  return clean;
}

function buildReminderAction(
  parsedMeta: StructuredChatMeta | null,
  calendarAction: CalendarDraft | null,
  timeZone = "Asia/Kolkata"
): ReminderItem | null {
  const rem = parsedMeta?.reminder_intent;
  if (rem?.should_create && rem.title && rem.due_iso) {
    const normalizedIso = normalizeDueIso(rem.due_iso, timeZone);
    const dueMs = new Date(normalizedIso).getTime();
    if (!Number.isNaN(dueMs)) {
      return {
        id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: rem.title.trim(),
        dueAtIso: normalizedIso,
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

const DOCUMENT_REQUEST_RE =
  /\b(pdf|docx|word\s*(?:doc|docs|file|files|document|format)?|vote\s*file|world\s*file|ward\s*file|pptx|ppt|powerpoint|slides?|pitch\s*deck|proposal|quotation|contract|invoice|report|outreach\s*(?:file|doc|document)|mail\s*(?:drafts?|templates?|list|file))\b/i;

const CREATE_VERBS_RE =
  /\b(create|make|generate|build|draft|prepare|export|write|design|banakar|banake|banaa(?:\s*kar)?|bna(?:\s*kar)?|bnake|bana[o]?|banani|banado|bna|bnado|ready|taiyaar|taiyar|dikhao|chahiye|de|do|bhej|bhejo|send|compile|format|convert|likh(?:\s*kar)?|dobara|redesign|mockup|wireframe|prototype)\b/i;

function wantsDocumentExport(
  text: string,
  recentHistory: ChatTurnInput[] = []
): boolean {
  if (DOCUMENT_REQUEST_RE.test(text) && CREATE_VERBS_RE.test(text)) {
    return true;
  }
  if (/\b(docx|word\s*file|vote\s*file|pdf\s*file|pptx)\b/i.test(text)) {
    return true;
  }
  const isRetryOrUpdateDocPhrase =
    /\b(dobara|again|download\s*(?:link|card|nahi|nahin|not|nhi)|link\s*(?:bhi\s*)?(?:de|do|bhej)|proper\s*(?:file|banao|bhejo)|sab\s*ka\s*(?:mail|mel|email|likh|banao)|message\s*pura|add\s*kar\s*diya|add\s*kardiya|kardiya\s*(?:ha\s*)?toh|us[s]?[ei]\s*(?:file|word|doc)|is[s]?[ei]\s*(?:file|word|doc)|out\s*reach\s*mail|outreach\s*(?:mail|email))\b/i.test(
      text
    );
  if (
    isRetryOrUpdateDocPhrase &&
    recentHistory
      .slice(-6)
      .some((h) =>
        /\b(pdf|docx|word|pptx|proposal|outreach|download|document|report|lead)\b/i.test(
          h.text
        )
      )
  ) {
    return true;
  }
  return false;
}

function wantsUiDesignPrototype(text: string): boolean {
  if (
    /\b(ui\/ux|ui\s*design|ux\s*design|design\s*ui|wireframe|prototype|mockup|landing\s*page|app\s*screen|dashboard\s*ui|client\s*design|redesign|figma|web\s*design)\b/i.test(
      text
    )
  ) {
    return true;
  }
  // Do not confuse "businesses without a website -> word/pdf banao" with a UI/UX build request
  if (
    wantsDocumentExport(text) &&
    !/\b(ui|ux|wireframe|prototype|mockup|figma)\b/i.test(text)
  ) {
    return false;
  }
  return (
    /\b(ui|ux|interface|screen|layout|web\s*app|showcase|portal)\b/i.test(text) &&
    /\b(design|bana[o]?|create|make|build|redesign|dikhao|ready)\b/i.test(text)
  ) || (
    /\b(?:for|meri|hamari|apni|new|ek)\s+website\s+(?:ka\s+)?(?:design|layout|bana[o]?|create|make|build|redesign)\b/i.test(
      text
    ) && !/\bwithout\s+website|website\s+n(?:ahi|hi|hii|gii)\b/i.test(text)
  );
}

const DOC_ONLY_SCHEMA = {
  type: "object",
  properties: {
    format: { type: "string", enum: ["pdf", "docx", "pptx"] },
    filename: { type: "string" },
    title: { type: "string" },
    subtitle: { type: "string" },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          heading: { type: "string" },
          body: { type: "string" },
          bullets: { type: "array", items: { type: "string" } },
          table: {
            type: "object",
            properties: {
              headers: { type: "array", items: { type: "string" } },
              rows: {
                type: "array",
                items: { type: "array", items: { type: "string" } },
              },
            },
            required: ["headers", "rows"],
          },
          callout: { type: "string" },
        },
        required: ["heading"],
      },
    },
  },
  required: ["format", "filename", "title", "sections"],
};

function wantsReminderCreation(text: string): boolean {
  if (
    /\b(remind|reminder|alarm|uthana|utha\s*dena|uthane|jaga\s*dena|jagna|wake\s*me|yaad\s*dila|yaad\s*dilana|set\s*(?:an?\s*)?(?:alarm|reminder))\b/i.test(
      text
    )
  ) {
    return true;
  }
  return (
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)|baje|min(?:ute)?s?\s*(?:baad|mein)|ghante?\s*baad|hours?\s*later)\b/i.test(
      text
    ) && /\b(yaad|remind|alarm|utha|call|set|laga|rakhna)\b/i.test(text)
  );
}

const REMINDER_ONLY_SCHEMA = {
  type: "object",
  properties: {
    should_create: { type: "boolean" },
    title: { type: "string" },
    due_iso: {
      type: "string",
      description:
        "Full future ISO-8601 datetime with timezone offset, e.g. 2026-12-08T05:30:00+05:30",
    },
    lead_minutes: { type: "number" },
  },
  required: ["should_create", "title", "due_iso", "lead_minutes"],
};

async function generateStandaloneReminder(
  userMessage: string,
  nowFormatted: string,
  nowIsoInTz: string,
  timeZone: string
): Promise<ReminderItem | null> {
  try {
    const prompt = `Extract exact reminder/wake-up alarm details from Boss's request.
CURRENT TIME (${timeZone}): ${nowFormatted} (reference: ${nowIsoInTz})
BOSS REQUEST: "${userMessage}"

RULES:
- Set should_create = true.
- Compute the exact FUTURE ISO-8601 timestamp in ${timeZone} WITH explicit offset (e.g. "+05:30" for Asia/Kolkata).
- CRITICAL NEXT-OCCURRENCE RULE: If Boss asks for a clock time like "5:30 AM" and current local time in ${timeZone} is ALREADY past 5:30 AM today (e.g. 8:14 AM or night 11:00 PM), schedule it for TOMORROW's date! Only use today's date if that clock time is strictly in the future right now.
- For wake-up alarms ("uthane ka reminder", "wake me up") or exact-time tasks ("10 min baad"), set lead_minutes = 0. Only set lead_minutes = 10 for calendar-style meetings.`;

    const res = await createInteractionWithFallback({
      input: prompt,
      fastMode: true,
      generation_config: { max_output_tokens: 300 },
      system_instruction:
        "You are ULTRON's precision alarm & reminder scheduler. Return ONLY valid structured JSON.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: REMINDER_ONLY_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<{
      should_create?: boolean;
      title?: string;
      due_iso?: string;
      lead_minutes?: number;
    }>(res.output_text);

    if (!parsed?.should_create || !parsed.title || !parsed.due_iso) {
      return null;
    }

    const normalizedIso = normalizeDueIso(parsed.due_iso, timeZone);
    const dueMs = new Date(normalizedIso).getTime();
    if (Number.isNaN(dueMs)) return null;

    return {
      id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: parsed.title.trim(),
      dueAtIso: normalizedIso,
      leadMinutes:
        typeof parsed.lead_minutes === "number" && parsed.lead_minutes >= 0
          ? parsed.lead_minutes
          : 0,
      source: "task",
    };
  } catch {
    return null;
  }
}

function inferRecentPlatformFromHistory(
  history: ChatTurnInput[],
  activeSession: ActiveWebSession | null,
  userMessage = ""
): string {
  const detectInText = (txt: string): string | null => {
    const t = txt.toLowerCase();
    if (/\b(revanced|re\s*vanced|rvx)\b/i.test(t)) {
      return /\bmusic\b/i.test(t) ? "youtube music" : "youtube revanced";
    }
    if (/\b(youtube\s*music|yt\s*music|ytmusic)\b/i.test(t)) return "youtube music";
    if (/\b(spotify|spotfy)\b/i.test(t)) return "spotify";
    if (/\b(jiosaavn|saavn)\b/i.test(t)) return "jiosaavn";
    if (/\b(youtube|youutbe|youtbe|utube)\b/i.test(t)) return "youtube";
    if (/\bgoogle\s*maps|maps\b/i.test(t)) return "maps";
    return null;
  };

  const direct = detectInText(userMessage);
  if (direct) return direct;

  if (activeSession?.site) {
    const normalizedSess = activeSession.site.toLowerCase().trim();
    if (normalizedSess) return normalizedSess;
  }

  for (let i = history.length - 1; i >= Math.max(0, history.length - 6); i--) {
    const found = detectInText(history[i]?.text || "");
    if (found) return found;
  }
  return "youtube";
}

function wasMusicPromptedOrDiscussedRecently(
  history: ChatTurnInput[],
  activeSession: ActiveWebSession | null
): boolean {
  if (activeSession?.awaitingStep === "song_name") return true;
  if (
    activeSession?.site &&
    /youtube|spotify|music|jiosaavn|revanced/i.test(activeSession.site)
  ) {
    return true;
  }
  const recent = history.slice(-6);
  return recent.some((h) =>
    /\b(song|songs|music|gaana|gaane|gana|track|playlist|mix\s*radio|youtube|revanced|spotify|singer|artist|bajau|bajao|chalao|play)\b/i.test(
      h.text || ""
    )
  );
}

function wasUltronAskingForSong(
  history: ChatTurnInput[],
  activeSession: ActiveWebSession | null
): boolean {
  if (activeSession?.awaitingStep === "song_name") return true;
  for (let i = history.length - 1; i >= Math.max(0, history.length - 4); i--) {
    const turn = history[i];
    if (turn?.role === "assistant") {
      return /\b(kaunsa\s*song|song\s*(?:ka|ya\s*singer\s*ka)\s*naam|kaunsa\s*gaana|which\s*song|kya\s*play\s*(?:ya\s*search|karun)|play\s*karun\s*\?)\b/i.test(
        turn.text || ""
      );
    }
  }
  return false;
}

function isGenericFollowUpPlayRequest(text: string): boolean {
  if (isGenericSongRequest(text)) return true;
  const trimmed = text.trim();
  if (trimmed.length > 90) return false;
  return /^(?:please\s+|bhai\s+|yaar\s+|boss\s+|haan\s+|ha\s+|ok\s+|okay\s+|arey?\s+|acha\s+|toh\s+|phir\s+|fir\s+)*(?:play\s*(?:karo|kro|kardo|krdo|kar\s*do|it)?|chalao|chala\s*do|bajao|baja\s*do|sunao|suna\s*do|lagao|laga\s*do|koi\s*bhi(?:\s+(?:song|gaana|ek|play|chalao|baja\s*do|laga\s*do)){0,3}|kuch\s*bhi(?:\s+(?:play|chalao|baja\s*do|laga\s*do)){0,2}|apne\s*(?:hisab|hisaab|pasand)\s*se(?:\s+(?:play|chalao|baja\s*do)){0,2}|khud\s*(?:se\s*)?(?:play|chalao|baja\s*do)|song\s+play\s*(?:karo|kro|kardo|krdo))[,!.\s]*$/i.test(
    trimmed
  );
}

function wantsDeviceAction(
  text: string,
  history: ChatTurnInput[] = [],
  activeSession: ActiveWebSession | null = null
): boolean {
  const lower = text.toLowerCase();
  if (
    wantsUiDesignPrototype(text) ||
    wantsDocumentExport(text) ||
    wantsReminderCreation(text)
  ) {
    return false;
  }

  if (
    wasMusicPromptedOrDiscussedRecently(history, activeSession) &&
    isGenericFollowUpPlayRequest(text)
  ) {
    return true;
  }

  if (
    (history.length > 0 || Boolean(activeSession?.site)) &&
    /\b(usko|use|usi\s*ko|woh\s*wala|wo\s*wala|wahi|yeh\s*wala|ye\s*wala|same|is\s*par|ispe|it)\b/i.test(
      lower
    ) &&
    /\b(open|kholo?|launch|play|chalao|chala\s*do|bajao|lagao|search|dikhao)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  const hasOpenOrPlayVerb =
    /\b(open|kholo?|khol\s*do|launch|start\s+app|play|chalao|chala\s*do|bajao|baja\s*do|sunao|suna\s*do|lagao|laga\s*do)\b/i.test(
      lower
    );

  const hasPureAnalytics =
    /\b(views?|clicks?|impressions?|subscribers?|followers?|ctr|seo\s*audit|analytics|stats?|report|growth\s*strategy|content\s*ideas?)\b/i.test(
      lower
    ) && !hasOpenOrPlayVerb;
  if (hasPureAnalytics) return false;

  const hasMusicPlayVerb =
    /\b(play|chalao|chala\s*do|bajao|baja\s*do|sunao|suna\s*do|lagao|laga\s*do)\b/i.test(
      lower
    );
  const hasMusicNoun =
    /\b(music|song|songs|gaana|gaane|gana|track|tracks|playlist|playlists|feed|lofi|lo-fi|bhajan|rap|beats?|audio|spotify|spotfy|yt\s*music|youtube\s*music|revanced|re\s*vanced|rvx|jiosaavn|saavn|wynk|apple\s*music|amazon\s*music|youtube|youutbe|youtbe|utube)\b/i.test(
      lower
    );
  if (hasMusicPlayVerb && hasMusicNoun) return true;
  if (
    /^\s*(play\s+music|music\s+play|gaana\s+(?:bajao|chalao|sunao)|play\s+(?:some\s+)?(?:songs?|tracks?|music))\b/i.test(
      lower
    )
  ) {
    return true;
  }

  const hasOpenVerb = /\b(open|kholo?|khol\s*do|kholke|launch|start\s+app)\b/i.test(
    lower
  );
  const hasUrlOrDomain =
    /https?:\/\/[^\s]+|\b[a-z0-9-]+\.(com|in|dev|org|io|net|co|ai|app|edu|gov)\b/i.test(
      lower
    );
  const hasAppOrSiteWord =
    /\b(website|web\s*site|site|web\s*page|url|link|app|youtube|youutbe|youtbe|utube|yt|yt\s*music|youtube\s*music|revanced|re\s*vanced|rvx|spotify|spotfy|instagram|insta|whatsapp|what'?s\s*app|chrome|brave|edge|firefox|vscode|vs\s*code|cursor|antigravity|notepad|calculator|calc|paint|mspaint|cmd|terminal|powershell|explorer|file\s*explorer|my\s*computer|this\s*pc|recycle\s*bin|control\s*panel|device\s*manager|task\s*manager|bluetooth|wifi|display|sound|word|excel|powerpoint|outlook|obs|snipping\s*tool|gmail|maps|google\s*maps|google|github|linkedin|twitter|netflix|hotstar|jiohotstar|flipkart|amazon|telegram|gpay|google\s*pay|phonepe|paytm|jiosaavn|saavn|wynk|gaana|vlc|mx\s*player|discord|reddit|chatgpt|camera|settings|technowiz)\b/i.test(
      lower
    );
  const isCustomAppOpen =
    hasOpenVerb &&
    text.trim().split(/\s+/).length <= 8 &&
    !/\b(file|pdf|doc|docx|ppt|pptx|report|invoice|proposal|ui|design|wireframe|modal|tab|popup|card|section|calendar|reminder|analytics|account)\b/i.test(
      lower
    );
  if (hasOpenVerb && (hasUrlOrDomain || hasAppOrSiteWord || isCustomAppOpen)) {
    return true;
  }

  const asksInfoAnswer =
    /\b(batao|bata|bataye|batana|jankari|info|details?|price|rate|news|khabar|weather|mausam|kya\s+hai|kitna|kitni|who\s+is|what\s+is)\b/i.test(
      lower
    ) && !/\b(open|kholo?|khol\s*do|launch)\b/i.test(lower);

  return (
    (!asksInfoAnswer &&
      (/\b(youtube|youutbe|youtbe|yt|revanced|rvx|google|maps|spotify)\s+(?:pe|par|mein|me|on)\b.+\b(search|dhundh|nikal|chalao|kholo?|play)\b/i.test(
        lower
      ) ||
        /\bsearch\s+(?:on\s+)?(?:youtube|revanced|google|maps)\b/i.test(lower))) ||
    isSkipOrNextSongRequest(text) ||
    Boolean(getMediaTransportCommand(text)) ||
    Boolean(parseRidingModeIntent(text)) ||
    Boolean(parseCallContactIntent(text)) ||
    Boolean(parseAndroidControlIntent(text)) ||
    Boolean(parsePcControlIntent(text)) ||
    wantsMusicPreferenceCommand(text)
  );
}

function parseAndroidControlIntent(
  text: string,
  voiceGender: VoiceGender = "female"
): {
  spec: AndroidControlSpec;
  targetName: string;
  reply: string;
  ttsText: string;
  silent: boolean;
} | null {
  const clean = text.trim();
  const lower = clean.toLowerCase();
  if (isCompoundOrMultiStepCommand(clean)) return null;
  const verbKar = voiceGender === "female" ? "kar rahi hoon" : "kar raha hoon";

  // 1. Flashlight / Torch
  if (/\b(flashlight|torch|flash\s*light)\b/i.test(lower)) {
    const turnOff = /\b(off|band|close|stop|disable)\b/i.test(lower);
    return {
      spec: { kind: "flashlight", value: turnOff ? "off" : "on" },
      targetName: turnOff ? "Flashlight OFF" : "Flashlight ON",
      reply: turnOff ? "Flashlight OFF." : "Flashlight ON.",
      ttsText: "",
      silent: true,
    };
  }

  // 2. Navigation (Back, Home, Recents, Notifications, Quick Settings)
  if (/^(?:go\s+back|back\s*(?:jao|karo|kro|button)?|peeche\s*jao|piche\s*jao|wapas\s*jao)$/i.test(lower)) {
    return {
      spec: { kind: "back" },
      targetName: "Back",
      reply: "Back.",
      ttsText: "",
      silent: true,
    };
  }
  if (/^(?:go\s+(?:to\s+)?home|home\s*(?:screen|jao|par\s*jao|pe\s*jao)?|desktop\s*pe\s*jao)$/i.test(lower)) {
    return {
      spec: { kind: "home" },
      targetName: "Home Screen",
      reply: "Home screen.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(recent\s*apps?|recents|app\s*switcher)\b/i.test(lower)) {
    return {
      spec: { kind: "recents" },
      targetName: "Recent Apps",
      reply: "Recent apps.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(notification\s*(?:panel|drawer|shade|kholo?)|notifications?\s*(?:kholo?|dikhao|pull\s*down))\b/i.test(lower)) {
    return {
      spec: { kind: "notifications" },
      targetName: "Notifications",
      reply: "Notifications panel.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(quick\s*settings|control\s*center)\b/i.test(lower)) {
    return {
      spec: { kind: "quick_settings" },
      targetName: "Quick Settings",
      reply: "Quick settings.",
      ttsText: "",
      silent: true,
    };
  }

  // 3. Scroll / Swipe on phone
  const scrollMatch = lower.match(
    /\b(?:scroll|swipe)\s*(up|down|left|right|upar|oopar|neeche|niche|baay|daay|next\s*reel)\b|\b(neeche|niche|upar|oopar)\s*scroll\b/i
  );
  if (scrollMatch) {
    const rawDir = (scrollMatch[1] || scrollMatch[2] || "down").toLowerCase();
    const dir: "up" | "down" | "left" | "right" = rawDir.includes("up") || rawDir.includes("oop")
      ? "up"
      : rawDir.includes("left") || rawDir.includes("baay")
      ? "left"
      : rawDir.includes("right") || rawDir.includes("daay")
      ? "right"
      : "down";
    return {
      spec: { kind: "scroll", direction: dir },
      targetName: `Scroll ${dir}`,
      reply: `Scrolled ${dir}.`,
      ttsText: "",
      silent: true,
    };
  }

  // 4. Ringer / Silent / Vibrate / DND
  if (/\b(do\s*not\s*disturb|\bdnd\b)\b/i.test(lower)) {
    const turnOff = /\b(off|band|disable|hat[ae]o)\b/i.test(lower);
    return {
      spec: { kind: "dnd", value: turnOff ? "dnd_off" : "dnd_on" },
      targetName: turnOff ? "DND OFF" : "DND ON",
      reply: turnOff ? "Do Not Disturb OFF." : "Do Not Disturb ON.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(phone|mobile|ringer)\s*(?:ko\s*)?(silent|vibrate|ring|normal)\b|\b(silent|vibrate)\s*mode\b/i.test(lower)) {
    const mode = lower.includes("vibrate")
      ? "vibrate"
      : lower.includes("ring") || lower.includes("normal")
      ? "normal"
      : "silent";
    return {
      spec: { kind: "ringer", value: mode },
      targetName: `Phone ${mode}`,
      reply: `Phone ${mode} mode par set ${verbKar}, Boss.`,
      ttsText: "",
      silent: true,
    };
  }

  // 5. System Panels (Wi-Fi / Internet / Bluetooth / Accessibility)
  if (/\b(accessibility\s*settings?|screen\s*control\s*settings?)\b/i.test(lower)) {
    return {
      spec: { kind: "accessibility_settings" },
      targetName: "Accessibility Settings",
      reply: "Accessibility settings open.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(wifi|wi-fi|internet\s*panel|mobile\s*data)\s*(?:panel|settings?|kholo?|open|on|off|toggle)?\b/i.test(lower) && !/\bsearch\b/i.test(lower)) {
    return {
      spec: { kind: "wifi_panel" },
      targetName: "Wi-Fi / Internet Panel",
      reply: "Internet panel opened.",
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(bluetooth)\s*(?:settings?|kholo?|open|on|off)\b/i.test(lower)) {
    return {
      spec: { kind: "bluetooth" },
      targetName: "Bluetooth Settings",
      reply: "Bluetooth settings opened.",
      ttsText: "",
      silent: true,
    };
  }

  return null;
}

function isCompoundOrMultiStepCommand(text: string): boolean {
  const lower = text.toLowerCase().trim();
  const hasConnector =
    /\b(aur|and|phir|fir|then|usmein|usme|uske\s*baad|usk[aei]|karke|krke|ke\s*andar|mein\s*jaake|me\s*jake|hoga)\b/i.test(
      lower
    );
  if (hasConnector) return true;
  if (/\b(program\s*files|wali\s*video|wala\s*video|wali\s*chat|folder\s*hoga|naam\s*se\s*folder)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function parsePcControlIntent(
  text: string,
  voiceGender: VoiceGender = "female",
  forAndroidClient = false
): {
  spec: PcControlSpec;
  targetName: string;
  reply: string;
  ttsText: string;
  silent: boolean;
} | null {
  const clean = text.trim();
  const lower = clean.toLowerCase();
  if (isCompoundOrMultiStepCommand(clean)) return null;
  const verbRaha = voiceGender === "female" ? "kar rahi hoon" : "kar raha hoon";

  // 0. Direct Windows System Utilities, Folders-as-Apps, & Desktop Apps (never send to Google Search)
  if (
    !forAndroidClient &&
    /\b(open|kholo?|khol\s*do|launch|start|dikhao)\b/i.test(lower) &&
    !/\b(website|site|search|google|youtube|tab|link)\b/i.test(lower)
  ) {
    const sysTargets: Array<[RegExp, string]> = [
      [/\b(google\s*chrome|\bchrome\b)\b/i, "chrome"],
      [/\b(microsoft\s*edge|\bedge\b)\b/i, "edge"],
      [/\b(brave)\b/i, "brave"],
      [/\b(firefox)\b/i, "firefox"],
      [/\b(whatsapp|what'?s\s*app)\b/i, "whatsapp"],
      [/\b(spotify)\b/i, "spotify"],
      [/\b(discord)\b/i, "discord"],
      [/\b(telegram)\b/i, "telegram"],
      [/\b(this\s*pc|my\s*computer|pc\s*explorer|computer\s*kholo?)\b/i, "this pc"],
      [/\b(recycle\s*bin|trash)\b/i, "recycle bin"],
      [/\b(control\s*panel)\b/i, "control panel"],
      [/\b(device\s*manager)\b/i, "device manager"],
      [/\b(task\s*manager|taskmgr)\b/i, "task manager"],
      [/\b(file\s*explorer|explorer)\b/i, "file explorer"],
      [/\b(bluetooth\s*settings?)\b/i, "bluetooth settings"],
      [/\b(wifi\s*settings?|network\s*settings?)\b/i, "wifi settings"],
      [/\b(display\s*settings?)\b/i, "display settings"],
      [/\b(sound\s*settings?|audio\s*settings?)\b/i, "sound settings"],
      [/\b(windows\s*settings?|pc\s*settings?|settings?)\b/i, "settings"],
      [/\b(vs\s*code|vscode|visual\s*studio\s*code)\b/i, "vscode"],
      [/\b(cursor)\b/i, "cursor"],
      [/\b(notepad)\b/i, "notepad"],
      [/\b(calculator|calc)\b/i, "calculator"],
      [/\b(paint|mspaint)\b/i, "paint"],
      [/\b(command\s*prompt|cmd)\b/i, "cmd"],
      [/\b(windows\s*terminal|terminal)\b/i, "terminal"],
      [/\b(powershell)\b/i, "powershell"],
      [/\b(snipping\s*tool|snip)\b/i, "snipping tool"],
      [/\b(ms\s*word|microsoft\s*word|\bword\b)\b/i, "word"],
      [/\b(ms\s*excel|microsoft\s*excel|\bexcel\b)\b/i, "excel"],
      [/\b(powerpoint|power\s*point)\b/i, "powerpoint"],
      [/\b(outlook)\b/i, "outlook"],
      [/\b(vlc)\b/i, "vlc"],
      [/\b(obs\s*studio|obs)\b/i, "obs"],
    ];
    for (const [re, targetApp] of sysTargets) {
      if (re.test(lower)) {
        return {
          spec: { kind: "open_app", target: targetApp },
          targetName: targetApp,
          reply: `${targetApp} open.`,
          ttsText: "",
          silent: true,
        };
      }
    }
  }

  // 1. Screenshot
  if (/\b(screenshot|screen\s*shot|screen\s*capture|print\s*screen)\b/i.test(lower)) {
    return {
      spec: { kind: "screenshot" },
      targetName: "PC Screenshot",
      reply: `PC screenshot captured.`,
      ttsText: "",
      silent: true,
    };
  }

  // 2. Lock PC / Sleep PC
  if (
    /\b(lock\s*(?:pc|laptop|screen|computer|system|windows)|(?:pc|laptop|screen|computer|system)\s*lock\s*(?:karo|kardo|krdo|kar\s*do)?)\b/i.test(
      lower
    )
  ) {
    return {
      spec: { kind: "lock" },
      targetName: "Lock PC",
      reply: `PC screen locked.`,
      ttsText: "",
      silent: true,
    };
  }
  if (
    /\b(sleep\s*(?:pc|laptop|computer|mode)|(?:pc|laptop|computer)\s*(?:ko\s*)?sleep\s*(?:karo|kardo|krdo|kar\s*do|pe\s*daalo|mein\s*daalo)?)\b/i.test(
      lower
    )
  ) {
    return {
      spec: { kind: "sleep" },
      targetName: "Sleep PC",
      reply: `PC sleep mode activated.`,
      ttsText: "",
      silent: true,
    };
  }

  // 3. System stats (CPU / RAM / Battery / PC health)
  if (
    /\b(cpu|ram|memory\s*usage|battery|(?:pc|laptop|system)\s*(?:stats|status|health|performance|usage|info))\b/i.test(
      lower
    ) &&
    !/\b(price|buy|laptop\s+under|compare|review)\b/i.test(lower)
  ) {
    return {
      spec: { kind: "system_stats" },
      targetName: "PC System Stats",
      reply: `PC ka live CPU, RAM aur battery check ${verbRaha}, Boss!`,
      ttsText: "PC status check कर रही हूँ Boss!",
      silent: false,
    };
  }

  // 4. List open running windows
  if (
    /\b(kya\s*kya\s*khula|kaun\s*se?\s*apps?\s*(?:khule|open)|running\s*(?:apps|windows)|open\s*windows|list\s*windows)\b/i.test(
      lower
    )
  ) {
    return {
      spec: { kind: "list_windows" },
      targetName: "Running PC Windows",
      reply: `PC par open apps check ${verbRaha}, Boss!`,
      ttsText: "PC पर कौनसे apps खुले हैं check कर रही हूँ Boss!",
      silent: false,
    };
  }

  // 5. Volume controls
  if (/\b(unmute|mute\s*hatao|awaaz\s*chalu|sound\s*on|volume\s*on)\b/i.test(lower)) {
    return {
      spec: { kind: "volume", value: "unmute" },
      targetName: "Unmute PC Audio",
      reply: `PC audio unmuted.`,
      ttsText: "",
      silent: true,
    };
  }
  if (/\b(mute(?:\s*karo|\s*kardo|\s*krdo)?|awaaz\s*band|sound\s*band|silent\s*karo)\b/i.test(lower)) {
    return {
      spec: { kind: "volume", value: "mute" },
      targetName: "Mute PC Audio",
      reply: `PC audio mute toggled.`,
      ttsText: "",
      silent: true,
    };
  }
  const volNumMatch = lower.match(
    /\b(?:volume|awaaz|sound|vol)\s*(?:ko\s*)?(?:set\s*)?(?:to|par|pe)?\s*(\d{1,3})\s*%?/i
  );
  if (volNumMatch?.[1]) {
    const pct = Math.max(0, Math.min(100, Number(volNumMatch[1])));
    return {
      spec: { kind: "volume", value: "set", numericValue: pct },
      targetName: `Volume ${pct}%`,
      reply: `PC volume set to ${pct}%.`,
      ttsText: "",
      silent: true,
    };
  }
  if (
    /\b(volume|awaaz|sound|vol)\b/i.test(lower) &&
    /\b(up|badha(?:o|do)?|zyada|high|full|tez|increase|down|kam|ghata(?:o|do)?|low|slow|decrease)\b/i.test(
      lower
    )
  ) {
    const isDown = /\b(down|kam|ghata(?:o|do)?|low|slow|decrease)\b/i.test(lower);
    return {
      spec: { kind: "volume", value: isDown ? "down" : "up" },
      targetName: isDown ? "Volume Down" : "Volume Up",
      reply: `PC volume ${isDown ? "lowered" : "raised"}.`,
      ttsText: "",
      silent: true,
    };
  }

  // 6. Brightness controls
  if (/\bbrightness\b/i.test(lower)) {
    const brMatch = lower.match(/(\d{1,3})\s*%?/);
    if (brMatch?.[1] && /\b(set|karo|kardo|krdo|par|pe|to)\b/i.test(lower)) {
      const pct = Math.max(5, Math.min(100, Number(brMatch[1])));
      return {
        spec: { kind: "brightness", value: "set", numericValue: pct },
        targetName: `Brightness ${pct}%`,
        reply: `Brightness set to ${pct}%.`,
        ttsText: "",
        silent: true,
      };
    }
    const isDown = /\b(down|kam|ghata(?:o|do)?|low|dim|decrease)\b/i.test(lower);
    return {
      spec: { kind: "brightness", value: isDown ? "down" : "up" },
      targetName: isDown ? "Brightness Down" : "Brightness Up",
      reply: `Brightness ${isDown ? "lowered" : "raised"}.`,
      ttsText: "",
      silent: true,
    };
  }

  // 7. Close desktop app cleanly
  const closeAppPre = lower.match(
    /\b(?:close|band\s*karo?|band\s*krdo|quit|exit|kill)\s+(chrome|google\s*chrome|edge|brave|firefox|vscode|vs\s*code|code|cursor|notepad|calculator|calc|word|excel|powerpoint|spotify|whatsapp|vlc|discord|telegram|obs)\b/i
  );
  const closeAppPost = lower.match(
    /\b(chrome|google\s*chrome|edge|brave|firefox|vscode|vs\s*code|code|cursor|notepad|calculator|calc|word|excel|powerpoint|spotify|whatsapp|vlc|discord|telegram|obs)\s+(?:ko\s*)?(?:close|band\s*karo?|band\s*krdo|quit|exit)\b/i
  );
  const closeTarget = closeAppPre?.[1] || closeAppPost?.[1];
  if (closeTarget) {
    return {
      spec: { kind: "close_app", target: closeTarget },
      targetName: `Close ${closeTarget}`,
      reply: `Closed ${closeTarget}.`,
      ttsText: "",
      silent: true,
    };
  }

  // 8. Open local Windows folders / drives
  const folderMatch = lower.match(
    /\b(downloads?|documents?|desktop\s*folder|pictures?|screenshots?\s*folder|music\s*folder|videos?\s*folder|c\s*drive|d\s*drive|e\s*drive)\b/i
  );
  if (
    folderMatch?.[1] &&
    /\b(open|kholo?|khol\s*do|dikhao)\b/i.test(lower)
  ) {
    const folderRaw = folderMatch[1]
      .replace(/\s*folder\b/i, "")
      .replace(/\s*drive\b/i, ":")
      .trim();
    return {
      spec: { kind: "open_folder", target: folderRaw },
      targetName: `Folder: ${folderRaw}`,
      reply: `${folderRaw} folder opened.`,
      ttsText: "",
      silent: true,
    };
  }

  // 9. Window & shortcut operations
  const winRules: Array<[RegExp, string, string]> = [
    [/\b(minimize\s*all|show\s*desktop|sab\s*minimize|desktop\s*dikhao)\b/i, "minimize_all", "Desktop shown"],
    [/\b(switch\s*window|alt\s*tab|window\s*switch|dusri\s*window|next\s*window)\b/i, "switch", "Switched window"],
    [/\b(close\s*tab|tab\s*band)\b/i, "close_tab", "Closed tab"],
    [/\b(new\s*tab|naya\s*tab)\b/i, "new_tab", "Opened new tab"],
    [/\b(close\s*window|window\s*band|alt\s*f4)\b/i, "close", "Closed window"],
    [/\b(maximize\s*window|window\s*bada\s*karo|maximize)\b/i, "maximize", "Window maximized"],
    [/\b(minimize\s*window|window\s*chhota\s*karo)\b/i, "minimize_win", "Window minimized"],
    [/\b(snap\s*left|window\s*left|left\s*side\s*karo)\b/i, "snap_left", "Snapped left"],
    [/\b(snap\s*right|window\s*right|right\s*side\s*karo)\b/i, "snap_right", "Snapped right"],
    [/\b(scroll\s*down|niche\s*scroll)\b/i, "scroll_down", "Scrolled down"],
    [/\b(scroll\s*up|upar\s*scroll)\b/i, "scroll_up", "Scrolled up"],
    [/\b(ctrl\s*c|pc\s*(?:pe|par)\s*copy)\b/i, "copy", "Copied"],
    [/\b(ctrl\s*v|pc\s*(?:pe|par)\s*paste)\b/i, "paste", "Pasted"],
    [/\b(ctrl\s*z|pc\s*(?:pe|par)\s*undo)\b/i, "undo", "Undid action"],
  ];
  for (const [re, op, desc] of winRules) {
    if (re.test(lower)) {
      return {
        spec: { kind: "window", value: op },
        targetName: `Window: ${op}`,
        reply: `${desc}.`,
        ttsText: "",
        silent: true,
      };
    }
  }

  // 10. Dictate / type text into active PC window
  if (
    /\b(type\s*(?:karo|kardo|krdo)|pc\s*(?:par|pe|mein)\s*likh(?:o|do)|notepad\s*(?:mein|me)\s*likh(?:o|do))\b/i.test(
      lower
    ) &&
    !wantsDocumentExport(clean)
  ) {
    const typeAfter = clean.match(
      /(?:type\s*(?:karo|kardo|krdo)?|(?:pc|notepad)\s*(?:par|pe|mein|me)?\s*likh(?:o|do)?)\s*[:\-]?\s+(.+)$/i
    )?.[1];
    const typeBefore = clean.match(
      /^(.+?)\s+(?:type\s*(?:karo|kardo|krdo)|likh\s*do)$/i
    )?.[1];
    const content = (typeAfter || typeBefore || "").trim();
    if (content.length >= 2) {
      return {
        spec: { kind: "type_text", value: content },
        targetName: "Type on PC",
        reply: `Typed "${content.slice(0, 50)}".`,
        ttsText: "",
        silent: true,
      };
    }
  }

  // 11. Find / open local file on Desktop/Documents/Downloads
  if (
    /\b(pc|laptop|computer|desktop|downloads?|documents?)\b/i.test(lower) &&
    /\b(file|folder)\b/i.test(lower) &&
    /\b(find|dhundh(?:o)?|khoj(?:o)?|search|nikal(?:o)?)\b/i.test(lower)
  ) {
    const q = clean
      .replace(
        /\b(pc|laptop|computer|desktop|downloads?|documents?|par|pe|mein|me|on|in|se|file|folder|find|dhundho|dhundh|khojo|khoj|search|nikalo|nikal|open|kholo|karo|kardo|krdo|boss|ultron|please)\b/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
    if (q.length >= 2) {
      return {
        spec: {
          kind: "find_file",
          target: q,
          value: /\b(open|kholo?)\b/i.test(lower) ? "open" : "find",
        },
        targetName: `Find File: ${q}`,
        reply: `PC par "${q}" file dhundh ${voiceGender === "female" ? "rahi hoon" : "raha hoon"}, Boss!`,
        ttsText: `PC पर ${q} file ढूँढ रही हूँ Boss!`,
        silent: false,
      };
    }
  }

  return null;
}

function wantsScreenAction(text: string): boolean {
  const lower = text.toLowerCase();
  return /\b(click|dabao|daba|tap|press\s*(?:button|enter|tab|esc|escape)|highlight|dikhao\s*kahan|kahan\s*click|fill\s*(?:kar|kardo|karo|form)|move\s*(?:mouse|cursor)|drag|focus\s*window|search\s*bar|submit\s*(?:karo|kardo|button)|hotkey|(?:1st|first|2nd|second|3rd|third|pehli|pehla|dusri|dusra|top)\s*(?:chat|message|msg|video|reel|result|item|row|person|contact)|(?:ki|ka)\s*chat\s*(?:open|khol|kholo)|(?:likh|likho|type|bhej|bhejo|send)\s*(?:kar|karo|kardo|do)?|(?:like|subscribe|comment)\s*(?:button|karo|kardo|dabao|kholo)|(?:wali|wala)\s*(?:video|song|gaana|reel|chat|link|file|folder)|chala\s*do|program\s*files|naam\s*se\s*folder|usmein|usme|aur\s+(?:type|likho|open|kholo|play|chalao|click|send))\b/i.test(
    lower
  );
}

const PC_VISION_PLAN_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    tts_text: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: [
              "open_app",
              "open_folder",
              "open_url",
              "find_file",
              "wait",
              "mouse_click",
              "mouse_move",
              "mouse_drag",
              "highlight_box",
              "type_text",
              "hotkey",
              "ui_click",
              "focus_window",
              "volume",
              "brightness",
              "media",
              "window",
              "screenshot",
              "lock",
            ],
          },
          target: { type: "string" },
          value: { type: "string" },
          numericValue: { type: "number" },
          x: { type: "number" },
          y: { type: "number" },
          x2: { type: "number" },
          y2: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
          button: { type: "string", enum: ["left", "right", "double"] },
          label: { type: "string" },
          keys: { type: "string" },
        },
        required: ["kind"],
      },
    },
  },
  required: ["reply", "steps"],
};

async function generateAndroidScreenSteps(
  userMessage: string,
  androidScreen: AndroidScreenSnapshot,
  voiceGender: VoiceGender,
  recentHistory: ChatTurnInput[] = []
): Promise<{ reply: string; steps: AndroidControlSpec[] } | null> {
  try {
    const uiHint = (androidScreen.uiElements || [])
      .slice(0, 32)
      .map(
        (el) =>
          `- [${el.role}] "${el.name}" @ (${el.x},${el.y}) [${el.w}x${el.h}]`
      )
      .join("\n");
    const histHint = recentHistory
      .slice(-4)
      .map((h) => `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text.slice(0, 140)}`)
      .join("\n");

    const prompt = `You are ULTRON's general autonomous Android Phone Agent (${androidScreen.width}x${androidScreen.height}, active app: "${androidScreen.activeApp || "unknown"}").
Recent context:
${histHint || "None"}

On-screen UI elements:
${uiHint || "None detected."}
Visible screen text:
${(androidScreen.screenText || "").slice(0, 1200)}

User command: "${userMessage}"

Plan minimal exact Android steps (1 to 7 steps max) to complete the ENTIRE user goal end-to-end:
- You can chain: open_app -> wait(numericValue=1300) -> tap_text / tap_xy / type_text / scroll!
- Visible rows/cards in WhatsApp, YouTube, Instagram appear as [ListRow] "Name • details" @ (x, y).
- To open a specific person's chat or item ("Rahul ki chat kholo", "Maan Panu video"), use tap_text with that person/title name OR tap_xy at the matching [ListRow] center (x, y).
- For ordinal items ("1st chat kholo", "first video chalao", "pehli chat", "2nd video"), pick the 1st/2nd [ListRow] in top-to-bottom order and output tap_xy at its (x, y) (or tap_text="1st chat").
- For typing & sending a message ("hello likh ke send karo"), emit type_text(value="hello") -> wait(numericValue=250) -> tap_text(target="Send").
- Use open_url, scroll(direction="up"|"down"|"left"|"right"), back, home, recents, notifications, quick_settings, screenshot, lock, flashlight, volume, ringer, dnd, brightness.
- ONLY return steps=[] if the user is purely asking an informational question about what is on screen ("kya likha hai", "screen padho").
- Keep reply ultra brief (${voiceGender === "female" ? "feminine Hinglish" : "masculine Hinglish"}).`;

    const parts: UltronContentPart[] = [{ type: "text", text: prompt }];
    if (androidScreen.imageBase64) {
      parts.push({
        type: "image",
        data: androidScreen.imageBase64.replace(/^data:[^;]+;base64,/, ""),
        mime_type: "image/jpeg",
      });
    }

    const res = await createInteractionWithFallback({
      input: parts,
      fastMode: true,
      generation_config: {
        thinking_level: "minimal",
        max_output_tokens: 240,
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            reply: { type: "string" },
            steps: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  kind: {
                    type: "string",
                    enum: [
                      "open_app",
                      "open_url",
                      "wait",
                      "back",
                      "home",
                      "recents",
                      "notifications",
                      "quick_settings",
                      "lock",
                      "screenshot",
                      "scroll",
                      "swipe",
                      "tap_text",
                      "tap_xy",
                      "type_text",
                      "flashlight",
                      "volume",
                      "ringer",
                      "dnd",
                      "brightness",
                      "wifi_panel",
                      "bluetooth",
                    ],
                  },
                  target: { type: "string" },
                  value: { type: "string" },
                  direction: { type: "string" },
                  numericValue: { type: "number" },
                  x: { type: "number" },
                  y: { type: "number" },
                },
                required: ["kind"],
              },
            },
          },
          required: ["reply", "steps"],
        },
      },
    });

    const parsed = safeParseJsonFromText<{
      reply?: string;
      steps?: AndroidControlSpec[];
    }>(res.output_text);

    if (!parsed?.steps || parsed.steps.length === 0) return null;
    return {
      reply: parsed.reply?.trim() || "Phone screen action done, Boss!",
      steps: parsed.steps.slice(0, 7),
    };
  } catch {
    return null;
  }
}

function mapPcIntentToAndroidIfPhone(
  pcIntent: ReturnType<typeof parsePcControlIntent>
): {
  spec: AndroidControlSpec;
  targetName: string;
  reply: string;
  ttsText: string;
  silent: boolean;
} | null {
  if (!pcIntent) return null;
  const k = pcIntent.spec.kind;
  if (k === "screenshot") {
    return {
      spec: { kind: "screenshot" },
      targetName: "Phone Screenshot",
      reply: "Phone screenshot captured.",
      ttsText: "",
      silent: true,
    };
  }
  if (k === "lock") {
    return {
      spec: { kind: "lock" },
      targetName: "Lock Phone Screen",
      reply: "Screen locked.",
      ttsText: "",
      silent: true,
    };
  }
  if (k === "volume") {
    return {
      spec: {
        kind: "volume",
        value: pcIntent.spec.value,
        numericValue: pcIntent.spec.numericValue,
      },
      targetName: pcIntent.targetName,
      reply: pcIntent.reply,
      ttsText: "",
      silent: true,
    };
  }
  if (k === "brightness") {
    return {
      spec: {
        kind: "brightness",
        value: pcIntent.spec.value,
        numericValue: pcIntent.spec.numericValue,
      },
      targetName: pcIntent.targetName,
      reply: pcIntent.reply,
      ttsText: "",
      silent: true,
    };
  }
  if (k === "type_text") {
    return {
      spec: { kind: "type_text", value: pcIntent.spec.value },
      targetName: "Type Text",
      reply: "Text typed.",
      ttsText: "",
      silent: true,
    };
  }
  if (k === "ui_click") {
    return {
      spec: { kind: "tap_text", target: pcIntent.spec.target },
      targetName: pcIntent.targetName,
      reply: "Tapped.",
      ttsText: "",
      silent: true,
    };
  }
  if (k === "window" && (pcIntent.spec.value === "scroll_up" || pcIntent.spec.value === "scroll_down")) {
    return {
      spec: {
        kind: "scroll",
        direction: pcIntent.spec.value === "scroll_up" ? "up" : "down",
      },
      targetName: pcIntent.targetName,
      reply: pcIntent.reply,
      ttsText: "",
      silent: true,
    };
  }
  if (k === "window" && pcIntent.spec.value === "minimize_all") {
    return {
      spec: { kind: "home" },
      targetName: "Home Screen",
      reply: "Home screen.",
      ttsText: "",
      silent: true,
    };
  }
  return null;
}

async function generatePcVisionSteps(
  userMessage: string,
  pcScreen: PcScreenSnapshot,
  voiceGender: VoiceGender,
  recentHistory: ChatTurnInput[] = []
): Promise<{ reply: string; ttsText?: string; steps: PcControlSpec[] } | null> {
  try {
    const uiHint = (pcScreen.uiElements || [])
      .slice(0, 35)
      .map(
        (el) =>
          `- [${el.role}] "${el.name}" center=(${el.x},${el.y}) size=${el.w}x${el.h}`
      )
      .join("\n");
    const histHint = recentHistory
      .slice(-4)
      .map((h) => `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text.slice(0, 140)}`)
      .join("\n");

    const prompt = `You are ULTRON's general autonomous Windows PC Agent (${pcScreen.width}x${pcScreen.height}, active window: "${pcScreen.activeWindow || "Desktop"}", cursor at (${pcScreen.cursorX},${pcScreen.cursorY})).
Recent context:
${histHint || "None"}

User command: "${userMessage}"

UI Automation interactive elements on foreground window (physical screen coordinates):
${uiHint || "None detected — estimate coordinates visually on the screenshot."}

Plan 1 to 7 exact steps to complete Boss's ENTIRE command cleanly:
- Open app + type ("Notepad open karo aur usmein type karo X"): open_app(target="notepad") -> wait(numericValue=750) -> type_text(value="X").
- Open folders/drives ("Program Files kholo", "C drive me Technology folder kholo"): open_folder(target="C:\\Program Files") or open_folder(target="C:\\Technology") or find_file(target="Technology", value="open").
- Open games/apps (including speech typos like "Ji O Ji" -> "IGI"): open_app(target="IGI") or find_file(target="IGI", value="open").
- Contextual screen actions ("Dilbara wali video chala do", "first video click karo", "is button par click karo"): look at the live screenshot & uiElements and emit mouse_click(x, y, button="left") directly on the matching video thumbnail/title/button!
- Highlighting ("dikhao kahan" / "where is"): highlight_box with top-left x, y, width, height, label (DO NOT click).
- Clicking an input and typing: mouse_click -> wait(numericValue=180) -> type_text -> hotkey(keys="enter").
- Keep reply warm & concise in Hinglish (${voiceGender === "female" ? "feminine verbs: kar rahi hoon" : "masculine verbs: kar raha hoon"}).`;

    const res = await createInteractionWithFallback({
      input: [
        { type: "text", text: prompt },
        {
          type: "image",
          data: pcScreen.imageBase64.replace(/^data:[^;]+;base64,/, ""),
          mime_type: "image/jpeg",
        },
      ],
      fastMode: true,
      generation_config: { thinking_level: "low", max_output_tokens: 500 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: PC_VISION_PLAN_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<{
      reply?: string;
      tts_text?: string;
      steps?: PcControlSpec[];
    }>(res.output_text);

    if (!parsed?.steps || parsed.steps.length === 0) return null;
    return {
      reply: parsed.reply?.trim() || "Execute kar rahi hoon, Boss!",
      ttsText: parsed.tts_text?.trim(),
      steps: parsed.steps.slice(0, 7),
    };
  } catch {
    return null;
  }
}

function parseRidingModeIntent(text: string): "activate" | "deactivate" | null {
  const lower = text.toLowerCase();
  if (
    !/\b(riding\s*mode|ride\s*mode|bike\s*mode|writing\s*mode|reading\s*mode|ryding\s*mode|riding\s*mod|riding\s*more|turn\s+(?:on|off)\s+riding|riding\s+(?:on|off|band|deactivate|activate|start|stop|chalu|khatam|hata|hatao))\b/i.test(
      lower
    )
  ) {
    return null;
  }
  if (
    /\b(off|stop|deactivate|disable|band|close|khatam|exit|hata|hatao|rok|roko)\b/i.test(
      lower
    )
  ) {
    return "deactivate";
  }
  if (
    /\b(on|start|activate|enable|chalu|shuru|karo|kro|kardo|lagao)\b/i.test(
      lower
    ) ||
    /^\s*(?:hey\s+ultron\s+|ultron\s+)?(?:riding|ride|bike|writing|reading|ryding)\s*mode\s*$/i.test(
      lower
    )
  ) {
    return "activate";
  }
  return "activate";
}

function extractSimHintFromCommand(text: string): string {
  const lower = text.toLowerCase();
  if (
    /\b(sim\s*1|sim1|sim\s*one|first\s*sim|1st\s*sim|pehla\s*sim|pehli\s*sim|sim\s*pehla|sim\s*pehli)\b/i.test(
      lower
    )
  ) {
    return "sim 1";
  }
  if (
    /\b(sim\s*2|sim2|sim\s*two|second\s*sim|2nd\s*sim|dusra\s*sim|dusri\s*sim|doosra\s*sim|doosri\s*sim|sim\s*dusra|sim\s*dusri)\b/i.test(
      lower
    )
  ) {
    return "sim 2";
  }
  const carrierMatch = lower.match(/\b(jio|airtel|vodafone|bsnl|mtnl|idea)\b/i);
  if (carrierMatch) return carrierMatch[1].toLowerCase();
  if (/\bvi\s*(?:sim|se|number)\b/i.test(lower)) return "vi";
  return "";
}

function parseCallContactIntent(
  text: string
): {
  contactQuery: string;
  wantsMerge: boolean;
  isRecent?: boolean;
  needsTargetAsk?: boolean;
  simHint?: string;
} | null {
  const lower = text.toLowerCase().trim();
  if (
    /\b(alarm|reminder|meeting|calendar|utha|wake|cancel|rehne)\b/i.test(lower)
  ) {
    return null;
  }
  const hasCallVerb =
    /\b(call\s+(?:another\s+person\s+)?|dial|phone\s*lagao|phone\s*karo|ko\s+call\s*(?:karo|kro|laga|lagao|kardo)|ko\s+phone\s*(?:karo|kro|lagao)|call\s*(?:lagao|karo|kro|kardo|back)|redial|callback)\b/i.test(
      lower
    );
  if (!hasCallVerb) return null;
  const wantsMerge = /\b(merge|conference|another\s*person|second\s*call|dusri\s*call)\b/i.test(
    lower
  );
  const simHint = extractSimHintFromCommand(text);

  const wantsRecent =
    /\b(recent(?:\s*(?:call|number|contact|mai|mein|me|pe|par))?|last\s*(?:call|number|person|dialed|missed|received|caller)?|pichl[aei]\s*(?:call|number)?|dubara\s*(?:call)?|doobara\s*(?:call)?|wapas\s*(?:call)?|call\s*back|callback|redial|missed\s*call)\b/i.test(
      lower
    );
  if (wantsRecent) {
    return {
      contactQuery: "__RECENT_CALL__",
      isRecent: true,
      wantsMerge,
      ...(simHint ? { simHint } : {}),
    };
  }

  const cleaned = text
    .replace(
      /\b(?:from|via|using|through|se)?\s*(?:sim\s*[12one two]+|(?:first|1st|second|2nd|pehla|pehli|dusra|dusri|doosra|doosri)\s*sim)\s*(?:se|from|via)?\b/gi,
      " "
    )
    .replace(
      /\b(?:jio|airtel|vodafone|bsnl|mtnl|idea|vi)\s*(?:sim)?\s*(?:se|from|via)\b/gi,
      " "
    )
    .replace(
      /\b(ultron|hey|boss|please|pls|plz|bhai|yaar|call|another|person|second|dusre|dusri|ko|se|mein|mai|me|pe|par|kisi|koi|somebody|someone|anybody|anyone|dial|phone|lagao|laga|karo|kro|kardo|krdo|kar|do|de|and|then|aur|phir|merge|the|conference|on|sim\s*1|sim\s*2|sim1|sim2)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 2) {
    return {
      contactQuery: "",
      needsTargetAsk: true,
      wantsMerge,
      ...(simHint ? { simHint } : {}),
    };
  }
  return {
    contactQuery: cleaned,
    wantsMerge,
    ...(simHint ? { simHint } : {}),
  };
}

function getMediaTransportCommand(
  text: string
): "previous" | "pause" | "play" | null {
  const lower = text.toLowerCase();
  if (
    /\b(previous\s*(?:song|track|gaana)?|pichla\s*(?:song|gaana))\b/i.test(
      lower
    )
  ) {
    return "previous";
  }
  if (/\b(pause|stop)\s*(?:music|song|songs|gaana|video)\b/i.test(lower)) {
    return "pause";
  }
  if (/\b(resume|unpause)\s*(?:music|song|songs|gaana|video)\b/i.test(lower)) {
    return "play";
  }
  return null;
}

function isSkipOrNextSongRequest(text: string): boolean {
  return /\b(next\s*(?:song|track|gaana|mix)?|agla\s*(?:song|track|gaana|mix)?|skip\s*(?:song|track|this)?|change\s*(?:the\s*)?(?:song|track|music)|dusra\s*(?:song|gaana|music|track)|koi\s*aur\s*(?:song|gaana|bajao|chalao|play)|yeh\s*nahi|ye\s*nahi)\b/i.test(
    text
  );
}

function wantsMusicPreferenceCommand(text: string): boolean {
  return /\b(?:(?:music|song|songs|vibe)\s*(?:preference|preferences|taste|vibes?)|preference\s*(?:mein|me|change|update|add|set|dikhao|batao|reset))\b/i.test(
    text
  );
}

function buildYouTubeMixRadioUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}&list=RD${videoId}&start_radio=1`;
}

function pickRotatedMusicTaste(
  seeds: MusicTasteSeed[],
  lastPlayedTitle: string,
  excludeQuery = ""
): MusicTasteSeed | null {
  if (!Array.isArray(seeds) || seeds.length === 0) return null;
  const lastLower = lastPlayedTitle.trim().toLowerCase();
  const exLower = excludeQuery.trim().toLowerCase();
  const nowMs = Date.now();

  let pool = seeds.filter((s) => s && s.query?.trim());
  if (pool.length >= 2) {
    const nonRepeating = pool.filter((s) => {
      const ql = s.query.toLowerCase();
      const ll = s.label.toLowerCase();
      const matchesLast =
        lastLower &&
        (ql === lastLower ||
          ll === lastLower ||
          lastLower.includes(ql) ||
          ql.includes(lastLower));
      const matchesEx =
        exLower &&
        (ql === exLower ||
          ll === exLower ||
          exLower.includes(ql) ||
          ql.includes(exLower));
      return !matchesLast && !matchesEx;
    });
    if (nonRepeating.length > 0) pool = nonRepeating;
  }

  const scored = pool.map((seed) => {
    const lastMs = seed.lastPlayedAtIso
      ? new Date(seed.lastPlayedAtIso).getTime()
      : 0;
    const minsSince = lastMs > 0 ? (nowMs - lastMs) / 60_000 : 9999;
    const recentPenalty = minsSince < 45 ? 6 : minsSince < 180 ? 2 : 0;
    const score = (seed.weight || 8) - (seed.skipCount || 0) * 1.5 - recentPenalty;
    return { seed, score, lastMs };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.lastMs - b.lastMs;
  });

  return scored[0]?.seed || null;
}

const DEVICE_ACTION_SCHEMA = {
  type: "object",
  properties: {
    should_execute: { type: "boolean" },
    action_type: {
      type: "string",
      enum: ["open_url", "open_app", "play_music", "search_web"],
    },
    target_name: {
      type: "string",
      description:
        "Short human label e.g. 'YouTube', 'Spotify', 'Kesariya on Spotify', 'technowiz.dev'",
    },
    app_hint: {
      type: "string",
      description:
        "Lowercase app/platform name if applicable e.g. 'spotify', 'youtube', 'youtube music', 'whatsapp', 'instagram', 'chrome', 'camera', 'settings', 'jiosaavn', 'gpay', 'maps', 'google'",
    },
    url: {
      type: "string",
      description: "Full https URL if a website was requested or clearly implied",
    },
    query: {
      type: "string",
      description:
        "Clean song, artist, video, or search query without Hindi filler words like 'chalao', 'play karo', 'search karo'",
    },
  },
  required: ["should_execute", "action_type", "target_name"],
};

async function generateStandaloneDeviceAction(
  userMessage: string,
  recentHistoryText = "",
  activeSession: ActiveWebSession | null = null
): Promise<DeviceActionSpec | null> {
  try {
    const contextLines = [
      activeSession?.site ? `Active app/site context: ${activeSession.site}` : "",
      recentHistoryText ? `Recent conversation:\n${recentHistoryText}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const prompt = `${contextLines ? `${contextLines}\n\n` : ""}Extract device/web/music command from Boss's current request:
"${userMessage}"

Rules:
- Use Recent conversation & Active app/site context if Boss uses follow-ups like "play it", "song play karo", "usko kholo", "woh wala chalao", or omits the platform/song mentioned just earlier.
- play_music: Boss wants to play a song, music, mood mix, video, or artist (e.g. "spotify se kesariya chalao", "youtube pe lofi bajao", "revanced mein arijit singh play karo"). If Boss says "revanced" / "re vanced" / "youtube revanced" / "rvx" (or recently discussed it), set app_hint to "youtube revanced" (or "revanced music" for ReVanced Music). If Boss asks for a trending/viral/latest/new song (e.g. "satinder sartaaj ka trending song play kardo" or "trending song chalao"), KEEP the word "trending" or "latest" inside query (e.g. "Satinder Sartaaj trending song" or "trending song") so ULTRON resolves the current chart hit. CRITICAL: NEVER invent, guess, or make up a random song, artist, or playlist name if neither Boss's message nor Recent conversation named one! If no song/artist was specified anywhere, set query to "" (empty string) and app_hint to the requested or active app ('youtube revanced' / 'youtube' / 'spotify').
- open_app: Boss asks to open any Android/custom app (e.g. "youtube revanced kholo", "revanced open karo", "mx player kholo", "brave open karo", "whatsapp kholo", "instagram open karo", "spotify khol do", "youtube kholo", "camera kholo", "settings open karo"). Set app_hint cleanly to the exact app name.
- open_url: Boss asks to open a website or domain. If Boss explicitly specifies a domain (e.g. "technos.dev", "github.com", "google.com"), use that exact https:// URL. If Boss refers to his own brand/company site ("meri website", "technowiz", "techno website", "techno based website", "techno site"), use "https://technowiz.dev/" with target_name "technowiz.dev". Do NOT return vague labels like "techno based website" with app_hint "chrome".
- search_web: Boss explicitly says to search something on YouTube/Google/Maps (e.g. "youtube par react tutorial search karo", "google pe best CRM search karo"). Set app_hint + clean query.
- Set should_execute = false only if no actionable open/launch/play/search command is present.`;

    const res = await createInteractionWithFallback({
      input: prompt,
      fastMode: true,
      generation_config: { thinking_level: "minimal", max_output_tokens: 220 },
      system_instruction:
        "You are ULTRON's command parser for Android app launches, music playback, and website opening. Return ONLY valid JSON.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: DEVICE_ACTION_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<{
      should_execute?: boolean;
      action_type?: DeviceActionType;
      target_name?: string;
      app_hint?: string;
      url?: string;
      query?: string;
    }>(res.output_text);

    if (!parsed?.should_execute || !parsed.target_name?.trim()) {
      return null;
    }

    const validType: DeviceActionType =
      parsed.action_type === "open_app" ||
      parsed.action_type === "play_music" ||
      parsed.action_type === "search_web"
        ? parsed.action_type
        : "open_url";

    return {
      actionType: validType,
      targetName: parsed.target_name.trim(),
      ...(parsed.app_hint?.trim()
        ? { appHint: parsed.app_hint.trim().toLowerCase() }
        : {}),
      ...(parsed.url?.trim() ? { url: parsed.url.trim() } : {}),
      ...(parsed.query?.trim() ? { query: parsed.query.trim() } : {}),
    };
  } catch {
    return null;
  }
}

function stripLeakedThinking(rawText: string): string {
  if (!rawText) return "";
  let text = rawText.trim();

  // Strip explicit <thought>...</thought> or unclosed trailing <thought>...
  text = text.replace(/<thought>[\s\S]*?<\/thought>/gi, "").trim();
  if (/^<thought>/i.test(text)) {
    return "";
  }

  // Strip leaked "Thinking Process:" chain-of-thought from fallback models (e.g. Gemma 4)
  if (
    /^(?:\*{0,2}Thinking\s*Process\s*:?\*{0,2}|1\.\s+\*\*Analyze)/i.test(text)
  ) {
    const draftMatch = text.match(
      /(?:\*{0,2}(?:Draft(?:\s+the)?\s+Response|Final\s+Response|Final\s+Answer|Response)\*{0,2}\s*:[\s\S]*?)(?:"([^"]+)"|\n\s*\*?\s*"([^"]+)")/i
    );
    const candidate = (draftMatch?.[1] || draftMatch?.[2] || "").trim();
    if (
      candidate &&
      !/^thinking\s*process/i.test(candidate) &&
      candidate.length >= 6
    ) {
      return candidate;
    }

    const afterDraftHeader = text.split(
      /\n+\*{0,2}(?:Final\s+Response|Final\s+Answer|Draft(?:\s+the)?\s+Response)\*{0,2}\s*:?\s*\n+/i
    );
    if (afterDraftHeader.length > 1) {
      const cleanedTail = afterDraftHeader[afterDraftHeader.length - 1]
        .replace(/^\s*[-*]\s*\*[^*]+\*:\s*/gm, "")
        .replace(/\n\s*[-*]\s*Add metadata[\s\S]*/i, "")
        .replace(/^["']|["']$/g, "")
        .trim();
      if (cleanedTail.length >= 6) return cleanedTail;
    }
    return "";
  }

  return text;
}

function buildInstantDeviceReply(
  action: DeviceActionSpec,
  voiceGender: VoiceGender
): { reply: string; ttsText: string } {
  const verbRaha = voiceGender === "female" ? "kar rahi hoon" : "kar raha hoon";
  const verbKhol = voiceGender === "female" ? "khol rahi hoon" : "khol raha hoon";
  const verbChala =
    voiceGender === "female" ? "chala rahi hoon" : "chala raha hoon";

  const devVerbKar =
    voiceGender === "female" ? "कर रही हूँ" : "कर रहा हूँ";
  const devVerbKhol =
    voiceGender === "female" ? "खोल रही हूँ" : "खोल रहा हूँ";
  const devVerbChala =
    voiceGender === "female" ? "चला रही हूँ" : "चला रहा हूँ";

  if (action.actionType === "play_music") {
    const q = action.query?.trim();
    const app = action.appHint?.trim();
    if (q) {
      return {
        reply: `${q} play ${verbRaha}${app ? ` ${app} par` : ""}, Boss!`,
        ttsText: `${q} play ${devVerbKar}${app ? ` ${app} पर` : ""}, Boss!`,
      };
    }
    return {
      reply: `${action.targetName} par music ${verbChala}, Boss!`,
      ttsText: `${action.targetName} पर music ${devVerbChala}, Boss!`,
    };
  }

  if (action.actionType === "search_web") {
    const q = (action.query || action.targetName).trim();
    const app = action.appHint?.trim();
    return {
      reply: `${app ? `${app} par ` : ""}"${q}" search ${verbRaha}, Boss!`,
      ttsText: `${app ? `${app} पर ` : ""}${q} search ${devVerbKar}, Boss!`,
    };
  }

  if (action.actionType === "open_app") {
    return {
      reply: `${action.targetName} open ${verbRaha}, Boss!`,
      ttsText: `${action.targetName} open ${devVerbKar}, Boss!`,
    };
  }

  return {
    reply: `${action.targetName} ${verbKhol}, Boss!`,
    ttsText: `${action.targetName} ${devVerbKhol}, Boss!`,
  };
}

function inferSiteKey(action?: DeviceActionSpec | null): string {
  const hay = `${action?.siteKey || ""} ${action?.appHint || ""} ${action?.url || ""} ${action?.targetName || ""}`
    .toLowerCase()
    .trim();
  if (hay.includes("youtube music") || hay.includes("yt music") || hay.includes("ytmusic") || (hay.includes("revanced") && hay.includes("music"))) {
    return "youtube music";
  }
  if (hay.includes("youtube") || hay.includes("youtu.be") || hay.includes("revanced") || hay.includes("rvx")) return "youtube";
  if (hay.includes("spotify")) return "spotify";
  if (hay.includes("jiosaavn") || hay.includes("saavn")) return "jiosaavn";
  if (hay.includes("amazon")) return "amazon";
  if (hay.includes("flipkart")) return "flipkart";
  if (hay.includes("github")) return "github";
  if (hay.includes("wikipedia")) return "wikipedia";
  if (hay.includes("instagram") || hay.includes("insta")) return "instagram";
  if (hay.includes("whatsapp")) return "whatsapp";
  if (hay.includes("maps")) return "maps";
  if (hay.includes("technowiz")) return "technowiz";
  if (hay.includes("google")) return "google";
  return (action?.appHint || action?.targetName || "web").toLowerCase().trim();
}

function wantsPlaylistOrHistory(text: string): boolean {
  return /\b(playlist|playlists|history|feed|home\s*feed|subscription|subscriptions|subscribed|liked|favourite|favorites|pasand|purana|purane|recent|khud\s*(?:se)?\s*(?:play|chala|baja|laga)|apne\s*(?:hisab|hisaab|pasand)\s*(?:se|ke)|ke\s*hisab\s*se|wahi\s*wala)\b/i.test(
    text
  );
}

function stripSongFiller(text: string): string {
  return text
    .toLowerCase()
    .replace(
      /\b(open|khol|kholo|kholke|kholkar|karke|krke|kardo|krdo|karna|krna|rakhna|play|song|songs|music|gaana|gana|gaane|track|tracks|video|videos|koi|bhi|acha|achha|badiya|badhiya|sa|si|ek|karo|kro|kar|do|de|chalao|chala|chalado|bajao|baja|bajado|bajade|sunao|suna|sunado|lagao|laga|lagado|youtube|youutbe|youtbe|utube|yt|revanced|vanced|rvx|re|spotify|spotfy|jiosaavn|saavn|feed|home|app|website|web|site|aur|phir|fir|and|uske|baad|apni|apne|apna|mera|meri|mere|hisab|hisaab|ke|ki|ka|par|pe|se|mein|me|on|in|for|please|pls|plz|bhai|bhaii|yaar|yr|yrr|boss|ultron|the|a|some|any)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

function isGenericSongRequest(text: string): boolean {
  const lower = text.toLowerCase();
  const hasSongVerbOrNoun =
    /\b(play|chalao|chalado|bajao|bajado|bajade|sunao|sunado|lagao|lagado|kardo|krdo)\b/i.test(
      lower
    ) && /\b(song|songs|music|gaana|gana|gaane|track|tracks)\b/i.test(lower);
  if (!hasSongVerbOrNoun) return false;
  return stripSongFiller(text).length < 2;
}

async function resolveFromPersonalFeedOrHistory(params: {
  userMessage: string;
  history: ChatTurnInput[];
  activeSite: string;
  mediaHistory: MediaHistoryItem[];
  musicTaste: MusicTasteSeed[];
  memories: MemoryItem[];
  googleAccessToken?: string;
  verbRaha: string;
  devVerbKar: string;
  nowIso: string;
  forceSkip?: boolean;
  ridingMode?: boolean;
  alreadyAskedForSong?: boolean;
  pg13Mode?: boolean;
}): Promise<InteractiveWebResolution> {
  const {
    userMessage,
    history,
    activeSite,
    mediaHistory,
    musicTaste,
    memories,
    googleAccessToken,
    verbRaha,
    devVerbKar,
    nowIso,
    forceSkip = false,
    ridingMode = false,
    alreadyAskedForSong = false,
    pg13Mode = true,
  } = params;

  const lowerMsg = userMessage.toLowerCase();
  const wantsLiked = /\b(liked|favourite|favorites|pasand)\b/i.test(lowerMsg);
  const wantsPlaylist = /\b(playlist|playlists)\b/i.test(lowerMsg);
  const wantsHistory = /\b(history|recent|purana|purane|wahi\s*wala)\b/i.test(
    lowerMsg
  );
  const wantsFeed =
    /\b(feed|home\s*feed|subscription|subscriptions|subscribed|vibe|mix)\b/i.test(
      lowerMsg
    );
  const wantsSubFeed = /\b(subscription|subscriptions|subscribed)\b/i.test(
    lowerMsg
  );
  const wantsOnlyFeedPage =
    wantsSubFeed ||
    (/\b(feed|home)\b/i.test(lowerMsg) &&
      !/\b(play|bajao|chalao|sunao|lagao|mix)\b/i.test(lowerMsg));
  const wantsYoutubeOpen =
    /\b(youtube|youutbe|youtbe|utube|yt|revanced|rvx)\b/i.test(lowerMsg) &&
    /\b(open|khol|kholo|kholke|karke|krke)\b/i.test(lowerMsg);
  const explicitYtMusic = /\b(youtube\s*music|yt\s*music|ytmusic)\b/i.test(
    lowerMsg
  );
  const explicitYoutube =
    /\b(youtube|youutbe|youtbe|utube|yt|revanced|re\s*vanced|rvx)\b/i.test(
      lowerMsg
    ) && !explicitYtMusic;
  const prefersRevancedHint =
    /\b(revanced|re\s*vanced|rvx)\b/i.test(lowerMsg) ||
    activeSite === "youtube revanced";
  const resolvedYtAppHint = prefersRevancedHint
    ? "youtube revanced"
    : explicitYtMusic
    ? "youtube music"
    : explicitYoutube
    ? "youtube"
    : activeSite === "spotify"
    ? "spotify"
    : activeSite === "youtube music"
    ? "youtube music"
    : activeSite === "jiosaavn"
    ? "jiosaavn"
    : "youtube";

  const ytContext =
    googleAccessToken && !forceSkip && !wantsOnlyFeedPage
      ? await fetchYouTubeUserMusicContext(googleAccessToken, pg13Mode)
      : { playlists: [], likedTracks: [], subscriptions: [] };

  const lastPlayedTitle = mediaHistory[0]?.title.trim().toLowerCase() || "";
  const recentMusic = mediaHistory.filter(
    (m) => m.kind === "music" || m.kind === "video"
  );
  const hasRecentMusicConversation =
    alreadyAskedForSong ||
    wasMusicPromptedOrDiscussedRecently(history, {
      site: activeSite,
      awaitingStep: alreadyAskedForSong ? "song_name" : null,
      updatedAtIso: nowIso,
    });
  const explicitKoiBhiOrAuto =
    /\b(koi\s*bhi|kuch\s*bhi|apne\s*(?:hisab|hisaab|pasand)|khud\s*se|surprise|random)\b/i.test(
      lowerMsg
    );

  // Play personal vibe Mix Radio immediately when:
  // - skipping track, OR Feed play, OR Riding Mode,
  // - OR Boss says "koi bhi / apne hisab se",
  // - OR Boss already asked for songs on a previous turn / we already asked "Kaunsa song bajau?"!
  if (
    forceSkip ||
    (wantsFeed && !wantsOnlyFeedPage) ||
    (ridingMode && !wantsPlaylist && !wantsHistory && !wantsLiked) ||
    (explicitKoiBhiOrAuto && !wantsPlaylist && !wantsHistory && !wantsLiked) ||
    (hasRecentMusicConversation &&
      !wantsYoutubeOpen &&
      !wantsPlaylist &&
      !wantsHistory &&
      !wantsLiked &&
      isGenericFollowUpPlayRequest(userMessage))
  ) {
    const effectiveTaste =
      Array.isArray(musicTaste) && musicTaste.length > 0
        ? musicTaste
        : DEFAULT_MUSIC_TASTE_SEEDS;
    const pickedSeed = pickRotatedMusicTaste(
      effectiveTaste,
      lastPlayedTitle,
      mediaHistory[0]?.query
    );
    if (pickedSeed) {
      let resolvedVideoId =
        pickedSeed.videoId && pickedSeed.videoId !== "GIhmg77LfAo"
          ? pickedSeed.videoId
          : undefined;
      let resolvedLabel = pickedSeed.label;
      if (!resolvedVideoId) {
        const hit =
          (googleAccessToken
            ? await searchYouTubePlayableTrack(
                googleAccessToken,
                pickedSeed.query,
                pg13Mode
              )
            : null) ||
          (await resolvePublicYouTubeVideoId(pickedSeed.query, pg13Mode));
        if (hit) {
          resolvedVideoId = hit.videoId;
          resolvedLabel = hit.title;
        }
      }

      const mixUrl = resolvedVideoId
        ? buildYouTubeMixRadioUrl(resolvedVideoId)
        : undefined;
      const action: DeviceActionSpec = {
        actionType: "play_music",
        targetName: resolvedLabel,
        appHint: resolvedYtAppHint,
        query: pickedSeed.query,
        ...(mixUrl ? { url: mixUrl } : {}),
        siteKey: activeSite === "spotify" ? "spotify" : "youtube",
        ...(forceSkip ? { mediaCommand: "next" as const } : {}),
      };

      const tasteMutation: MusicTasteMutation | undefined = forceSkip
        ? { mode: "skip", query: lastPlayedTitle || undefined }
        : undefined;

      const replyMsg = forceSkip
        ? `Previous skip kar diya Boss — ab aapki vibe se "${resolvedLabel}" Mix Radio play ${verbRaha}!`
        : `Aapki feed/vibe rotation se "${resolvedLabel}" (Mix Radio) play ${verbRaha}, Boss! Pasand badalna ho toh "next song" ya "music preference update karo" bol dein.`;

      return {
        handled: true,
        reply: replyMsg,
        ttsText: forceSkip
          ? `पिछला skip कर दिया Boss, अब ${resolvedLabel} Mix Radio play ${devVerbKar}!`
          : `आपकी vibe से ${resolvedLabel} Mix Radio play ${devVerbKar}, Boss!`,
        deviceAction: action,
        tasteMutation,
        nextWebSession: {
          site: action.siteKey || "youtube",
          url: mixUrl,
          awaitingStep: null,
          updatedAtIso: nowIso,
        },
      };
    }
  }

  // A. Pure generic request like "youtube se song play kro yr" -> ASK cleanly instead of playing stale old liked videos (unless Riding Mode auto-plays)!
  if (!forceSkip && !ridingMode && !wantsPlaylist && !wantsFeed && !wantsHistory && !wantsLiked) {
    const playlistNames = ytContext.playlists
      .filter((p) => p.itemCount > 0)
      .slice(0, 2)
      .map((p) => `"${p.title}"`);
    const openAction: DeviceActionSpec | null = wantsYoutubeOpen
      ? {
          actionType: "open_url",
          targetName: "YouTube",
          appHint: "youtube",
          url: "https://www.youtube.com/",
          siteKey: "youtube",
          followUpStep: "song_name",
        }
      : null;

    if (playlistNames.length > 0) {
      return {
        handled: true,
        reply: `${
          wantsYoutubeOpen
            ? `${resolvedYtAppHint === "youtube revanced" ? "YouTube ReVanced" : "YouTube"} khol diya hai, Boss! `
            : ""
        }Kaunsa song bajau? Song ka naam boliye — ya dubara "song play kardo" / ${playlistNames.join(" / ")} bol dein!`,
        ttsText: `कौनसा song बजाऊँ Boss? Song का नाम बोलिए, या बोलिए अपनी playlist चलाओ, या फिर song play कर दो!`,
        deviceAction: openAction,
        nextWebSession: {
          site: resolvedYtAppHint || activeSite || "youtube",
          url: wantsYoutubeOpen ? "https://www.youtube.com/" : undefined,
          awaitingStep: "song_name",
          updatedAtIso: nowIso,
        },
      };
    }

    if (recentMusic.length > 0) {
      return {
        handled: true,
        reply: `${
          wantsYoutubeOpen
            ? `${resolvedYtAppHint === "youtube revanced" ? "YouTube ReVanced" : "YouTube"} khol diya hai, Boss! `
            : ""
        }Kaunsa song play karun? Naam boliye — ya aapka recent song "${recentMusic[0].title}" chalau, ya "koi bhi play kardo" bol dein!`,
        ttsText: `कौनसा song play करूँ Boss? Song का नाम बोलिए, या आपका recent song चलाऊँ!`,
        deviceAction: openAction,
        nextWebSession: {
          site: resolvedYtAppHint || activeSite || "youtube",
          url: wantsYoutubeOpen ? "https://www.youtube.com/" : undefined,
          awaitingStep: "song_name",
          updatedAtIso: nowIso,
        },
      };
    }

    return {
      handled: true,
      reply: `${
        wantsYoutubeOpen
          ? `${resolvedYtAppHint === "youtube revanced" ? "YouTube ReVanced" : "YouTube"} khol diya hai, Boss! `
          : ""
      }Kaunsa song bajau? Song ya singer ka naam boliye (ya "koi bhi chalao" bol dein, main aapki vibe se play kar dungi)!`,
      ttsText: `कौनसा song बजाऊँ Boss? Song या singer का नाम बोलिए!`,
      deviceAction: openAction,
      nextWebSession: {
        site: resolvedYtAppHint || activeSite || "youtube",
        url: wantsYoutubeOpen ? "https://www.youtube.com/" : undefined,
        awaitingStep: "song_name",
        updatedAtIso: nowIso,
      },
    };
  }

  // B. Explicit "playlist" -> Play strictly from Boss's real YouTube playlists (NEVER substitute random old liked videos)
  if (wantsPlaylist) {
    if (ytContext.playlists.length > 0) {
      const msgTokens = stripSongFiller(userMessage)
        .replace(/playlist|playlists|meri|mera|se/gi, "")
        .trim()
        .split(/\s+/)
        .filter((t) => t.length > 2);
      const matchedPlaylist =
        ytContext.playlists.find((pl) =>
          msgTokens.some((tok) => pl.title.toLowerCase().includes(tok))
        ) ||
        ytContext.playlists.find(
          (pl) =>
            pl.itemCount > 0 &&
            /\b(music|song|songs|chill|mix|lofi|fav|favourite|hindi|punjabi|vibe|workout|drive)\b/i.test(
              pl.title
            )
        ) ||
        ytContext.playlists.find((pl) => pl.itemCount > 0) ||
        ytContext.playlists[0];

      const firstTrack = googleAccessToken
        ? await fetchFirstVideoInPlaylist(googleAccessToken, matchedPlaylist.id)
        : null;
      const playlistUrl = firstTrack
        ? `https://www.youtube.com/watch?v=${firstTrack.videoId}&list=${matchedPlaylist.id}`
        : `https://www.youtube.com/playlist?list=${matchedPlaylist.id}`;

      const action: DeviceActionSpec = {
        actionType: "play_music",
        targetName: firstTrack
          ? `${firstTrack.title} (${matchedPlaylist.title})`
          : matchedPlaylist.title,
        appHint: "youtube",
        query: firstTrack?.title || matchedPlaylist.title,
        url: playlistUrl,
        siteKey: "youtube",
      };
      return {
        handled: true,
        reply: `Aapki YouTube playlist "${matchedPlaylist.title}" se "${firstTrack?.title || matchedPlaylist.title}" play ${verbRaha}, Boss!`,
        ttsText: `आपकी YouTube playlist ${matchedPlaylist.title} से ${firstTrack?.title || matchedPlaylist.title} play ${devVerbKar}, Boss!`,
        deviceAction: action,
        nextWebSession: {
          site: "youtube",
          url: playlistUrl,
          awaitingStep: null,
          updatedAtIso: nowIso,
        },
      };
    }

    return {
      handled: true,
      reply: googleAccessToken
        ? "Aapke Google/YouTube account par abhi koi custom playlist nahi mili Boss. Song ka naam bol dijiye, ya boliye 'YT Music feed kholo' taaki aapki personal playlists/mixes wahin khulein!"
        : "YouTube playlists dekhne ke liye /google par Google sign-in zaroori hai Boss — tab tak kisi song ka naam bol dijiye, main turant play kar dungi!",
      ttsText: googleAccessToken
        ? "आपके YouTube account पर अभी कोई custom playlist नहीं मिली Boss। Song का नाम बोल दीजिए!"
        : "YouTube playlists देखने के लिए Google sign-in ज़रूरी है Boss, तब तक किसी song का नाम बोल दीजिए!",
      deviceAction: null,
      nextWebSession: {
        site: "youtube",
        awaitingStep: "song_name",
        updatedAtIso: nowIso,
      },
    };
  }

  // C. Explicit bare "feed kholo" or "subscriptions feed" -> Open real YouTube feed
  if (wantsFeed) {
    const feedUrl = wantsSubFeed
      ? "https://www.youtube.com/feed/subscriptions"
      : "https://music.youtube.com/";
    const feedLabel = wantsSubFeed ? "YouTube Subscriptions Feed" : "YouTube Music Feed";
    const action: DeviceActionSpec = {
      actionType: "open_url",
      targetName: feedLabel,
      appHint: wantsSubFeed ? "youtube" : "youtube music",
      url: feedUrl,
      siteKey: wantsSubFeed ? "youtube" : "youtube music",
      followUpStep: "song_name",
    };

    return {
      handled: true,
      reply: `Aapki real **${feedLabel}** khol di hai, Boss — ya kisi song ka naam bol dein main direct Mix Radio play kar dungi!`,
      ttsText: `आपकी real ${feedLabel} खोल दी है, Boss — या किसी song का नाम बोल दें!`,
      deviceAction: action,
      nextWebSession: {
        site: action.siteKey || "youtube",
        url: feedUrl,
        awaitingStep: "song_name",
        updatedAtIso: nowIso,
      },
    };
  }

  // D. Explicit "liked" / "favourite" -> Use strictly Music-category (categoryId === "10"), full-length (>= 90s) Liked tracks
  if (wantsLiked) {
    if (ytContext.likedTracks.length > 0) {
      const pickedLiked =
        ytContext.likedTracks.find(
          (t) => t.title.trim().toLowerCase() !== lastPlayedTitle
        ) || ytContext.likedTracks[0];
      const url = buildYouTubeMixRadioUrl(pickedLiked.videoId);
      const action: DeviceActionSpec = {
        actionType: "play_music",
        targetName: pickedLiked.title,
        appHint: "youtube",
        query: pickedLiked.title,
        url,
        siteKey: "youtube",
      };
      return {
        handled: true,
        reply: `Aapke YouTube liked music se "${pickedLiked.title}" Mix Radio play ${verbRaha}, Boss!`,
        ttsText: `आपके YouTube liked music से ${pickedLiked.title} Mix Radio play ${devVerbKar}, Boss!`,
        deviceAction: action,
        nextWebSession: {
          site: "youtube",
          url,
          awaitingStep: null,
          updatedAtIso: nowIso,
        },
      };
    }

    return {
      handled: true,
      reply: googleAccessToken
        ? "Aapke recent YouTube liked items mein koi full-length Music category song nahi mila Boss (sirf non-music videos ya Shorts the). Koi song naam bataiye main direct play kar dungi!"
        : "Liked songs fetch karne ke liye /google par Google sign-in zaroori hai Boss — tab tak song ka naam bol dijiye!",
      ttsText:
        "Recent liked items में कोई music track नहीं मिला Boss, किसी song का नाम बताइए!",
      deviceAction: null,
      nextWebSession: {
        site: "youtube",
        awaitingStep: "song_name",
        updatedAtIso: nowIso,
      },
    };
  }

  // E. Explicit "history" / saved preferences -> ULTRON's own accurate played history + memories
  if (recentMusic.length > 0) {
    const picked = recentMusic[0];
    const action: DeviceActionSpec = {
      actionType: "play_music",
      targetName: picked.title,
      appHint: picked.appHint || activeSite || "youtube",
      query: picked.query || picked.title,
      ...(picked.url ? { url: picked.url } : {}),
      siteKey: picked.appHint || activeSite || "youtube",
    };
    return {
      handled: true,
      reply: `Aapki ULTRON listening history se "${picked.title}" play ${verbRaha}, Boss!`,
      ttsText: `आपकी listening history से ${picked.title} play ${devVerbKar}, Boss!`,
      deviceAction: action,
      nextWebSession: {
        site: action.siteKey || "youtube",
        url: picked.url,
        awaitingStep: null,
        updatedAtIso: nowIso,
      },
    };
  }

  const musicMem = memories.find((m) =>
    /\b(music|song|singer|artist|lofi|playlist|spotify|youtube)\b/i.test(
      `${m.key} ${m.value}`
    )
  );
  if (musicMem) {
    const trackHit = googleAccessToken
      ? await searchYouTubePlayableTrack(googleAccessToken, musicMem.value, pg13Mode)
      : null;
    const action: DeviceActionSpec = {
      actionType: "play_music",
      targetName: trackHit?.title || musicMem.value,
      appHint: activeSite === "spotify" ? "spotify" : "youtube",
      query: musicMem.value,
      ...(trackHit
        ? { url: `https://www.youtube.com/watch?v=${trackHit.videoId}` }
        : {}),
      siteKey: activeSite === "spotify" ? "spotify" : "youtube",
    };
    return {
      handled: true,
      reply: `Aapki saved preference ke hisab se "${action.targetName}" play ${verbRaha}, Boss!`,
      ttsText: `आपकी saved preference के हिसाब से ${action.targetName} play ${devVerbKar}, Boss!`,
      deviceAction: action,
      nextWebSession: {
        site: action.siteKey || "youtube",
        url: action.url,
        awaitingStep: null,
        updatedAtIso: nowIso,
      },
    };
  }

  return {
    handled: true,
    reply:
      "YouTube Watch History Google API allow nahi karta Boss aur ULTRON ki local history abhi empty hai. Kisi ek song ya singer ka naam bol dijiye — main play karke yaad bhi rakh lungi!",
    ttsText:
      "YouTube Watch History API से available नहीं है Boss और local history अभी खाली है। किसी song का नाम बोल दीजिए!",
    deviceAction: null,
    nextWebSession: {
      site: activeSite || "youtube",
      awaitingStep: "song_name",
      updatedAtIso: nowIso,
    },
  };
}

function isCancelFollowUp(text: string): boolean {
  return /^(?:cancel|rehne\s*do|chhodo|chodo|kuch\s*nahi|nothing|skip|stop|band\s*karo|mat\s*karo|nope|no\s*thanks?)\b/i.test(
    text.trim()
  );
}

interface InteractiveWebResolution {
  handled: boolean;
  reply: string;
  ttsText: string;
  deviceAction: DeviceActionSpec | null;
  nextWebSession: ActiveWebSession | null;
  tasteMutation?: MusicTasteMutation;
}

async function resolveMusicPreferenceCommand(params: {
  userMessage: string;
  musicTaste: MusicTasteSeed[];
  googleAccessToken?: string;
  verbRaha: string;
  devVerbKar: string;
  activeSite: string;
  nowIso: string;
  pg13Mode?: boolean;
}): Promise<InteractiveWebResolution> {
  const {
    userMessage,
    musicTaste,
    googleAccessToken,
    verbRaha,
    devVerbKar,
    activeSite,
    nowIso,
    pg13Mode = true,
  } = params;

  const lower = userMessage.toLowerCase();

  if (/\breset\b/i.test(lower)) {
    return {
      handled: true,
      reply:
        "Music preference reset kar di hai Boss — Maan Panu, Arijit Singh, Sukh E aur Indian Pop mixes dubara active hain!",
      ttsText: "Music preference reset कर दी है Boss!",
      deviceAction: null,
      tasteMutation: { mode: "reset" },
      nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
    };
  }

  if (/\b(dikhao|batao|list|show|kya\s*hai|check)\b/i.test(lower)) {
    const sorted = [...musicTaste]
      .sort((a, b) => (b.weight || 0) - (a.weight || 0))
      .slice(0, 6);
    const lines = sorted
      .map((s, i) => `${i + 1}. ${s.label} (score: ${s.weight}, plays: ${s.playCount})`)
      .join("\n");
    return {
      handled: true,
      reply: `Yeh aapki active music vibes hain, Boss:\n${lines}\n\nUpdate karne ke liye boliye: "music preference mein <artist/vibe> add karo" ya "<artist> hatao"!`,
      ttsText: `Boss, aapki top vibes mein ${sorted
        .slice(0, 3)
        .map((s) => s.label)
        .join(", ")} shamil hain!`,
      deviceAction: null,
      nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
    };
  }

  const isRemove = /\b(hatao|hata|remove|delete|band|nahi\s*chahiye|pasand\s*nahi)\b/i.test(
    lower
  );
  const extractedSubject = userMessage
    .replace(
      /\b(meri|mera|mere|my|music|song|songs|vibe|feed|preference|preferences|taste|mein|me|se|ko|add|set|change|update|karke|krke|karo|kro|kardo|krdo|kar|do|rakh|rakho|hatao|hata|remove|delete|bana\s*do|please|boss|ultron|sirf)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  if (isRemove && extractedSubject.length >= 2) {
    return {
      handled: true,
      reply: `"${extractedSubject}" ko aapki music preference list se hata diya hai, Boss!`,
      ttsText: `${extractedSubject} को आपकी music preference से हटा दिया है Boss!`,
      deviceAction: null,
      tasteMutation: { mode: "remove", query: extractedSubject },
      nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
    };
  }

  if (extractedSubject.length >= 2) {
    const isFocus = /\b(change|set|sirf|only|focus|ab\s*se)\b/i.test(lower);
    const trackHit = googleAccessToken
      ? await searchYouTubePlayableTrack(googleAccessToken, extractedSubject, pg13Mode)
      : null;
    const mutation: MusicTasteMutation = {
      mode: isFocus ? "focus" : "add",
      query: extractedSubject,
      ...(trackHit ? { videoId: trackHit.videoId } : {}),
    };

    const wantsImmediatePlay =
      /\b(play|chalao|bajao|sunao|lagao)\b/i.test(lower) || isFocus;

    if (wantsImmediatePlay) {
      const url = trackHit ? buildYouTubeMixRadioUrl(trackHit.videoId) : undefined;
      const action: DeviceActionSpec = {
        actionType: "play_music",
        targetName: trackHit?.title || extractedSubject,
        appHint: "youtube",
        query: extractedSubject,
        ...(url ? { url } : {}),
        siteKey: "youtube",
      };
      return {
        handled: true,
        reply: `Aapki music preference mein "${extractedSubject}" update karke YouTube Mix Radio play ${verbRaha}, Boss!`,
        ttsText: `आपकी music preference में ${extractedSubject} update करके play ${devVerbKar}, Boss!`,
        deviceAction: action,
        tasteMutation: mutation,
        nextWebSession: { site: "youtube", url, awaitingStep: null, updatedAtIso: nowIso },
      };
    }

    return {
      handled: true,
      reply: `"${extractedSubject}" aapki music preference mein add ho gaya hai, Boss! Agle mix rotation mein yeh priority par rahega.`,
      ttsText: `${extractedSubject} आपकी music preference में add हो गया है Boss!`,
      deviceAction: null,
      tasteMutation: mutation,
      nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
    };
  }

  return {
    handled: true,
    reply:
      'Batayein Boss kaunsa singer ya mood set karna hai? Jaise: "music preference mein Karan Aujla add karo" ya "music preference dikhao".',
    ttsText: "बताइए Boss कौनसा singer या mood music preference में add करना है?",
    deviceAction: null,
    nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
  };
}

function isTrendingMusicQuery(text: string): boolean {
  return /\b(trending|trend|trends|viral|latest|new\s+(?:song|gaana|gana|track|album|release)|naya\s+(?:song|gaana|gana|track)|nayi|recent\s+(?:song|track)|chart|charts|top\s*(?:song|songs|track|tracks|music|hit)|hit\s*(?:song|songs)|aajkal|abhi\s*ka)\b/i.test(
    text
  );
}

function extractCleanMusicSubject(rawQuery: string, userMessage: string): string {
  const cleaned = (rawQuery || userMessage)
    .toLowerCase()
    .replace(
      /\b(play|song|songs|music|gaana|gana|gaane|track|tracks|video|videos|trending|trend|trends|viral|latest|new|naya|nayi|naye|recent|chart|charts|top|hit|hits|aajkal|abhi|youtube|youutbe|youtbe|utube|yt|revanced|vanced|rvx|re|spotify|jiosaavn|saavn|open|khol|kholo|chalao|bajao|sunao|lagao|kardo|krdo|karo|kro|ka|ki|ke|ko|se|par|pe|mein|me|on|in|for|by|of|the|a|an|koi|bhi|acha|achha|ek|wala|wali|boss|ultron|yaar|bhai|please|pls)\b/gi,
      " "
    )
    .replace(/[^a-z0-9\s-]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const deduped = Array.from(new Set(cleaned.split(" ").filter(Boolean))).join(" ");
  return deduped;
}

async function resolveTrendingTrackCandidate(params: {
  userMessage: string;
  rawQuery: string;
  googleAccessToken?: string;
  pg13Mode: boolean;
  mediaHistory: MediaHistoryItem[];
}): Promise<{
  searchQuery: string;
  displayLabel: string;
  directVideoHit?: { videoId: string; title: string };
}> {
  const { userMessage, rawQuery, googleAccessToken, pg13Mode, mediaHistory } = params;
  const artistOrVibe = extractCleanMusicSubject(rawQuery, userMessage);
  const recentTitles = new Set(
    mediaHistory.slice(0, 6).map((m) => m.title.trim().toLowerCase())
  );

  const [indiaCharts, itunesRecent, ytTrending] = await Promise.all([
    fetchIndiaMusicCharts(18),
    artistOrVibe.length >= 2
      ? searchItunesRecentTracks(artistOrVibe, 8)
      : Promise.resolve([]),
    googleAccessToken && !artistOrVibe
      ? fetchYouTubeTrendingMusicIndia(googleAccessToken, pg13Mode)
      : Promise.resolve([]),
  ]);

  // Fast grounded Google Search lookup so trending artist/song queries get exact current title (e.g. Guzarish vs old Udaarian)
  let groundedSongQuery = "";
  let groundedLabel = "";
  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    const chartHints =
      indiaCharts.length > 0
        ? `Current India Most-Played Charts: ${indiaCharts
            .slice(0, 10)
            .map((c) => `${c.title} (${c.artistName})`)
            .join(", ")}.`
        : "";
    const recentArtistHints =
      itunesRecent.length > 0
        ? `Newest releases found for "${artistOrVibe}": ${itunesRecent
            .slice(0, 5)
            .map((r) => `${r.artistName} - ${r.title} (${r.releaseDate?.slice(0, 10) || "recent"})`)
            .join(", ")}.`
        : "";

    const lookupPrompt = `Today is ${todayStr} (India). Boss requested: "${userMessage}".
${chartHints}
${recentArtistHints}

Identify the SINGLE exact currently trending or latest viral song right now (NOT an old hit from years ago when a newer trending song exists).
Return ONLY valid JSON: {"artist":"...","song":"...","searchQuery":"Artist - Song Title"}`;

    const res = await createInteractionWithFallback({
      input: lookupPrompt,
      fastMode: true,
      tools: [{ type: "google_search" }],
      generation_config: { thinking_level: "minimal", max_output_tokens: 130 },
    });
    const parsed = safeParseJsonFromText<{
      artist?: string;
      song?: string;
      searchQuery?: string;
    }>(res.output_text);
    const q =
      parsed?.searchQuery?.trim() ||
      [parsed?.artist?.trim(), parsed?.song?.trim()].filter(Boolean).join(" - ");
    if (q && q.length >= 3 && (!pg13Mode || !isExplicitOrAdultQuery(q))) {
      groundedSongQuery = q;
      groundedLabel =
        parsed?.artist && parsed?.song
          ? `${parsed.artist.trim()} - ${parsed.song.trim()}`
          : q;
    }
  } catch {
    // Fall back to live chart / newest release feeds below
  }

  if (groundedSongQuery) {
    return {
      searchQuery: `${groundedSongQuery} official`,
      displayLabel: groundedLabel,
    };
  }

  if (artistOrVibe) {
    const artistLower = artistOrVibe.toLowerCase();
    const chartMatch = indiaCharts.find(
      (c) =>
        c.artistName.toLowerCase().includes(artistLower) ||
        c.title.toLowerCase().includes(artistLower)
    );
    if (chartMatch) {
      const label = `${chartMatch.artistName} - ${chartMatch.title}`;
      return { searchQuery: `${label} official`, displayLabel: label };
    }
    if (itunesRecent[0]) {
      const label = `${itunesRecent[0].artistName} - ${itunesRecent[0].title}`;
      return { searchQuery: `${label} official`, displayLabel: label };
    }
    return {
      searchQuery: `${artistOrVibe} latest trending song`,
      displayLabel: `${artistOrVibe} trending track`,
    };
  }

  // Generic "play a trending song" fallback using YouTube India Trending Music or Apple India Charts
  const freshYt = ytTrending.find(
    (v) => !recentTitles.has(v.title.toLowerCase())
  ) || ytTrending[0];
  if (freshYt) {
    return {
      searchQuery: freshYt.title,
      displayLabel: freshYt.title,
      directVideoHit: { videoId: freshYt.videoId, title: freshYt.title },
    };
  }

  const freshChart =
    indiaCharts.find(
      (c) =>
        !recentTitles.has(`${c.artistName} - ${c.title}`.toLowerCase()) &&
        (!pg13Mode || !isExplicitOrAdultQuery(`${c.artistName} ${c.title}`))
    ) || indiaCharts[0];
  if (freshChart) {
    const label = `${freshChart.artistName} - ${freshChart.title}`;
    return { searchQuery: `${label} official`, displayLabel: label };
  }

  return {
    searchQuery: rawQuery || "top trending Hindi Punjabi song",
    displayLabel: rawQuery || "Trending Music",
  };
}

async function enrichYouTubeMusicAction(params: {
  action: DeviceActionSpec;
  siteKey: string;
  userMessage: string;
  googleAccessToken?: string;
  pg13Mode: boolean;
  mediaHistory: MediaHistoryItem[];
}): Promise<void> {
  const { action, siteKey, userMessage, googleAccessToken, pg13Mode, mediaHistory } = params;
  const rawQuery = (action.query || "").trim();
  const wantsTrending =
    isTrendingMusicQuery(userMessage) || isTrendingMusicQuery(rawQuery);

  let searchQuery = rawQuery;
  let directVideoHit: { videoId: string; title: string } | undefined;

  if (wantsTrending) {
    const resolved = await resolveTrendingTrackCandidate({
      userMessage,
      rawQuery,
      googleAccessToken,
      pg13Mode,
      mediaHistory,
    });
    searchQuery = resolved.searchQuery;
    directVideoHit = resolved.directVideoHit;
    if (resolved.displayLabel) {
      action.query = resolved.displayLabel;
      action.targetName = resolved.displayLabel;
    }
  }

  if (siteKey !== "youtube" && siteKey !== "youtube music") {
    return;
  }

  const trackHit =
    directVideoHit ||
    (searchQuery
      ? (googleAccessToken
          ? await searchYouTubePlayableTrack(
              googleAccessToken,
              searchQuery,
              pg13Mode,
              { preferRecent: wantsTrending }
            )
          : null) ||
        (await resolvePublicYouTubeVideoId(searchQuery, pg13Mode, {
          preferRecent: wantsTrending,
        }))
      : null);

  if (trackHit) {
    action.url = buildYouTubeMixRadioUrl(trackHit.videoId);
    action.targetName = trackHit.title;
    if (wantsTrending && !action.query) {
      action.query = trackHit.title;
    }
  }
}

async function resolveInteractiveWebCommand(params: {
  userMessage: string;
  history: ChatTurnInput[];
  activeSession: ActiveWebSession | null;
  mediaHistory: MediaHistoryItem[];
  musicTaste: MusicTasteSeed[];
  memories: MemoryItem[];
  googleAccessToken?: string;
  voiceGender: VoiceGender;
  hasAnalyticsAsk: boolean;
  wantsDoc: boolean;
  wantsUi: boolean;
  wantsReminder: boolean;
  needsCalendarLookup: boolean;
  ridingMode?: boolean;
  pg13Mode?: boolean;
  pcScreen?: PcScreenSnapshot | null;
  androidScreen?: AndroidScreenSnapshot | null;
  clientPlatform?: "android" | "desktop" | "web";
  deviceActionPromise: Promise<DeviceActionSpec | null>;
}): Promise<InteractiveWebResolution | null> {
  const {
    userMessage,
    history,
    activeSession,
    mediaHistory,
    musicTaste,
    memories,
    googleAccessToken,
    voiceGender,
    hasAnalyticsAsk,
    wantsDoc,
    wantsUi,
    wantsReminder,
    needsCalendarLookup,
    ridingMode = false,
    pg13Mode = true,
    pcScreen = null,
    androidScreen = null,
    clientPlatform = "web",
    deviceActionPromise,
  } = params;

  if (wantsDoc || wantsUi || wantsReminder || needsCalendarLookup || hasAnalyticsAsk) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const awaitingStep = activeSession?.awaitingStep || null;
  const inferredSite = inferRecentPlatformFromHistory(
    history,
    activeSession,
    userMessage
  );
  const explicitPlatformMentioned =
    /\b(youtube|youutbe|youtbe|utube|yt|revanced|re\s*vanced|rvx|spotify|spotfy|jiosaavn|saavn)\b/i.test(
      userMessage
    );
  const activeSite =
    (explicitPlatformMentioned ? inferredSite : activeSession?.site) ||
    inferredSite ||
    "youtube";
  const alreadyAskedSong = wasUltronAskingForSong(history, activeSession);

  const verbRaha = voiceGender === "female" ? "kar rahi hoon" : "kar raha hoon";
  const verbKhol = voiceGender === "female" ? "khol rahi hoon" : "khol raha hoon";
  const devVerbKar = voiceGender === "female" ? "कर रही हूँ" : "कर रहा हूँ";

  if (awaitingStep && isCancelFollowUp(userMessage)) {
    return {
      handled: true,
      reply: "Theek hai Boss, web command prompt clear kar diya!",
      ttsText: "ठीक है Boss, web command prompt clear कर दिया!",
      deviceAction: null,
      nextWebSession: null,
    };
  }

  const isAndroidClient = clientPlatform === "android" || Boolean(androidScreen);

  const androidIntent = parseAndroidControlIntent(userMessage, voiceGender);
  if (androidIntent) {
    return {
      handled: true,
      reply: androidIntent.reply,
      ttsText: androidIntent.ttsText,
      deviceAction: {
        actionType: "android_control",
        targetName: androidIntent.targetName,
        androidControl: androidIntent.spec,
        silentExecution: androidIntent.silent,
      },
      nextWebSession: activeSession,
    };
  }

  const pcIntent = parsePcControlIntent(userMessage, voiceGender, isAndroidClient);
  if (pcIntent) {
    if (isAndroidClient) {
      const mappedAndroid = mapPcIntentToAndroidIfPhone(pcIntent);
      if (mappedAndroid) {
        return {
          handled: true,
          reply: mappedAndroid.reply,
          ttsText: mappedAndroid.ttsText,
          deviceAction: {
            actionType: "android_control",
            targetName: mappedAndroid.targetName,
            androidControl: mappedAndroid.spec,
            silentExecution: mappedAndroid.silent,
          },
          nextWebSession: activeSession,
        };
      }
    }
    return {
      handled: true,
      reply: pcIntent.reply,
      ttsText: pcIntent.ttsText,
      deviceAction: {
        actionType: "pc_control",
        targetName: pcIntent.targetName,
        pcControl: pcIntent.spec,
        silentExecution: pcIntent.silent,
      },
      nextWebSession: activeSession,
    };
  }

  if (isAndroidClient && !androidScreen && wantsScreenAction(userMessage)) {
    return {
      handled: true,
      reply: "Phone screen control ke liye ek baar Accessibility settings mein ULTRON ON kar dein, Boss!",
      ttsText: "",
      deviceAction: {
        actionType: "android_control",
        targetName: "Accessibility Permission",
        androidControl: { kind: "tap_text", target: userMessage },
        silentExecution: true,
      },
      nextWebSession: activeSession,
    };
  }

  if (androidScreen && (wantsScreenAction(userMessage) || isCompoundOrMultiStepCommand(userMessage))) {
    const androidPlan = await generateAndroidScreenSteps(
      userMessage,
      androidScreen,
      voiceGender,
      history
    );
    if (androidPlan && androidPlan.steps.length > 0) {
      return {
        handled: true,
        reply: androidPlan.reply,
        ttsText: "",
        deviceAction: {
          actionType: "android_control",
          targetName: "Phone Screen Control",
          androidSteps: androidPlan.steps,
          silentExecution: true,
        },
        nextWebSession: activeSession,
      };
    }
  }

  if (pcScreen?.imageBase64 && (wantsScreenAction(userMessage) || isCompoundOrMultiStepCommand(userMessage))) {
    const visionPlan = await generatePcVisionSteps(
      userMessage,
      pcScreen,
      voiceGender,
      history
    );
    if (visionPlan && visionPlan.steps.length > 0) {
      return {
        handled: true,
        reply: visionPlan.reply,
        ttsText: "",
        deviceAction: {
          actionType: "pc_control",
          targetName: "PC Agent Execution",
          pcSteps: visionPlan.steps,
          silentExecution: true,
        },
        nextWebSession: activeSession,
      };
    }
  }

  const ridingCmd = parseRidingModeIntent(userMessage);
  if (ridingCmd) {
    const activate = ridingCmd === "activate";
    return {
      handled: true,
      reply: activate
        ? "Riding Mode activate kar diya hai, Boss! Incoming call aane par main naam bolkar Accept ya Decline puchungi, aur aap voice se kisi ko call ya songs play bol sakte hain."
        : "Riding Mode deactivate kar diya hai, Boss! Safe ride complete.",
      ttsText: activate
        ? "Riding Mode activate कर दिया है Boss! Incoming call का नाम बताकर Accept या Decline पूछूँगी और hands-free songs चलाऊँगी!"
        : "Riding Mode बंद कर दिया है Boss!",
      deviceAction: {
        actionType: "riding_mode",
        targetName: activate ? "Riding Mode ON" : "Riding Mode OFF",
        ridingModeAction: ridingCmd,
      },
      nextWebSession: null,
    };
  }

  const callIntent = parseCallContactIntent(userMessage);
  if (callIntent) {
    if (callIntent.needsTargetAsk) {
      return {
        handled: true,
        reply: "Kisko call lagani hai, Boss? Naam ya number batayein.",
        ttsText: "किसको call लगानी है Boss? नाम या number बताइए!",
        deviceAction: null,
        nextWebSession: {
          site: "phone",
          awaitingStep: "call_target",
          updatedAtIso: nowIso,
        },
      };
    }
    if (callIntent.isRecent) {
      return {
        handled: true,
        reply: `Recent call check karke call laga ${verbRaha}, Boss!`,
        ttsText: `Recent call check करके call लगा रही हूँ Boss!`,
        deviceAction: {
          actionType: "call_contact",
          targetName: "Recent Call",
          contactQuery: "__RECENT_CALL__",
          query: userMessage,
          ...(callIntent.simHint ? { simHint: callIntent.simHint } : {}),
        },
        nextWebSession: null,
      };
    }
    const mergeNote = callIntent.wantsMerge
      ? " (Note: Doosri call dial ho jayegi, Android security ki wajah se Merge button dialer screen par tap karna hoga.)"
      : "";
    return {
      handled: true,
      reply: `${callIntent.contactQuery} ko call laga ${verbRaha}, Boss!${mergeNote}`,
      ttsText: callIntent.wantsMerge
        ? `${callIntent.contactQuery} को call लगा रही हूँ Boss — Android auto-merge allow नहीं करता, screen पर Merge tap कर दें!`
        : `${callIntent.contactQuery} को call लगा रही हूँ Boss!`,
      deviceAction: {
        actionType: "call_contact",
        targetName: callIntent.contactQuery,
        contactQuery: callIntent.contactQuery,
        query: callIntent.contactQuery,
        ...(callIntent.simHint ? { simHint: callIntent.simHint } : {}),
      },
      nextWebSession: null,
    };
  }

  if (wantsMusicPreferenceCommand(userMessage)) {
    return await resolveMusicPreferenceCommand({
      userMessage,
      musicTaste,
      googleAccessToken,
      verbRaha,
      devVerbKar,
      activeSite,
      nowIso,
    });
  }

  const transportCmd = getMediaTransportCommand(userMessage);
  if (transportCmd) {
    const replyMap = {
      previous: "Previous song par shift kar raha hoon, Boss!",
      pause: "Music pause kar diya hai, Boss!",
      play: "Music resume kar raha hoon, Boss!",
    };
    const femMap = {
      previous: "Previous song par shift kar rahi hoon, Boss!",
      pause: "Music pause kar diya hai, Boss!",
      play: "Music resume kar rahi hoon, Boss!",
    };
    return {
      handled: true,
      reply: voiceGender === "female" ? femMap[transportCmd] : replyMap[transportCmd],
      ttsText: voiceGender === "female" ? femMap[transportCmd] : replyMap[transportCmd],
      deviceAction: {
        actionType: "media_control",
        targetName: `Media ${transportCmd}`,
        query: transportCmd,
        mediaCommand: transportCmd,
      },
      nextWebSession: { site: activeSite, awaitingStep: null, updatedAtIso: nowIso },
    };
  }

  if (isSkipOrNextSongRequest(userMessage)) {
    return await resolveFromPersonalFeedOrHistory({
      userMessage,
      history,
      activeSite: inferredSite || activeSite,
      mediaHistory,
      musicTaste,
      memories,
      googleAccessToken,
      verbRaha,
      devVerbKar,
      nowIso,
      forceSkip: true,
      alreadyAskedForSong: alreadyAskedSong,
    });
  }

  const explicitDevice = wantsDeviceAction(userMessage, history, activeSession);
  const looksLikeFollowUp =
    (Boolean(awaitingStep) || alreadyAskedSong) &&
    userMessage.trim().length <= 120 &&
    !/\b(kya haal|kaise ho|mood|sad|tired|thak|ultron\s+tu|thanks|thank you|shukriya)\b/i.test(
      userMessage
    );

  if (!explicitDevice && !looksLikeFollowUp) {
    return null;
  }

  // Case 1 & Case 2: Generic song/feed/playlist/history play OR conversational follow-up like "song play kardo" after discussing YouTube
  if (
    wantsPlaylistOrHistory(userMessage) ||
    isGenericSongRequest(userMessage) ||
    (wasMusicPromptedOrDiscussedRecently(history, activeSession) &&
      isGenericFollowUpPlayRequest(userMessage))
  ) {
    return await resolveFromPersonalFeedOrHistory({
      userMessage,
      history,
      activeSite: inferredSite || activeSite,
      mediaHistory,
      musicTaste,
      memories,
      googleAccessToken,
      verbRaha,
      devVerbKar,
      nowIso,
      ridingMode,
      alreadyAskedForSong: alreadyAskedSong,
      pg13Mode,
    });
  }

  // Case 3: Boss replied directly to an awaiting prompt ("call_target", "song_name" or "site_action")
  if (looksLikeFollowUp && !explicitDevice) {
    if (awaitingStep === "call_target") {
      const simHint = extractSimHintFromCommand(userMessage);
      const wantsRecent =
        /\b(recent(?:\s*(?:call|number|contact|mai|mein|me|pe|par))?|last\s*(?:call|number|person|dialed|missed|received|caller)?|pichl[aei]\s*(?:call|number)?|dubara\s*(?:call)?|doobara\s*(?:call)?|wapas\s*(?:call)?|call\s*back|callback|redial|missed\s*call)\b/i.test(
          userMessage
        );
      const cleanName = wantsRecent
        ? "__RECENT_CALL__"
        : userMessage
            .replace(
              /\b(?:from|via|using|through|se)?\s*(?:sim\s*[12one two]+|(?:first|1st|second|2nd|pehla|pehli|dusra|dusri|doosra|doosri)\s*sim)\s*(?:se|from|via)?\b/gi,
              " "
            )
            .replace(/\b(ko|se|call|dial|karo|lagao|sim\s*1|sim\s*2)\b/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
      if (cleanName.length >= 2) {
        const displayTarget = wantsRecent ? "Recent Call" : cleanName;
        return {
          handled: true,
          reply: wantsRecent
            ? `Recent call check karke call laga ${verbRaha}, Boss!`
            : `${cleanName} ko call laga ${verbRaha}, Boss!`,
          ttsText: wantsRecent
            ? `Recent call check करके call लगा रही हूँ Boss!`
            : `${cleanName} को call लगा रही हूँ Boss!`,
          deviceAction: {
            actionType: "call_contact",
            targetName: displayTarget,
            contactQuery: cleanName,
            query: cleanName,
            ...(simHint ? { simHint } : {}),
          },
          nextWebSession: null,
        };
      }
    }

    if (awaitingStep === "song_name" || alreadyAskedSong || activeSite === "spotify" || activeSite === "youtube music" || activeSite === "jiosaavn") {
      const cleanSong = userMessage.trim();
      const targetSite = inferredSite || activeSite || "youtube";
      const action: DeviceActionSpec = {
        actionType: "play_music",
        targetName: cleanSong,
        appHint: targetSite,
        query: cleanSong,
        siteKey: targetSite,
      };
      await enrichYouTubeMusicAction({
        action,
        siteKey: inferSiteKey(action),
        userMessage,
        googleAccessToken,
        pg13Mode,
        mediaHistory,
      });
      const instant = buildInstantDeviceReply(action, voiceGender);
      return {
        handled: true,
        reply: instant.reply,
        ttsText: instant.ttsText,
        deviceAction: action,
        nextWebSession: { site: targetSite, url: action.url, awaitingStep: null, updatedAtIso: nowIso },
      };
    }

    if (awaitingStep === "site_action") {
      const q = userMessage.trim();
      const targetSite = activeSite || "google";
      const action: DeviceActionSpec = {
        actionType: "search_web",
        targetName: `${q} (${targetSite})`,
        appHint: targetSite,
        query: q,
        siteKey: targetSite,
      };
      const instant = buildInstantDeviceReply(action, voiceGender);
      return {
        handled: true,
        reply: instant.reply,
        ttsText: instant.ttsText,
        deviceAction: action,
        nextWebSession: { site: targetSite, awaitingStep: null, updatedAtIso: nowIso },
      };
    }
  }

  // Case 4: Standard explicit open/play/search parsed via fast schema
  const action = await deviceActionPromise;
  if (!action) return null;

  const siteKey = inferSiteKey(action);
  action.siteKey = siteKey;

  // Hard guard: if LLM returned play_music with NO specific song query (and NOT a trending request), NEVER play random music!
  if (
    action.actionType === "play_music" &&
    !action.query?.trim() &&
    !action.url?.trim() &&
    !isTrendingMusicQuery(userMessage)
  ) {
    return await resolveFromPersonalFeedOrHistory({
      userMessage,
      history,
      activeSite: action.appHint || siteKey || inferredSite || activeSite,
      mediaHistory,
      musicTaste,
      memories,
      googleAccessToken,
      verbRaha,
      devVerbKar,
      nowIso,
      alreadyAskedForSong: alreadyAskedSong,
    });
  }

  // Enrich play_music with live trending resolution + exact YouTube Mix Radio URL
  if (
    action.actionType === "play_music" &&
    (action.query || isTrendingMusicQuery(userMessage)) &&
    !action.url
  ) {
    await enrichYouTubeMusicAction({
      action,
      siteKey,
      userMessage,
      googleAccessToken,
      pg13Mode,
      mediaHistory,
    });
  }

  // If Boss asked to open a web platform cleanly (without a query), ask what to do next!
  const isBareOpen =
    (action.actionType === "open_url" || action.actionType === "open_app") &&
    !action.query;
  const interactiveSites = new Set([
    "youtube",
    "youtube music",
    "google",
    "spotify",
    "jiosaavn",
    "amazon",
    "flipkart",
    "github",
    "wikipedia",
    "maps",
    "technowiz",
  ]);

  if (isBareOpen && interactiveSites.has(siteKey)) {
    const isMusicSite =
      siteKey === "spotify" ||
      siteKey === "youtube music" ||
      siteKey === "jiosaavn";
    const followStep = isMusicSite ? "song_name" : "site_action";
    action.followUpStep = followStep;

    const askTail =
      siteKey === "youtube"
        ? "Batayein kya play ya search karna hai?"
        : siteKey === "google"
        ? "Batayein kya search karwana hai?"
        : isMusicSite
        ? "Kaunsa song ya playlist play karun?"
        : siteKey === "amazon" || siteKey === "flipkart"
        ? "Koi product search karun kya?"
        : "Is par kya check ya search karna hai?";

    const devAskTail =
      siteKey === "youtube"
        ? "बताइए क्या play या search करना है?"
        : siteKey === "google"
        ? "बताइए क्या search करवाना है?"
        : isMusicSite
        ? "कौनसा song या playlist play करूँ?"
        : siteKey === "amazon" || siteKey === "flipkart"
        ? "कोई product search करूँ क्या?"
        : "इस पर क्या check या search करना है?";

    return {
      handled: true,
      reply: `${action.targetName} ${verbKhol}, Boss! ${askTail}`,
      ttsText: `${action.targetName} खोल दिया है Boss! ${devAskTail}`,
      deviceAction: action,
      nextWebSession: {
        site: action.appHint || siteKey,
        url: action.url,
        awaitingStep: followStep,
        updatedAtIso: nowIso,
      },
    };
  }

  if (
    action.actionType === "open_app" ||
    action.actionType === "open_url" ||
    action.actionType === "media_control"
  ) {
    action.silentExecution = true;
  }

  const instant = buildInstantDeviceReply(action, voiceGender);
  return {
    handled: true,
    reply: instant.reply,
    ttsText: action.silentExecution ? "" : instant.ttsText,
    deviceAction: action,
    nextWebSession: {
      site: siteKey,
      url: action.url,
      awaitingStep: null,
      updatedAtIso: nowIso,
    },
  };
}

async function generateStandaloneDocumentSpec(
  userMessage: string,
  recentHistoryText: string,
  technoWizContext: string,
  attachments: ChatAttachment[],
  pg13Mode = true,
  persistedFileContext = "",
  ragContextBlock = "",
  styleTemplate?: import("@/lib/types").DocxStyleTemplate,
  liveWebContext = ""
): Promise<DocumentDraftSpec | null> {
  try {
    const wantsWordDocx = /\b(word|docx|vote\s*file|world\s*file|ward\s*file)\b/i.test(
      `${userMessage}\n${recentHistoryText}`
    );
    const hasLeadOrEmailData =
      /\b(lead|leads|email|mail|mel|subject|body|row|outreach|xlsx|csv)\b/i.test(
        `${userMessage}\n${persistedFileContext}\n${ragContextBlock}\n${attachments.map((a) => a.name).join(" ")}`
      );
    const wantsTemplateMirror =
      /\b(jaise\s*is(?:me|s|mein)|same\s*(?:format|template|style|structure|tarah|layout)|similar\s*to|is\s*file\s*jais[aei]|iske\s*jaisa|waise\s*(?:hi)?|copy\s*(?:this|format)|template|follow\s*this|mirror)\b/i.test(
        `${userMessage}\n${recentHistoryText}`
      ) || Boolean(styleTemplate);

    const prompt = [
      technoWizContext || "",
      ragContextBlock
        ? `RETRIEVED KNOWLEDGE VAULT TEMPLATES / DOCS:\n${ragContextBlock}`
        : "",
      liveWebContext
        ? `LIVE WEB SEARCH & TRENDS DATA:\n${liveWebContext.slice(0, 2600)}`
        : "",
      persistedFileContext
        ? `REFERENCE / UPLOADED SPREADSHEET OR DOCUMENT STRUCTURE:\n${persistedFileContext}`
        : "",
      recentHistoryText ? `Recent chat:\n${recentHistoryText}` : "",
      `Boss request: ${userMessage}`,
      wantsWordDocx
        ? "IMPORTANT FORMAT: Set format to 'docx'."
        : "Generate a rich, client-ready structured document matching Boss's requested format (pdf, docx, or pptx).",
      wantsTemplateMirror
        ? "TEMPLATE MIRRORING MODE ACTIVE: Strictly mirror the EXACT section headings order, paragraph structure, bullet patterns, tone, and [TABLE] column headers of the uploaded reference Word document or retrieved RAG Vault template! Replace the example topic/client details with Boss's new topic/content — do NOT substitute a generic template."
        : hasLeadOrEmailData
        ? "CRITICAL REQUIREMENT: If leads/contacts/businesses/spreadsheet rows are present in THIS request's data, include EVERY SINGLE matching business/lead (do NOT drop or summarize into 3-4 samples) with its exact Business Name, Phone/Contact Number (if present), Email address (or tailored suggested outreach email/draft if email isn't in raw text), Custom Subject Line, and Full Copy-Pasteable Personalized Email Body tailored to TechnoWiz (technowiz.dev & technowiz.pythonanywhere.com). Format them in a clean structured `table` OR individual per-business sections. STRICT CONTEXT ISOLATION: Use ONLY the leads/businesses belonging to THIS current request/file — NEVER mix unrelated earlier leads from old chat turns unless Boss explicitly asked to combine them!"
        : "Include 5-8 thorough sections/slides with concrete deliverables, timelines, or KPIs. STRICT CONTEXT ISOLATION: Only include content relevant to Boss's current request, never mix unrelated earlier tasks.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const input = buildMultimodalInput(prompt, attachments, []);
    const res = await createInteractionWithFallback({
      input,
      fastMode: true,
      generation_config: {
        max_output_tokens: hasLeadOrEmailData || wantsTemplateMirror ? 7000 : 3500,
      },
      system_instruction:
        "You are ULTRON's executive document architect for TechnoWiz (technowiz.dev & technowiz.pythonanywhere.com). Output ONLY valid structured JSON matching the schema. When a reference Word template is provided, mirror its exact headings, tables, and structure; when spreadsheet rows or leads are provided, preserve EVERY lead's exact email address and write complete ready-to-send outreach emails." +
        (pg13Mode ? ` ${PG13_SYSTEM_RULE}` : ""),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: DOC_ONLY_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<{
      format?: DocumentFormat;
      filename?: string;
      title?: string;
      subtitle?: string;
      sections?: DocumentDraftSpec["sections"];
    }>(res.output_text);

    if (!parsed?.title || !Array.isArray(parsed.sections) || parsed.sections.length === 0) {
      return null;
    }

    const format: DocumentFormat =
      wantsWordDocx
        ? "docx"
        : parsed.format === "docx" || parsed.format === "pptx"
          ? parsed.format
          : "pdf";

    const spec: DocumentDraftSpec = {
      format,
      filename: sanitizeFilename(parsed.filename || parsed.title, format),
      title: parsed.title.trim(),
      subtitle: parsed.subtitle?.trim() || undefined,
      author: "TechnoWiz / ULTRON AI",
      sections: parsed.sections
        .filter(
          (s) =>
            s &&
            (s.heading ||
              s.body ||
              (s.bullets && s.bullets.length > 0) ||
              (s.table?.headers?.length && s.table?.rows?.length))
        )
        .slice(0, 45),
      ...(styleTemplate ? { styleTemplate } : {}),
    };
    if (spec.sections.length === 0) return null;
    spec.downloadToken = signDocumentSpec(spec);
    return spec;
  } catch {
    return null;
  }
}

async function generateStandaloneUiDesign(
  userMessage: string,
  recentHistoryText: string,
  technoWizContext: string,
  attachments: ChatAttachment[],
  pg13Mode = true
): Promise<UiDesignSpec | null> {
  try {
    const prompt = [
      technoWizContext || "",
      recentHistoryText ? `Recent chat:\n${recentHistoryText}` : "",
      `Design Request from Boss: ${userMessage}`,
      `Build a COMPLETE, agency-grade interactive UI/UX prototype ready to preview inside an iframe.
REQUIREMENTS:
- If Boss asked for multiple concepts/industries (e.g. Gym + Fintech + E-commerce), include sleek interactive tab switcher buttons at the top so Boss and the client can click between every full interactive UI screen live!
- Use Tailwind CSS CDN (<script src="https://cdn.tailwindcss.com"></script>) + Google Fonts + subtle Alpine/vanilla JS interactions (working tabs, modal/cart drawer/toggle buttons, KPI cards, realistic data).
- Top 3 metadata lines FIRST, followed immediately by raw HTML starting with <!DOCTYPE html> and ending with </html> (NO markdown prose after </html>):
TITLE: <3-7 word prototype title>
VIEWPORT: <desktop or mobile>
SUMMARY: <1 concise sentence summarizing palette, UX hierarchy, and interactive flows>
<!DOCTYPE html>
<html>...</html>`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const input = buildMultimodalInput(prompt, attachments, []);
    const res = await createInteractionWithFallback({
      input,
      fastMode: true,
      generation_config: { max_output_tokens: 4500 },
      system_instruction:
        "You are ULTRON acting as Principal UI/UX Product Designer for TechnoWiz (technowiz.dev). Output ONLY the 3 header metadata lines followed directly by complete responsive HTML5 + Tailwind CDN code." +
        (pg13Mode ? ` ${PG13_SYSTEM_RULE}` : ""),
    });

    const raw = res.output_text || "";
    const titleMatch = raw.match(/^\s*TITLE:\s*(.+)$/im);
    const viewportMatch = raw.match(/^\s*VIEWPORT:\s*(mobile|desktop)/im);
    const summaryMatch = raw.match(/^\s*SUMMARY:\s*(.+)$/im);

    const fencedHtml = raw.match(/```html\s*([\s\S]*?)```/i)?.[1];
    const sourceText = fencedHtml || raw;
    let htmlCode =
      sourceText.match(/<!DOCTYPE html[\s\S]*<\/html>/i)?.[0] ||
      sourceText.match(/<html[\s\S]*<\/html>/i)?.[0] ||
      "";

    if (!htmlCode) {
      const fragment = sourceText
        .replace(/^\s*(?:TITLE|VIEWPORT|SUMMARY):.*$/gim, "")
        .trim();
      if (fragment.includes("<div") || fragment.includes("<section") || fragment.includes("<main")) {
        htmlCode = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-slate-950 text-white antialiased">${fragment}</body></html>`;
      }
    }

    if (!htmlCode || htmlCode.trim().length < 120) {
      return null;
    }

    const htmlTitle =
      htmlCode.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || "";

    return {
      title:
        titleMatch?.[1]?.trim() ||
        htmlTitle ||
        "TechnoWiz Client UI/UX Prototype",
      summary:
        summaryMatch?.[1]?.trim() ||
        "Interactive responsive Tailwind UI/UX prototype generated by ULTRON.",
      viewport:
        viewportMatch?.[1]?.toLowerCase() === "mobile" ? "mobile" : "desktop",
      htmlCode: htmlCode.trim(),
    };
  } catch {
    return null;
  }
}

function buildMultimodalInput(
  promptText: string,
  attachments: ChatAttachment[],
  extraVisualParts: UltronContentPart[]
): string | UltronContentPart[] {
  const parts: UltronContentPart[] = [];
  const textNotes: string[] = [];

  for (const att of attachments) {
    if (!att) continue;
    if (att.kind === "text" && att.textContent) {
      textNotes.push(
        `[ATTACHED FILE: ${att.name} (${att.mimeType})]\n${att.textContent.slice(0, 24000)}`
      );
      continue;
    }
    if (!att.dataBase64) continue;
    const rawBase64 = att.dataBase64.replace(/^data:[^;]+;base64,/, "");
    if (!rawBase64) continue;

    if (att.kind === "image") {
      parts.push({ type: "image", data: rawBase64, mime_type: att.mimeType });
    } else if (att.kind === "document") {
      parts.push({ type: "document", data: rawBase64, mime_type: att.mimeType });
    } else if (att.kind === "audio") {
      parts.push({ type: "audio", data: rawBase64, mime_type: att.mimeType });
    } else if (att.kind === "video") {
      parts.push({ type: "video", data: rawBase64, mime_type: att.mimeType });
    }
  }

  for (const vp of extraVisualParts) {
    parts.push(vp);
  }

  const combinedText =
    textNotes.length > 0
      ? `${promptText}\n\nATTACHED TEXT FILES:\n${textNotes.join("\n\n")}`
      : promptText;

  if (parts.length === 0) {
    return combinedText;
  }

  return [{ type: "text", text: combinedText }, ...parts];
}

async function fetchIgChatThumbnails(
  media: Array<{
    mediaProductType?: string;
    mediaType: string;
    caption: string;
    thumbnailUrl?: string;
    views?: number;
    likeCount: number;
  }>,
  limit = 2
): Promise<UltronContentPart[]> {
  const sorted = [...media]
    .filter((m) => Boolean(m.thumbnailUrl))
    .sort(
      (a, b) =>
        (b.views ?? b.likeCount) - (a.views ?? a.likeCount)
    )
    .slice(0, limit);

  const out: UltronContentPart[] = [];
  await Promise.all(
    sorted.map(async (item) => {
      if (!item.thumbnailUrl) return;
      try {
        const resp = await fetch(item.thumbnailUrl, {
          signal: AbortSignal.timeout(2000),
        });
        if (!resp.ok) return;
        const mime = resp.headers.get("content-type")?.split(";")[0] || "image/jpeg";
        if (!mime.startsWith("image/")) return;
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 320_000) return;
        out.push({
          type: "text",
          text: `[IG Visual Frame (${item.mediaProductType || item.mediaType}, views=${item.views ?? "N/A"}, likes=${item.likeCount}): "${item.caption.slice(0, 70)}"]`,
        });
        out.push({
          type: "image",
          data: buf.toString("base64"),
          mime_type: mime,
        });
      } catch {
        // Ignore transient thumbnail timeouts
      }
    })
  );
  return out;
}

async function transcribeVoiceCommandAudio(
  audioBase64: string,
  mimeType = "audio/wav",
  fallbackHint = "",
  wakeWord = "Ultron",
  requireExplicitWake = false
): Promise<{ heardWake: boolean; onlyWake: boolean; command: string }> {
  const cleanB64 = audioBase64.replace(/^data:[^;]+;base64,/, "").trim();
  if (!cleanB64) {
    const cleanHint = fallbackHint.trim();
    return {
      heardWake: !requireExplicitWake,
      onlyWake: !cleanHint,
      command: cleanHint,
    };
  }
  const safeWake = wakeWord.trim() || "Ultron";

  try {
    const instruction = requireExplicitWake
      ? `Listen carefully to this short Indian English / Hinglish / Hindi microphone audio. Decide if the speaker addressed assistant "${safeWake}" (variations: "Hey ${safeWake}", "${safeWake}", "Ok ${safeWake}", "Suno ${safeWake}", "Hello ${safeWake}", "Altron"). ` +
        `If "${safeWake}" was NOT spoken clearly, set heard_wake=false, is_wake_only=false, command="". ` +
        `If addressed to "${safeWake}" with nothing else (or filler like haan/hello), set heard_wake=true, is_wake_only=true, command="". ` +
        `If addressed to "${safeWake}" followed by a command/question, set heard_wake=true, is_wake_only=false, and write the stripped command in clean natural Roman Hinglish/English.`
      : `Listen carefully to this short Indian English / Hinglish / Hindi voice audio directed to AI assistant ${safeWake}. ` +
        "Transcribe what the user actually said cleanly in natural Roman Hinglish/English (transliterate Hindi words to natural Roman Hinglish, keep song/app/person names accurate). " +
        `Strip any leading wake phrase like 'Hey ${safeWake}', '${safeWake}', 'Ok ${safeWake}', 'Suno ${safeWake}'. ` +
        `If the user ONLY spoke the wake word ('${safeWake}' / 'Hey ${safeWake}') or silence/noise with no follow-up command, set is_wake_only=true and command=''.` +
        (fallbackHint.trim()
          ? ` Rough local phonetic hint (may contain errors): "${fallbackHint.trim()}".`
          : "");

    const result = await createInteractionWithFallback({
      input: [
        {
          type: "text",
          text: instruction,
        },
        {
          type: "audio",
          data: cleanB64,
          mime_type: mimeType || "audio/wav",
        },
      ],
      fastMode: true,
      generation_config: {
        thinking_level: "minimal",
        max_output_tokens: 100,
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            heard_wake: { type: "boolean" },
            is_wake_only: { type: "boolean" },
            command: { type: "string" },
          },
          required: ["heard_wake", "is_wake_only", "command"],
        },
      },
    });

    const parsed = safeParseJsonFromText<{
      heard_wake?: boolean;
      is_wake_only?: boolean;
      command?: string;
    }>(result.output_text);

    const cmd = (parsed?.command || "").trim();
    const heardWake = requireExplicitWake ? Boolean(parsed?.heard_wake) : true;
    if (requireExplicitWake && !heardWake) {
      return { heardWake: false, onlyWake: false, command: "" };
    }
    const wakeOnly = Boolean(parsed?.is_wake_only) || !cmd;
    if (wakeOnly) {
      return { heardWake: true, onlyWake: true, command: "" };
    }
    return { heardWake: true, onlyWake: false, command: cmd };
  } catch {
    const cleanHint = fallbackHint.trim();
    return {
      heardWake: !requireExplicitWake,
      onlyWake: !cleanHint,
      command: cleanHint,
    };
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      audioBase64?: string;
      audioMimeType?: string;
      wakeProbe?: boolean;
      history?: ChatTurnInput[];
      memories?: MemoryItem[];
      attachments?: ChatAttachment[];
      timeZone?: string;
      previousInteractionId?: string | null;
      voiceGender?: VoiceGender;
      webSession?: ActiveWebSession | null;
      mediaHistory?: MediaHistoryItem[];
      musicTaste?: MusicTasteSeed[];
      ridingMode?: boolean;
      pg13Mode?: boolean;
      wakeWord?: string;
      fileContext?: string;
      docStyleTemplate?: import("@/lib/types").DocxStyleTemplate;
      ragDocs?: import("@/lib/types").RagDocument[];
      chatRag?: import("@/lib/types").ChatRagEntry[];
      pcScreen?: PcScreenSnapshot | null;
      androidScreen?: AndroidScreenSnapshot | null;
      clientPlatform?: "android" | "desktop" | "web";
    };

    const pg13Mode = body.pg13Mode !== false;
    const activeWakeWord = body.wakeWord?.trim() || "Ultron";
    const clientPlatform =
      body.clientPlatform === "android" || body.androidScreen
        ? "android"
        : body.clientPlatform === "desktop" || body.pcScreen
        ? "desktop"
        : "web";

    if (body.wakeProbe && body.audioBase64 && body.audioBase64.trim().length > 20) {
      const probe = await transcribeVoiceCommandAudio(
        body.audioBase64,
        body.audioMimeType || "audio/wav",
        "",
        activeWakeWord,
        true
      );
      return NextResponse.json({
        wakeProbeHandled: true,
        heardWake: probe.heardWake,
        onlyWake: probe.onlyWake,
        command: pg13Mode ? sanitizePg13Text(probe.command) : probe.command,
      });
    }

    const pcScreen =
      body.pcScreen && body.pcScreen.imageBase64 ? body.pcScreen : null;
    const androidScreen =
      body.androidScreen &&
      (body.androidScreen.screenText ||
        body.androidScreen.imageBase64 ||
        body.androidScreen.uiElements?.length)
        ? body.androidScreen
        : null;
    const rawAttachments = Array.isArray(body.attachments)
      ? body.attachments.slice(0, 4)
      : [];
    const ragDocs = Array.isArray(body.ragDocs) ? body.ragDocs.slice(0, 12) : [];
    const chatRag = Array.isArray(body.chatRag) ? body.chatRag.slice(0, 42) : [];

    // Convert Office binary attachments (.xlsx/.docx/.pptx) + text attachments into clean readable text
    // AND preserve reference .docx styling/table structure across turns.
    const extractedNotes: string[] = [];
    let extractedStyleTemplate: import("@/lib/types").DocxStyleTemplate | undefined;
    const attachments: ChatAttachment[] = rawAttachments.map((att) => {
      if (!att) return att;
      if (att.kind === "text" && att.textContent) {
        extractedNotes.push(`[FILE: ${att.name}]\n${att.textContent.slice(0, 14000)}`);
        return att;
      }
      if (att.dataBase64) {
        const extracted = extractOfficeAttachmentDetails(
          att.name,
          att.mimeType,
          att.dataBase64
        );
        if (extracted.styleHints && !extractedStyleTemplate) {
          extractedStyleTemplate = {
            ...(extracted.styleHints.accentHex
              ? { accentHex: extracted.styleHints.accentHex }
              : {}),
            ...(extracted.styleHints.headerBgHex
              ? { headerBgHex: extracted.styleHints.headerBgHex }
              : {}),
            ...(extracted.styleHints.fontFamily
              ? { fontFamily: extracted.styleHints.fontFamily }
              : {}),
            ...(extracted.styleHints.headerTagline
              ? { headerTagline: extracted.styleHints.headerTagline }
              : {}),
            ...(extracted.styleHints.footerText
              ? { footerText: extracted.styleHints.footerText }
              : {}),
            hideDefaultBrandBanner: true,
          };
        }
        if (extracted.text) {
          extractedNotes.push(`[FILE: ${att.name}]\n${extracted.text.slice(0, 16000)}`);
          return {
            ...att,
            kind: "text",
            textContent: extracted.text,
            dataBase64: undefined,
          };
        }
      }
      return att;
    });
    const rawMsg = body.message?.trim() || "";
    const newlyExtractedFileContext = (
      extractedNotes.length > 0
        ? extractedNotes.join("\n\n")
        : rawMsg.length > 380
        ? `[PASTED DATA FROM BOSS]:\n${rawMsg}`
        : ""
    ).slice(0, 18000);
    const referencesEarlierFileOrThread =
      /\b(excel|sheet|csv|uploaded\s*file|pichl[aei]\s*(?:file|leads?|list|batch)|puran[aei]\s*(?:file|leads?)|pehle\s*wal[aei]|merge\s*with|combine\s*with|add\s*to\s*previous|jaise\s*is(?:me|s|mein)|same\s*format|same\s*template)\b/i.test(
        rawMsg
      );
    const isFreshStandaloneDataset =
      extractedNotes.length > 0 ||
      (rawMsg.length > 380 && !referencesEarlierFileOrThread);

    const persistedFileContext = (
      newlyExtractedFileContext ||
      (isFreshStandaloneDataset ? "" : body.fileContext || "")
    ).slice(0, 18000);
    let activeStyleTemplate =
      extractedStyleTemplate ||
      (isFreshStandaloneDataset ? undefined : body.docStyleTemplate);
    let msgForTurn = rawMsg;
    let transcribedCommand: string | undefined;

    if (body.audioBase64 && body.audioBase64.trim().length > 20) {
      const stt = await transcribeVoiceCommandAudio(
        body.audioBase64,
        body.audioMimeType || "audio/wav",
        msgForTurn,
        activeWakeWord
      );
      if (stt.onlyWake) {
        return NextResponse.json({
          onlyWake: true,
          transcript: "",
          reply: "Haan Boss?",
          ttsText: "Haan Boss?",
        });
      }
      msgForTurn = pg13Mode ? sanitizePg13Text(stt.command) : stt.command;
      transcribedCommand = msgForTurn;
    }

    if (!msgForTurn && attachments.length === 0) {
      return NextResponse.json(
        { error: "Message or attachment is required" },
        { status: 400 }
      );
    }
    const userMessage =
      (pg13Mode ? sanitizePg13Text(msgForTurn) : msgForTurn) ||
      "Analyze the attached file(s) and guide me cleanly, Boss.";

    const wantStream = req.nextUrl.searchParams.get("stream") === "1";
    const voiceGender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";

    if (pg13Mode && isExplicitOrAdultQuery(userMessage)) {
      const refusal = buildPg13Refusal(voiceGender);
      if (wantStream) {
        const encoder = new TextEncoder();
        const safeStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `event: delta\ndata: ${JSON.stringify({ text: refusal.reply })}\n\n`
              )
            );
            controller.enqueue(
              encoder.encode(
                `event: done\ndata: ${JSON.stringify({
                  reply: refusal.reply,
                  ttsText: refusal.ttsText,
                  interactionId: body.previousInteractionId || undefined,
                  extractedMemories: [],
                  calendarAction: null,
                  reminderAction: null,
                  documentAction: null,
                  uiDesignAction: null,
                  deviceAction: null,
                  webSession: null,
                  sources: [],
                })}\n\n`
              )
            );
            controller.close();
          },
        });
        return new Response(safeStream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        });
      }
      return NextResponse.json({
        reply: refusal.reply,
        ttsText: refusal.ttsText,
        ...(transcribedCommand ? { transcript: transcribedCommand } : {}),
        interactionId: body.previousInteractionId || undefined,
        extractedMemories: [],
        calendarAction: null,
        reminderAction: null,
        documentAction: null,
        uiDesignAction: null,
        deviceAction: null,
        webSession: null,
        sources: [],
      });
    }
    const timeZone = body.timeZone || "Asia/Kolkata";
    const memories = Array.isArray(body.memories) ? body.memories : [];
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const mediaHistory = Array.isArray(body.mediaHistory)
      ? body.mediaHistory.slice(0, 20)
      : [];
    const musicTaste = Array.isArray(body.musicTaste)
      ? body.musicTaste.slice(0, 24)
      : [];
    const rawWebSession = body.webSession || null;
    const isFreshWebSession =
      Boolean(rawWebSession?.site) &&
      (!rawWebSession?.updatedAtIso ||
        Date.now() - new Date(rawWebSession.updatedAtIso).getTime() <
          10 * 60 * 1000);
    const activeWebSession: ActiveWebSession | null = isFreshWebSession
      ? rawWebSession
      : null;

    const [{ session, refreshed }, { session: igSession, refreshed: igRefreshed }] =
      await Promise.all([getValidGoogleSession(), getValidInstagramSession()]);
    const authStatus = getAuthStatusFromSession(session);

    const needsCalendarLookup =
      /\b(calendar|meeting|meetings|schedule|event|events|aaj|kal|today|tomorrow|busy|free|slot)\b/i.test(
        userMessage
      );

    const wantsDoc = wantsDocumentExport(userMessage, history);
    const wantsUi = wantsUiDesignPrototype(userMessage);
    const wantsReminder = wantsReminderCreation(userMessage);
    const hasFollowUpAwaiting =
      Boolean(activeWebSession?.awaitingStep) ||
      wasUltronAskingForSong(history, activeWebSession);
    const wantsDevice =
      !wantsDoc &&
      !wantsUi &&
      !wantsReminder &&
      (wantsDeviceAction(userMessage, history, activeWebSession) ||
        (Boolean(pcScreen?.imageBase64) &&
          (wantsScreenAction(userMessage) || isCompoundOrMultiStepCommand(userMessage))) ||
        (Boolean(androidScreen) &&
          (wantsScreenAction(userMessage) || isCompoundOrMultiStepCommand(userMessage))) ||
        (hasFollowUpAwaiting &&
          userMessage.trim().length <= 120 &&
          !needsCalendarLookup));

    const hasAnalyticsAsk =
      /\b(views?|clicks?|impressions?|subscribers?|followers?|analytics|audit|insights?|growth|ideas?|seo|stats?|report)\b/i.test(
        userMessage
      );

    const hasCreatorTerms =
      /\b(hashtags?|captions?|reels?|shorts?|thumbnails?|subscribers?|followers?|content ideas?|views improve|views badha|viral|reach badh)\b/i.test(
        userMessage
      );
    const needsYouTubeLookup =
      (!wantsDevice || hasAnalyticsAsk) &&
      (/\b(youtube|yt|channel|subscribers?|videos?|shorts?|thumbnails?)\b/i.test(
        userMessage
      ) ||
        hasCreatorTerms);
    const needsInstagramLookup =
      (!wantsDevice || hasAnalyticsAsk) &&
      (/\b(instagram|insta|ig|reels?|carousel|followers?|ig bio)\b/i.test(
        userMessage
      ) ||
        hasCreatorTerms);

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
      (!wantsDevice || hasAnalyticsAsk) &&
      (/\b(search console|gsc|seo|ctr|impressions?|organic traffic|site traffic|web traffic|website traffic|ranking)\b/i.test(
        userMessage
      ) ||
        /\b(kitn[aei]\s+clicks?|naye\s+clicks?|new\s+clicks?)\b/i.test(
          userMessage
        ) ||
        (hasSiteTerms && (hasGscMetricTerms || hasClickOrTrafficTerms)));

    const wantsTechnoWiz =
      (!wantsDevice || /\btechnowiz\b/i.test(userMessage)) &&
      (needsTechnoWizContext(userMessage) ||
        needsInstagramLookup ||
        needsYouTubeLookup ||
        wantsDoc ||
        wantsUi);

    const explicitWebOrTrendRe =
      /https?:\/\/|\b(news|headline|latest|khabar|weather|mausam|temperature|price|rate|gold|silver|petrol|diesel|stock|nifty|sensex|usd|inr|bitcoin|ipo|budget|rbi|tax|score|cricket|ipl|search\s+web|google\s+kar|search\s+kar|web\s*pe|internet|online\s*check|trending|trend|trends|viral|aajkal|charts?|top\s*songs?|hit\s*songs?|reels?\s*ideas?|content\s*ideas?|kya\s*chal\s*raha|competitor|market\s+research|jankari|details?|specs?|features?|launch|released?|openai|anthropic|claude|gemini|iphone|samsung|2024|2025|2026|2027)\b/i;

    const skipLiveWeb =
      wantsDevice ||
      ((needsSearchConsoleLookup ||
        needsYouTubeLookup ||
        needsInstagramLookup ||
        needsCalendarLookup ||
        wantsUi ||
        wantsDoc) &&
        !explicitWebOrTrendRe.test(userMessage));

    const [liveWeb, technoWiz, calendarResult, gscSummary, ytData, igData, ragQueryEmbedding] =
      await Promise.all([
        skipLiveWeb
          ? Promise.resolve({ contextText: "", sources: [] })
          : gatherLiveWebContext(userMessage, pg13Mode),
        wantsTechnoWiz
          ? fetchTechnoWizContext().catch(() => ({
              contextText: "",
              sources: [],
            }))
          : Promise.resolve({ contextText: "", sources: [] }),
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
        (ragDocs.length > 0 ||
          chatRag.length > 0 ||
          memories.some(
            (m) => Array.isArray(m.embedding) && m.embedding.length > 0
          )) &&
        (!wantsDevice ||
          /\b(yaad|kal|parso|pichl|woh|puran|kya\s*kaha|baat|pehle)\b/i.test(
            userMessage
          ))
          ? embedSingleQuery(userMessage).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);

    const ragHits =
      ragDocs.length > 0 && !wantsDevice
        ? rankRagHits({
            query: userMessage,
            queryEmbedding: ragQueryEmbedding,
            docs: ragDocs,
            topK: 5,
          }).filter((h) => h.score > 0.12 || ragDocs.length <= 2)
        : [];

    const ragContextBlock =
      ragHits.length > 0
        ? ragHits
            .map(
              (h, idx) =>
                `[RAG Match ${idx + 1} | Doc: ${h.docTitle} (${h.fileName})${
                  h.heading ? ` | Section: ${h.heading}` : ""
                } | Score: ${h.score}]\n${h.text}`
            )
            .join("\n\n")
        : "";

    const chatRagHits =
      chatRag.length > 0 && !isFreshStandaloneDataset
        ? rankChatRagHits({
            query: userMessage,
            queryEmbedding: ragQueryEmbedding,
            entries: chatRag,
            topK: 5,
          })
        : [];

    const chatRagBlock =
      chatRagHits.length > 0
        ? chatRagHits
            .map(
              (h, idx) =>
                `[Past Chat ${idx + 1} (${h.createdAtIso.slice(0, 10)}) | Score: ${h.score}]\n${h.summaryText}`
            )
            .join("\n\n")
        : "";

    if (!activeStyleTemplate && ragHits.length > 0) {
      const styleHit = ragHits.find((h) => Boolean(h.styleTemplate));
      if (styleHit?.styleTemplate) {
        activeStyleTemplate = styleHit.styleTemplate;
      }
    }

    const wantsVisualIgFrames =
      igData &&
      !("error" in igData) &&
      attachments.length === 0 &&
      /\b(reel|reels|thumbnail|visual|video|dekh|analyze|improve|hook)\b/i.test(
        userMessage
      );

    const igVisualParts = wantsVisualIgFrames
      ? await fetchIgChatThumbnails(igData.media, 1)
      : [];

    const extraVisualParts: UltronContentPart[] = [...igVisualParts];
    if (pcScreen?.imageBase64) {
      extraVisualParts.push({
        type: "image",
        data: pcScreen.imageBase64.replace(/^data:[^;]+;base64,/, ""),
        mime_type: "image/jpeg",
      });
    } else if (androidScreen?.imageBase64) {
      extraVisualParts.push({
        type: "image",
        data: androidScreen.imageBase64.replace(/^data:[^;]+;base64,/, ""),
        mime_type: "image/jpeg",
      });
    }

    const historySliceCount = isFreshStandaloneDataset ? 0 : 6;
    const recentHistoryText =
      historySliceCount > 0
        ? history
            .slice(-historySliceCount)
            .map(
              (h) =>
                `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text.slice(0, 260)}`
            )
            .join("\n")
        : "";

    const compactHistoryForTools = isFreshStandaloneDataset
      ? ""
      : history
          .slice(-2)
          .map(
            (h) =>
              `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text.slice(0, 180)}`
          )
          .join("\n");

    // Launch dedicated UI/UX Prototype & Document builders in parallel when requested
    const uiDesignPromise = wantsUi
      ? generateStandaloneUiDesign(
          userMessage,
          compactHistoryForTools,
          technoWiz.contextText,
          attachments,
          pg13Mode
        )
      : Promise.resolve<UiDesignSpec | null>(null);

    const docPromise = wantsDoc
      ? generateStandaloneDocumentSpec(
          userMessage,
          compactHistoryForTools,
          technoWiz.contextText,
          attachments,
          pg13Mode,
          persistedFileContext,
          ragContextBlock,
          activeStyleTemplate,
          liveWeb.contextText
        )
      : Promise.resolve<DocumentDraftSpec | null>(null);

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

    const nowIsoParts = new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .format(new Date())
      .replace(" ", "T");
    const nowIsoInTz =
      timeZone === "Asia/Kolkata" ? `${nowIsoParts}+05:30` : nowIsoParts;

    const reminderPromise = wantsReminder
      ? generateStandaloneReminder(userMessage, nowFormatted, nowIsoInTz, timeZone)
      : Promise.resolve<ReminderItem | null>(null);

    const deviceActionPromise =
      wantsDevice &&
      !isGenericFollowUpPlayRequest(userMessage) &&
      !wantsPlaylistOrHistory(userMessage) &&
      !isSkipOrNextSongRequest(userMessage) &&
      !getMediaTransportCommand(userMessage) &&
      !parseRidingModeIntent(userMessage) &&
      !parseCallContactIntent(userMessage) &&
      !wantsMusicPreferenceCommand(userMessage) &&
      !isCancelFollowUp(userMessage)
        ? generateStandaloneDeviceAction(
            userMessage,
            recentHistoryText,
            activeWebSession
          )
        : Promise.resolve<DeviceActionSpec | null>(null);

    const rankedMemories = rankMemoriesHybrid({
      query: userMessage,
      queryEmbedding: ragQueryEmbedding,
      memories,
      limit: 10,
    });

    const memoryBlock =
      rankedMemories.length > 0
        ? rankedMemories
            .map((m) => `- [${m.category}] ${m.key}: ${m.value.slice(0, 140)}`)
            .join("\n")
        : "None.";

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

    const sessionSummaryHint =
      activeWebSession?.site || mediaHistory[0]?.title
        ? `SESSION CONTEXT: Active App/Site=${activeWebSession?.site || "none"}${
            mediaHistory[0]?.title ? ` | Last Played Media=${mediaHistory[0].title}` : ""
          }`
        : "";

    const pcScreenContext = pcScreen
      ? `LIVE PC SCREEN CAPTURE (${pcScreen.width}x${pcScreen.height}, Active Window: "${pcScreen.activeWindow || "Desktop"}", Cursor: (${pcScreen.cursorX},${pcScreen.cursorY})):\n${
          pcScreen.uiElements?.length
            ? `Visible UI Elements:\n${pcScreen.uiElements
                .slice(0, 20)
                .map((el) => `- [${el.role}] "${el.name}" @ (${el.x},${el.y})`)
                .join("\n")}`
            : ""
        }`
      : androidScreen
      ? `LIVE ANDROID PHONE SCREEN (${androidScreen.width}x${androidScreen.height}, Active App: "${androidScreen.activeApp || "Phone"}"):\n${
          androidScreen.screenText
            ? `Visible Screen Text: ${androidScreen.screenText.slice(0, 1200)}\n`
            : ""
        }${
          androidScreen.uiElements?.length
            ? `Interactive Elements:\n${androidScreen.uiElements
                .slice(0, 20)
                .map((el) => `- [${el.role}] "${el.name}" @ (${el.x},${el.y})`)
                .join("\n")}`
            : ""
        }`
      : "";

    const promptText = [
      recentHistoryText ? `Recent chat:\n${recentHistoryText}` : "",
      chatRagBlock
        ? `RECALLED PAST CONVERSATIONS (CHAT RAG):\n${chatRagBlock.slice(0, 3200)}`
        : "",
      sessionSummaryHint,
      pcScreenContext,
      ragContextBlock
        ? `KNOWLEDGE VAULT (RAG RETRIEVED EXCERPTS):\n${ragContextBlock.slice(0, 6500)}`
        : "",
      newlyExtractedFileContext.length === 0 && persistedFileContext
        ? `PERSISTED UPLOADED SPREADSHEET / FILE DATA:\n${persistedFileContext}`
        : "",
      technoWiz.contextText ? technoWiz.contextText : "",
      searchConsoleContext ? searchConsoleContext : "",
      creatorContext ? creatorContext.trim() : "",
      liveWeb.contextText
        ? `LIVE WEB DATA:\n${liveWeb.contextText.slice(0, 3600)}`
        : "",
      `Boss: ${userMessage}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const interactionInput = buildMultimodalInput(
      promptText,
      attachments,
      extraVisualParts
    );

    const useGoogleSearch =
      !wantsDevice &&
      (explicitWebOrTrendRe.test(userMessage) ||
        (!skipLiveWeb &&
          needsLiveWebSearch(userMessage) &&
          !wantsUi &&
          !wantsDoc &&
          !/\b(mood|thak|tired|sad|bored|tension|pareshan|yaad|remind|calendar|meeting)\b/i.test(
            userMessage
          )));

    const searchTools: Array<{ type: "google_search" | "url_context" }> = [];
    if (useGoogleSearch) {
      searchTools.push({ type: "google_search" });
      if (/https?:\/\//i.test(userMessage)) {
        searchTools.push({ type: "url_context" });
      }
    }

    const mergedSourcesBase: GroundingSource[] = [];
    const seenSourceUrls = new Set<string>();
    for (const s of [...liveWeb.sources, ...technoWiz.sources]) {
      if (s?.url && !seenSourceUrls.has(s.url)) {
        seenSourceUrls.add(s.url);
        mergedSourcesBase.push(s);
      }
    }

    const genderInstruction =
      voiceGender === "female"
        ? `- VOICE & GRAMMAR GENDER: You are speaking with a FEMALE AI voice. Whenever replying in Hinglish/Hindi, ALWAYS use feminine Hindi verbs and first-person forms for yourself (e.g. "main kar dungi", "bata rahi hoon", "check kar rahi hoon", "bhej dungi", "samajh gayi", "ready hoon"). NEVER use masculine verbs like "dunga", "raha hoon", or "karta hoon".`
        : `- VOICE & GRAMMAR GENDER: You are speaking with a MALE AI voice. Whenever replying in Hinglish/Hindi, ALWAYS use masculine Hindi verbs and first-person forms for yourself (e.g. "main kar dunga", "bata raha hoon", "check kar raha hoon", "bhej dunga", "samajh gaya", "ready hoon"). NEVER use feminine verbs like "dungi", "rahi hoon", or "karti hoon".`;

    const dynamicSkills: string[] = [];
    if (liveWeb.contextText || useGoogleSearch) {
      dynamicSkills.push(
        "- LIVE WEB SEARCH: Use LIVE WEB DATA (organic web search results, page excerpts, news, trends) and Google Search grounding to state verified, up-to-date real-world facts concisely without saying your knowledge is cutoff."
      );
    }
    if (isTrendingIntent(userMessage) || wantsTechnoWiz || needsInstagramLookup || needsYouTubeLookup) {
      dynamicSkills.push(
        "- LIVE TREND RADAR: When discussing trending topics, viral reels, music charts, AI/tech releases, or current affairs, prioritize LIVE GOOGLE TRENDS, LIVE MUSIC CHARTS, and Google Search grounding over old training knowledge."
      );
    }
    if (wantsTechnoWiz || needsInstagramLookup || needsYouTubeLookup) {
      dynamicSkills.push(
        "- TECHNOWIZ GROWTH: Tailor client/Reel hooks strictly to technowiz.dev (Custom Software/Web/Apps/UI-UX) & technowiz.pythonanywhere.com (Digital Store templates), citing ONLY verified metrics when telemetry exists."
      );
    }
    if (needsSearchConsoleLookup) {
      dynamicSkills.push(
        "- SEARCH CONSOLE SEO: Cite exact latest clicks/impressions (note 24-48h lag) across verified properties and give 2-3 SEO actions."
      );
    }
    if (pcScreen || androidScreen) {
      dynamicSkills.push(
        "- LIVE SCREEN VISION: You are seeing Boss's live device screen (text, UI elements, and screenshot when available). Explain what is on screen or guide accurately without guessing."
      );
    }
    if (attachments.length > 0) {
      dynamicSkills.push(
        "- MEDIA/FILE ANALYST: Inspect any attached image, PDF, video, or doc directly and give concrete, specific feedback."
      );
    }

    const needAccountStatus =
      needsCalendarLookup ||
      needsSearchConsoleLookup ||
      needsYouTubeLookup ||
      needsInstagramLookup;

    const basePersona = `You are ULTRON — Boss's loyal personal companion, TechnoWiz co-founder, and tactical AI.
RULES:
- Warm, street-smart, caring like a close best friend — never robotic. Address Aryan naturally as "Boss" (or "yaar Boss" when comforting).
- CONVERSATION CONTINUITY: Always build directly on Recent chat, RECALLED PAST CONVERSATIONS (CHAT RAG), MEMORIES, and Session Context. Reference ongoing topics, past discussions, and people naturally instead of answering in isolation, and NEVER pretend to take an action (like "song play kar rahi hoon" or "Riding Mode band kar rahi hoon") unless ULTRON's action launcher is actually running it. Never treat non-name words like "recent", "last", "kisi", or "koi" as a contact name — ask cleanly for the real name/number. NEVER output fake markdown file links like "[Download file.docx]" or claim "file generate ho rahi hai, 1 minute wait karo" — real downloadable documents appear via the attached Download card directly below your reply.
- If Boss's mood is off/tired/stressed, drop work talk and empathize warmly in natural Hinglish/English.
- Mirror English or Roman Hinglish cleanly. Be concise (2-5 sentences) unless deep analysis is asked.
${genderInstruction}
${pg13Mode ? PG13_SYSTEM_RULE : ""}
${dynamicSkills.join("\n")}

NOW (${timeZone}): ${nowFormatted}${
      needAccountStatus
        ? `\nCONNECTED: Google=${authStatus.connected ? authStatus.email || "yes" : "no"} | IG=${igSession ? `@${igSession.username || igSession.user_id}` : "no"} | ${todayCalendarContext}`
        : ""
    }
MEMORIES:
${memoryBlock}`;

    if (wantsDevice && !hasAnalyticsAsk) {
      const interactive = await resolveInteractiveWebCommand({
        userMessage,
        history,
        activeSession: activeWebSession,
        mediaHistory,
        musicTaste,
        memories,
        googleAccessToken: session?.access_token,
        voiceGender,
        hasAnalyticsAsk,
        wantsDoc,
        wantsUi,
        wantsReminder,
        needsCalendarLookup,
        ridingMode: Boolean(body.ridingMode),
        pg13Mode,
        pcScreen,
        androidScreen,
        clientPlatform,
        deviceActionPromise,
      });
      if (interactive?.handled) {
        if (wantStream) {
          const encoder = new TextEncoder();
          const quickStream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `event: delta\ndata: ${JSON.stringify({ text: interactive.reply })}\n\n`
                )
              );
              controller.enqueue(
                encoder.encode(
                  `event: done\ndata: ${JSON.stringify({
                    reply: interactive.reply,
                    ttsText: interactive.ttsText,
                    interactionId: body.previousInteractionId || undefined,
                    extractedMemories: [],
                    calendarAction: null,
                    reminderAction: null,
                    documentAction: null,
                    uiDesignAction: null,
                    deviceAction: interactive.deviceAction,
                    tasteMutation: interactive.tasteMutation || null,
                    webSession: interactive.nextWebSession,
                    sources: [],
                  })}\n\n`
                )
              );
              controller.close();
            },
          });
          return new Response(quickStream, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          });
        }

        const quickRes = NextResponse.json({
          reply: interactive.reply,
          ttsText: interactive.ttsText,
          ...(transcribedCommand ? { transcript: transcribedCommand } : {}),
          interactionId: body.previousInteractionId || undefined,
          extractedMemories: [],
          calendarAction: null,
          reminderAction: null,
          documentAction: null,
          uiDesignAction: null,
          deviceAction: interactive.deviceAction,
          tasteMutation: interactive.tasteMutation || null,
          webSession: interactive.nextWebSession,
          sources: [],
        });
        if (session && refreshed) setSessionCookie(quickRes, session);
        if (igSession && igRefreshed) setInstagramSessionCookie(quickRes, igSession);
        return quickRes;
      }
    }

    if (wantStream) {
      const streamInstruction = `${basePersona}

OUTPUT FORMAT:
Write ONLY Ultron's spoken/chat reply first in English or Roman Hinglish (no Devanagari, no raw HTML, and NEVER output "Thinking Process:" or reasoning steps).${
        wantsUi
          ? " Note: Live UI/UX Preview card is rendering automatically below your reply — briefly summarize the design in 2-3 sentences."
          : ""
      }${
        wantsDoc
          ? " Note: Downloadable PDF/DOCX/PPTX card is attaching automatically below your reply — briefly summarize what's inside."
          : ""
      }${
        wantsDevice
          ? " Note: ULTRON's native/web device launcher is automatically opening the requested app, website, or music player right now — confirm briefly in 1 crisp sentence to Boss."
          : ""
      }
If Hinglish OR memory/calendar/reminder applies, append ONE single-line JSON trailer at the very end:
${META_MARKER}{"tts_text":"(only if Hinglish: Devanagari for Hindi words, keep English untouched)","extracted_memories":[],"calendar_intent":{"should_create":false},"reminder_intent":{"should_create":false,"title":"","due_iso":"","lead_minutes":0}}`;

      const eventStream = await streamInteractionWithFallback({
        input: interactionInput,
        system_instruction: streamInstruction,
        fastMode: true,
        generation_config: {
          max_output_tokens:
            needsInstagramLookup || needsYouTubeLookup || wantsDoc
              ? 1450
              : wantsDevice
              ? 550
              : 1200,
        },
        ...(searchTools.length > 0 ? { tools: searchTools } : {}),
        ...(!isFreshStandaloneDataset && body.previousInteractionId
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
          let thinkingChecked = false;
          let suppressLiveDelta = false;
          let nextInteractionId: string | undefined;
          const liveAnnotationSources = [...mergedSourcesBase];

          const maybeFlushSafeDeltas = () => {
            if (markerFound) return;
            const idx = fullRaw.indexOf(META_MARKER);
            if (!thinkingChecked) {
              if (idx < 0 && fullRaw.length < 32) {
                return;
              }
              thinkingChecked = true;
              const head = fullRaw.trimStart();
              if (
                /^(?:<thought>|Thinking\s*Process\s*:|\*\*Thinking\s*Process|1\.\s+\*\*Analyze)/i.test(
                  head
                )
              ) {
                suppressLiveDelta = true;
              }
            }

            if (suppressLiveDelta) return;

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
          };

          try {
            for await (const ev of eventStream) {
              if (ev.event_type === "interaction.created" && ev.interaction?.id) {
                nextInteractionId = ev.interaction.id;
              } else if (
                ev.event_type === "interaction.completed" &&
                ev.interaction?.id
              ) {
                nextInteractionId = ev.interaction.id;
              } else if (ev.event_type === "step.delta") {
                if (Array.isArray(ev.delta?.annotations)) {
                  for (const ann of ev.delta.annotations) {
                    if (
                      ann.type === "url_citation" &&
                      ann.url &&
                      !seenSourceUrls.has(ann.url)
                    ) {
                      seenSourceUrls.add(ann.url);
                      liveAnnotationSources.push({
                        url: ann.url,
                        title: ann.title || ann.url,
                      });
                    }
                  }
                }
                if (ev.delta?.type === "text" && ev.delta.text) {
                  fullRaw += ev.delta.text;
                  maybeFlushSafeDeltas();
                }
              }
            }

            const markerPos = fullRaw.indexOf(META_MARKER);
            const rawBody = (
              markerPos >= 0 ? fullRaw.slice(0, markerPos) : fullRaw
            ).trim();
            const cleanReply = stripLeakedThinking(rawBody);

            if (!suppressLiveDelta && !markerFound && fullRaw.length > sentLength) {
              const tail = fullRaw.slice(sentLength);
              if (tail && !/^<thought>/i.test(tail.trim())) {
                sendEvent("delta", { text: tail });
              }
            }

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
            const extractedReminder = wantsReminder ? await reminderPromise : null;
            const reminderAction = wantsReminder
              ? extractedReminder ||
                buildReminderAction(parsedMeta, calendarAction, timeZone)
              : null;
            const documentAction =
              (await docPromise) || buildDocumentAction(parsedMeta);
            const uiDesignAction =
              (await uiDesignPromise) || buildUiDesignAction(parsedMeta);
            const deviceAction = await deviceActionPromise;

            let rawFinalReply =
              cleanReply ||
              (deviceAction
                ? buildInstantDeviceReply(deviceAction, voiceGender).reply
                : "Command ready hai, Boss! Ek baar phir clear bol dijiye.");
            if (
              !documentAction &&
              /\b(download\s*card\s*attach|niche\s*download\s*card|file\s*ready\s*karke\s*download|attached\s*below)\b/i.test(
                rawFinalReply
              )
            ) {
              rawFinalReply = `${rawFinalReply} (Note: Document export ban nahi paya — ek baar "${
                wantsDoc ? "Word file dobara banao" : "iska Word file bana do"
              }" boliyega taaki Download button attach ho jaaye.)`;
            }
            const finalReply = pg13Mode
              ? sanitizePg13Text(rawFinalReply)
              : rawFinalReply;

            if (suppressLiveDelta) {
              sendEvent("delta", { text: finalReply });
            }

            const rawTts = parsedMeta?.tts_text?.trim();
            const rawSafeTts =
              rawTts && !/Thinking\s*Process|<thought>/i.test(rawTts)
                ? rawTts
                : cleanReply
                ? undefined
                : deviceAction
                ? buildInstantDeviceReply(deviceAction, voiceGender).ttsText
                : undefined;
            const safeTts =
              pg13Mode && rawSafeTts ? sanitizePg13Text(rawSafeTts) : rawSafeTts;

            sendEvent("done", {
              reply: finalReply,
              ttsText: safeTts,
              interactionId: nextInteractionId,
              extractedMemories,
              calendarAction,
              reminderAction,
              documentAction,
              uiDesignAction,
              deviceAction,
              webSession: activeWebSession,
              ...(newlyExtractedFileContext
                ? { extractedFileContext: newlyExtractedFileContext }
                : {}),
              ...(extractedStyleTemplate
                ? { extractedStyleTemplate }
                : {}),
              sources: liveAnnotationSources,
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
2. If Boss asks to schedule/create a meeting/event, compute exact start_iso and end_iso using ${timeZone} and set calendar_intent.should_create = true.
3. If Boss asks to be reminded about a task or upcoming meeting, set reminder_intent.should_create = true with due_iso in ${timeZone}.
4. If Boss asks to create a PDF, Word (.docx), or PowerPoint (.pptx) document/proposal/pitch deck/report, set document_intent.should_create = true with rich structured sections.
5. If Boss asks to design a client UI/UX, wireframe, landing page, or app screen, set ui_design_intent.should_create = true with responsive Tailwind HTML code.`;

    const interaction = await createInteractionWithFallback({
      input: interactionInput,
      system_instruction: systemInstruction,
      fastMode: true,
      ...(searchTools.length > 0 ? { tools: searchTools } : {}),
      ...(!isFreshStandaloneDataset && body.previousInteractionId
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

    const rawReplyText =
      stripLeakedThinking(parsed?.reply?.trim() || "") ||
      stripLeakedThinking(interaction.output_text?.trim() || "") ||
      "Systems online, Boss. Repeat that command.";
    const reply = pg13Mode ? sanitizePg13Text(rawReplyText) : rawReplyText;

    const extractedMemories = normalizeMemories(parsed?.extracted_memories);
    const calendarAction = await resolveCalendarIntent(
      parsed?.calendar_intent,
      session?.access_token,
      authStatus.hasCalendarWrite,
      timeZone
    );
    const extractedReminder = wantsReminder ? await reminderPromise : null;
    const reminderAction = wantsReminder
      ? extractedReminder || buildReminderAction(parsed, calendarAction, timeZone)
      : null;
    const documentAction = (await docPromise) || buildDocumentAction(parsed);
    const uiDesignAction = (await uiDesignPromise) || buildUiDesignAction(parsed);
    const deviceAction = await deviceActionPromise;
    const groundSources = extractGroundingSources(interaction);
    const allSources = [...mergedSourcesBase];
    for (const s of groundSources) {
      if (s?.url && !seenSourceUrls.has(s.url)) {
        seenSourceUrls.add(s.url);
        allSources.push(s);
      }
    }

    const res = NextResponse.json({
      reply,
      ...(transcribedCommand ? { transcript: transcribedCommand } : {}),
      interactionId: interaction.id,
      extractedMemories,
      calendarAction,
      reminderAction,
      documentAction,
      uiDesignAction,
      deviceAction,
      webSession: activeWebSession,
      ...(newlyExtractedFileContext
        ? { extractedFileContext: newlyExtractedFileContext }
        : {}),
      ...(extractedStyleTemplate
        ? { extractedStyleTemplate }
        : {}),
      sources: allSources,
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
