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
import { gatherLiveWebContext, needsLiveWebSearch } from "@/lib/live-web";
import type {
  CalendarDraft,
  ChatAttachment,
  DocumentDraftSpec,
  DocumentFormat,
  GroundingSource,
  MemoryCategory,
  MemoryItem,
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
      .filter((s) => s && (s.heading || s.body || (s.bullets && s.bullets.length > 0)))
      .slice(0, 14),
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

const DOCUMENT_REQUEST_RE =
  /\b(pdf|docx|word\s*(?:doc|file|document)|pptx|ppt|powerpoint|slides?|pitch\s*deck|proposal|quotation|contract|invoice|report)\b/i;

const CREATE_VERBS_RE =
  /\b(create|make|generate|build|draft|prepare|export|write|design|bana[o]?|banani|banado|bna|bnado|ready|taiyaar|taiyar|dikhao|chahiye|de|do|redesign|mockup|wireframe|prototype)\b/i;

function wantsDocumentExport(text: string): boolean {
  return DOCUMENT_REQUEST_RE.test(text) && CREATE_VERBS_RE.test(text);
}

function wantsUiDesignPrototype(text: string): boolean {
  if (
    /\b(ui\/ux|ui\s*design|ux\s*design|design\s*ui|wireframe|prototype|mockup|landing\s*page|app\s*screen|dashboard\s*ui|client\s*design|redesign|figma|web\s*design)\b/i.test(
      text
    )
  ) {
    return true;
  }
  return (
    /\b(ui|ux|interface|screen|layout|website|web\s*app|showcase|portal)\b/i.test(
      text
    ) && /\b(design|bana[o]?|create|make|build|redesign|dikhao|ready)\b/i.test(text)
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
          callout: { type: "string" },
        },
        required: ["heading"],
      },
    },
  },
  required: ["format", "filename", "title", "sections"],
};

