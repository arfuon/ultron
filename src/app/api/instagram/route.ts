import { NextRequest, NextResponse } from "next/server";
import { fetchTechnoWizContext } from "@/lib/business-context";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
  type UltronContentPart,
} from "@/lib/gemini";
import { fetchInstagramDashboard } from "@/lib/instagram-api";
import {
  getValidInstagramSession,
  setInstagramSessionCookie,
} from "@/lib/instagram-oauth";
import { gatherLiveWebContext } from "@/lib/live-web";
import type {
  InstagramDashboard,
  InstagramMediaItem,
  InstagramStrategyAdvice,
  VoiceGender,
} from "@/lib/types";

export async function GET() {
  const { session, refreshed } = await getValidInstagramSession();
  if (!session) {
    return NextResponse.json(
      { error: "Instagram account is not connected yet." },
      { status: 401 }
    );
  }

  try {
    const dashboard = await fetchInstagramDashboard(session.access_token, {
      userId: session.user_id,
      apiMode: session.api_mode,
    });
    const res = NextResponse.json(dashboard);
    if (refreshed) {
      setInstagramSessionCookie(res, session);
    }
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load Instagram insights";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const IG_STRATEGY_SCHEMA = {
  type: "object",
  properties: {
    performanceDiagnosis: { type: "string" },
    viewsImprovementFixes: {
      type: "array",
      items: { type: "string" },
    },
    reelScripts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          targetAudience: { type: "string" },
          hook0to3s: { type: "string" },
          bodyOutline: { type: "string" },
          ctaToClient: { type: "string" },
          captionHint: { type: "string" },
        },
        required: [
          "title",
          "targetAudience",
          "hook0to3s",
          "bodyOutline",
          "ctaToClient",
          "captionHint",
        ],
      },
    },
    contentIdeas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          format: { type: "string", enum: ["Reel", "Carousel", "Story"] },
          hook: { type: "string" },
          angle: { type: "string" },
        },
        required: ["title", "format", "hook", "angle"],
      },
    },
    captions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          text: { type: "string" },
        },
        required: ["label", "text"],
      },
    },
    trendingHashtags: {
      type: "array",
      items: { type: "string" },
    },
    nicheHashtags: {
      type: "array",
      items: { type: "string" },
    },
    spokenSummary: { type: "string" },
  },
  required: [
    "performanceDiagnosis",
    "viewsImprovementFixes",
    "contentIdeas",
    "captions",
    "trendingHashtags",
    "nicheHashtags",
    "spokenSummary",
  ],
};

async function fetchThumbnailParts(
  items: InstagramMediaItem[],
  limit = 3
): Promise<UltronContentPart[]> {
  const candidates = items.filter((m) => Boolean(m.thumbnailUrl)).slice(0, limit);
  const parts: UltronContentPart[] = [];

  await Promise.all(
    candidates.map(async (item) => {
      if (!item.thumbnailUrl) return;
      try {
        const resp = await fetch(item.thumbnailUrl, {
          signal: AbortSignal.timeout(2200),
        });
        if (!resp.ok) return;
        const mime = resp.headers.get("content-type")?.split(";")[0] || "image/jpeg";
        if (!mime.startsWith("image/")) return;
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 350_000) return;
        parts.push({
          type: "text",
          text: `[Visual Frame of Post/Reel: ${item.mediaProductType || item.mediaType} | views=${item.views ?? "N/A"}, likes=${item.likeCount} | caption="${item.caption.slice(0, 80)}"]`,
        });
        parts.push({
          type: "image",
          data: buf.toString("base64"),
          mime_type: mime,
        });
      } catch {
        // Ignore transient thumbnail timeouts
      }
    })
  );

  return parts;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      dashboard?: InstagramDashboard | null;
      voiceGender?: VoiceGender;
    };

    const dashboard = body.dashboard;
    if (!dashboard || !dashboard.profile) {
      return NextResponse.json(
        { error: "Instagram dashboard telemetry is required." },
        { status: 400 }
      );
    }

    const gender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";

    const sortedMedia = [...dashboard.media].sort(
      (a, b) =>
        (b.views ?? b.reach ?? b.likeCount) -
        (a.views ?? a.reach ?? a.likeCount)
    );

    const visualSampleItems = [
      ...sortedMedia.slice(0, 2),
      ...(sortedMedia.length > 2 ? [sortedMedia[sortedMedia.length - 1]] : []),
    ];

    const [technoWiz, liveTrends, thumbnailParts] = await Promise.all([
      fetchTechnoWizContext().catch(() => ({ contextText: "", sources: [] })),
      gatherLiveWebContext(
        `instagram reels trends web design digital products startup clients india 2026 ${dashboard.profile.username}`
      ).catch(() => ({ contextText: "", sources: [] })),
      fetchThumbnailParts(visualSampleItems, 2),
    ]);

    const promptText = `Analyze Boss's Instagram Creator/Business account AND the attached Reel/Post visual frames + Boss's real business (TechnoWiz), and build a deep, non-generic client-acquisition Reel & growth plan.

STRICT ACCURACY & BUSINESS RULE:
- NEVER give generic tips like "post consistently" or "use good lighting". Give razor-sharp, TechnoWiz-specific analysis!
- Connect every Reel idea and CTA to Boss's real business:
  * Agency (` +
      "`https://technowiz.dev/`" +
      `): Custom Software, Websites, Web Apps, Mobile Apps, UI/UX Design for startups, local businesses, coaches, restaurants, e-commerce founders.
  * Digital Marketplace (` +
      "`https://technowiz.pythonanywhere.com/`" +
      `): Ready-to-use website themes/templates & practical business tools for buyers who want instant affordable launch.
- Visually critique the attached Reel thumbnails/frames (text hook readability, framing, color contrast, curiosity gap) when frames are attached.
- Cite ONLY the exact followers, views, reach, likes, comments, engagement %, and Reels vs Carousel metrics below.
- Language: Natural Hinglish (Roman script) for performanceDiagnosis, viewsImprovementFixes, reelScripts, captions, and spokenSummary (${
      gender === "female"
        ? "use female Hindi verbs: main bata rahi hoon, karungi"
        : "use male Hindi verbs: main bata raha hoon, karunga"
    }).

${technoWiz.contextText}

Profile: ${JSON.stringify(dashboard.profile)}
Verified Statistical Audit (recent ${dashboard.audit.analyzedPosts} posts): ${JSON.stringify(
      dashboard.audit
    )}
Top Performing Posts/Reels: ${JSON.stringify(
      sortedMedia.slice(0, 5).map((m) => ({
        type: m.mediaProductType || m.mediaType,
        caption: m.caption.slice(0, 140),
        views: m.views,
        reach: m.reach,
        likes: m.likeCount,
        comments: m.commentsCount,
        saved: m.saved,
        shares: m.shares,
        engagementPct: m.engagementRatePct,
      }))
    )}
Weakest Performing Posts: ${JSON.stringify(
      sortedMedia.slice(-4).map((m) => ({
        type: m.mediaProductType || m.mediaType,
        caption: m.caption.slice(0, 120),
        views: m.views,
        reach: m.reach,
        likes: m.likeCount,
        comments: m.commentsCount,
        engagementPct: m.engagementRatePct,
      }))
    )}
${liveTrends.contextText ? `Trends:\n${liveTrends.contextText.slice(0, 700)}` : ""}

Return:
1. performanceDiagnosis: Deep breakdown of Reels vs Carousels, visual thumbnail critique of top vs weak Reels, saves/shares behavior, and why potential clients are or aren't converting into DMs.
2. viewsImprovementFixes: 3 high-impact, specific visual/editing/script changes for Boss's Reels (first 1.5s visual pattern interrupt, text-hook sizing, pacing, proof-of-work screen recordings from technowiz.dev / store templates, posting around ${dashboard.audit.bestPostingHoursIst}).
3. reelScripts: 3 ready-to-shoot 30-45 sec TechnoWiz Client-Acquisition Reel Scripts — each with targetAudience (e.g. local business owners / startup founders / freelancers), exact 0-3s Hinglish spoken+text hook, step-by-step body outline showing real technowiz.dev or technowiz.pythonanywhere.com value, and DM/link CTA to win paying clients!
4. contentIdeas: 3 additional high-retention Reel / Carousel ideas tailored for TechnoWiz.
5. captions: 3 ready-to-copy client-converting Instagram captions with ManyChat/DM trigger words (e.g. "Comment 'WEB' or 'STORE'") for TechnoWiz.
6. trendingHashtags: 6-8 currently relevant & high-reach hashtags (starting with #).
7. nicheHashtags: 6-8 hyper-targeted Web/App Agency & Digital Store hashtags (starting with #).
8. spokenSummary: 2-3 sentence spoken Hinglish executive summary citing real stats & #1 next Reel move to bring clients.`;

    const multimodalInput: UltronContentPart[] = [
      { type: "text", text: promptText },
      ...thumbnailParts,
    ];

    const interaction = await createInteractionWithFallback({
      input: thumbnailParts.length > 0 ? multimodalInput : promptText,
      fastMode: true,
      generation_config: {
        max_output_tokens: 2400,
      },
      system_instruction:
        "You are ULTRON acting as Boss's growth & digital agency strategist for TechnoWiz (technowiz.dev and technowiz.pythonanywhere.com). Ground insights strictly in the verified metrics, inspect any attached Reel visual frames honestly, and deliver client-converting Reel scripts.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: IG_STRATEGY_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<InstagramStrategyAdvice>(
      interaction.output_text
    );

    if (!parsed) {
      throw new Error("Could not structure Instagram strategy JSON");
    }

    return NextResponse.json({ strategy: parsed });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to analyze Instagram account";
    const status = message.includes("429") ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