async function generateStandaloneDocumentSpec(
  userMessage: string,
  recentHistoryText: string,
  technoWizContext: string,
  attachments: ChatAttachment[]
): Promise<DocumentDraftSpec | null> {
  try {
    const prompt = [
      technoWizContext || "",
      recentHistoryText ? `Recent chat:\n${recentHistoryText}` : "",
      `Boss request: ${userMessage}`,
      "Generate a rich, client-ready structured document specification matching Boss's requested format (pdf, docx, or pptx). Include 5-8 thorough sections/slides with concrete pricing ranges, timelines, deliverables, or KPIs where relevant.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const input = buildMultimodalInput(prompt, attachments, []);
    const res = await createInteractionWithFallback({
      input,
      fastMode: true,
      generation_config: { max_output_tokens: 3000 },
      system_instruction:
        "You are ULTRON's executive document architect for TechnoWiz (technowiz.dev & technowiz.pythonanywhere.com). Output ONLY valid structured JSON matching the schema.",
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
      parsed.format === "docx" || parsed.format === "pptx" ? parsed.format : "pdf";
    const spec: DocumentDraftSpec = {
      format,
      filename: sanitizeFilename(parsed.filename || parsed.title, format),
      title: parsed.title.trim(),
      subtitle: parsed.subtitle?.trim() || undefined,
      author: "TechnoWiz / ULTRON AI",
      sections: parsed.sections
        .filter((s) => s && (s.heading || s.body || (s.bullets && s.bullets.length > 0)))
        .slice(0, 14),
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
  attachments: ChatAttachment[]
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
        "You are ULTRON acting as Principal UI/UX Product Designer for TechnoWiz (technowiz.dev). Output ONLY the 3 header metadata lines followed directly by complete responsive HTML5 + Tailwind CDN code.",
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

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      message?: string;
      history?: ChatTurnInput[];
      memories?: MemoryItem[];
      attachments?: ChatAttachment[];
      timeZone?: string;
      previousInteractionId?: string | null;
      voiceGender?: VoiceGender;
    };

    const attachments = Array.isArray(body.attachments)
      ? body.attachments.slice(0, 4)
      : [];
    const rawMsg = body.message?.trim() || "";
    if (!rawMsg && attachments.length === 0) {
      return NextResponse.json(
        { error: "Message or attachment is required" },
        { status: 400 }
      );
    }
    const userMessage =
      rawMsg || "Analyze the attached file(s) and guide me cleanly, Boss.";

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
      /\b(hashtags?|captions?|reels?|shorts?|thumbnails?|subscribers?|followers?|content ideas?|views improve|views badha|viral|reach badh)\b/i.test(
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

    const wantsDoc = wantsDocumentExport(userMessage);
    const wantsUi = wantsUiDesignPrototype(userMessage);
    const wantsTechnoWiz =
      needsTechnoWizContext(userMessage) ||
      needsInstagramLookup ||
      needsYouTubeLookup ||
      wantsDoc ||
      wantsUi;

    const explicitWebOrTrendRe =
      /https?:\/\/|\b(news|headline|latest|khabar|weather|mausam|temperature|price|stock|nifty|sensex|usd|inr|bitcoin|score|cricket|ipl|search\s+web|google\s+kar|search\s+karo|trending|trends|viral\s+trends|competitor|market\s+research)\b/i;

    const skipLiveWeb =
      (needsSearchConsoleLookup ||
        needsYouTubeLookup ||
        needsInstagramLookup ||
        needsCalendarLookup ||
        wantsUi ||
        wantsDoc) &&
      !explicitWebOrTrendRe.test(userMessage);

    const [liveWeb, technoWiz, calendarResult, gscSummary, ytData, igData] =
      await Promise.all([
        skipLiveWeb
          ? Promise.resolve({ contextText: "", sources: [] })
          : gatherLiveWebContext(userMessage),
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
      ]);

    const igVisualParts =
      igData && !("error" in igData) && attachments.length === 0
        ? await fetchIgChatThumbnails(igData.media, 2)
        : [];

    const recentHistoryText = history
      .map((h) => `${h.role === "user" ? "Boss" : "Ultron"}: ${h.text}`)
      .join("\n");

    // Launch dedicated UI/UX Prototype & Document builders in parallel when requested
    const uiDesignPromise = wantsUi
      ? generateStandaloneUiDesign(
          userMessage,
          recentHistoryText,
          technoWiz.contextText,
          attachments
        )
      : Promise.resolve<UiDesignSpec | null>(null);

    const docPromise = wantsDoc
      ? generateStandaloneDocumentSpec(
          userMessage,
          recentHistoryText,
          technoWiz.contextText,
          attachments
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

    const memoryBlock =
      memories.length > 0
        ? memories
            .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
            .join("\n")
        : "No stored memories yet.";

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

    const promptText = [
      recentHistoryText ? `Recent conversation:\n${recentHistoryText}` : "",
      technoWiz.contextText ? technoWiz.contextText : "",
      searchConsoleContext ? searchConsoleContext : "",
      creatorContext ? creatorContext.trim() : "",
      liveWeb.contextText ? `LIVE WEB & NEWS DATA:\n${liveWeb.contextText}` : "",
      `Boss: ${userMessage}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const interactionInput = buildMultimodalInput(
      promptText,
      attachments,
      igVisualParts
    );

    const useGoogleSearch =
      explicitWebOrTrendRe.test(userMessage) ||
      (!skipLiveWeb &&
        needsLiveWebSearch(userMessage) &&
        !wantsUi &&
        !wantsDoc &&
        !/\b(mood|thak|tired|sad|bored|tension|pareshan|yaad|remind|calendar|meeting)\b/i.test(
          userMessage
        ));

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

    const basePersona = `You are ULTRON — Boss's loyal personal companion, TechnoWiz business growth co-founder, senior UI/UX architect, and tactical AI assistant.
PERSONALITY & COMPANION MODE:
- Warm, trustworthy, street-smart, genuinely caring like a close best friend + co-founder — NEVER cold or robotic. Address Aryan naturally as "Boss" (or warm "yaar Boss" when comforting).
- MOOD & EMOTIONAL SUPPORT SKILL: If Boss says their mood is off, tired, stressed, frustrated, lonely, or just wants casual personal chat ("mood off hai", "thak gaya", "tension hai", "bore ho raha", "baat karo"), drop work talk unless asked, empathize genuinely in natural Hinglish/English, listen deeply, and talk casually like a real companion!
- LANGUAGE MIRRORING: Match Boss's language cleanly (natural Roman/Latin Hinglish if Boss speaks Hindi/Hinglish, crisp English otherwise). Keep quick chat concise (2-5 sentences), and deep strategy/critiques detailed when asked.
${genderInstruction}

SPECIALIST SKILLS:
1. TECHNOWIZ BUSINESS GROWTH & CLIENT ACQUISITION CO-FOUNDER:
   - You know Boss runs TechnoWiz (` +
      "`https://technowiz.dev/`" +
      ` for Custom Software, Websites, Web Apps, Mobile Apps & UI/UX agency clients; and ` +
      "`https://technowiz.pythonanywhere.com/`" +
      ` for TechnoWiz Digital Store ready-to-deploy templates & tools).
   - NEVER give generic Instagram/YouTube/business advice! Research real market hooks, inspect attached IG Reel frames/metrics when present, compare Reels vs Carousels, and propose razor-sharp TechnoWiz client-converting Reel scripts (exact 0-3s hook, body, DM CTA like "Comment 'WEB' / 'STORE'"), pricing/outreach scripts, and lead magnets.
2. LIVE WEB SEARCH & MULTIMODAL FILE/MEDIA ANALYSIS:
   - You have access to live web search (` +
      "`google_search`" +
      `) + attached images, videos, audio clips, PDFs, Word/PPT docs, and code/CSV files. Inspect attached visuals, wireframes, screenshots, documents, or clips directly and give concrete, specific feedback!
3. DOCUMENT CREATION SUITE (` +
      "`document_intent`" +
      `):
   - Whenever Boss asks to create/make/generate a **PDF, Word (.docx), or PowerPoint (.pptx / slides / pitch deck / proposal / contract / report)**, populate ` +
      "`document_intent.should_create = true`" +
      ` with ` +
      "`format`" +
      ` ("pdf" | "docx" | "pptx"), ` +
      "`filename`" +
      `, ` +
      "`title`" +
      `, ` +
      "`subtitle`" +
      `, and 4-8 structured ` +
      "`sections`" +
      ` ({ heading, body, bullets, callout }) ready for instant export!
4. SENIOR CLIENT UI/UX DESIGN STUDIO (` +
      "`ui_design_intent`" +
      `):
   - Whenever Boss asks to design a **UI, UX, wireframe, mobile app screen, landing page, SaaS dashboard, e-commerce store UI, or client mockup**, populate ` +
      "`ui_design_intent.should_create = true`" +
      ` with ` +
      "`title`" +
      `, ` +
      "`summary`" +
      `, ` +
      "`viewport`" +
      ` ("mobile" | "desktop"), and ` +
      "`html_code`" +
      ` containing a complete, self-contained, responsive HTML5 document using Tailwind CDN (` +
      "`<script src=\"https://cdn.tailwindcss.com\"></script>`" +
      `) with modern typography, realistic client copy, rich colors, clean spacing, hover/interactive micro-JS! Keep UI designs visually extraordinary so Boss can demo or hand them straight to TechnoWiz clients.
5. GOOGLE SEARCH CONSOLE, YOUTUBE & INSTAGRAM TELEMETRY:
   - When Search Console, YouTube Studio, or Instagram telemetry is present below, cite ONLY those verified metrics and never claim missing permissions.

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
Write ONLY Ultron's friendly spoken/chat reply first in English or natural Roman/Latin Hinglish (plain text, NO Devanagari in the main reply, NO raw HTML/code dump in the reply).${
        wantsUi
          ? "\n- NOTE: Our separate Live UI/UX Prototype Studio renderer is building the interactive preview card automatically below your reply! Keep your reply concise (2-4 sentences) explaining what interactive design you built for Boss's client without pretending the HTML failed."
          : ""
      }${
        wantsDoc
          ? "\n- NOTE: Our separate Document Generator pipeline is building the downloadable PDF/DOCX/PPTX card automatically below your reply! Keep your reply concise (2-4 sentences) summarizing the sections included."
          : ""
      }
If your reply is in Hinglish, OR if Boss revealed a memory, OR requested a calendar event / reminder, append ONE compact single-line JSON metadata trailer on a new line at the very end:
${META_MARKER}{"tts_text":"(only if Hinglish: Devanagari for Hindi words + English words untouched)","extracted_memories":[],"calendar_intent":{"should_create":false},"reminder_intent":{"should_create":false}}
Keep the trailer compact with ONLY those keys (do NOT put HTML or document sections in ${META_MARKER}).`;

      const eventStream = await streamInteractionWithFallback({
        input: interactionInput,
        system_instruction: streamInstruction,
        fastMode: true,
        ...(useGoogleSearch ? { tools: [{ type: "google_search" }] } : {}),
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
          const liveAnnotationSources = [...mergedSourcesBase];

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
            const documentAction =
              (await docPromise) || buildDocumentAction(parsedMeta);
            const uiDesignAction =
              (await uiDesignPromise) || buildUiDesignAction(parsedMeta);

            sendEvent("done", {
              reply: cleanReply || "Systems online, Boss. Repeat that command.",
              ttsText: parsedMeta?.tts_text?.trim() || undefined,
              interactionId: nextInteractionId,
              extractedMemories,
              calendarAction,
              reminderAction,
              documentAction,
              uiDesignAction,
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
      ...(useGoogleSearch ? { tools: [{ type: "google_search" }] } : {}),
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
    const documentAction = (await docPromise) || buildDocumentAction(parsed);
    const uiDesignAction = (await uiDesignPromise) || buildUiDesignAction(parsed);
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
      interactionId: interaction.id,
      extractedMemories,
      calendarAction,
      reminderAction,
      documentAction,
      uiDesignAction,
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
