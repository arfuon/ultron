import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import { fetchInstagramDashboard } from "@/lib/instagram-api";
import {
  getValidInstagramSession,
  setInstagramSessionCookie,
} from "@/lib/instagram-oauth";
import { gatherLiveWebContext } from "@/lib/live-web";
import type {
  InstagramDashboard,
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

    const seedTopic =
      dashboard.profile.biography ||
      dashboard.audit.topPostLabel ||
      dashboard.profile.username;
    const liveTrends = await gatherLiveWebContext(
      `latest trending reels topic ${seedTopic.slice(0, 70)}`
    ).catch(() => ({ contextText: "", sources: [] }));

    const sortedMedia = [...dashboard.media].sort(
      (a, b) =>
        (b.views ?? b.reach ?? b.likeCount) -
        (a.views ?? a.reach ?? a.likeCount)
    );

    const prompt = `Analyze Boss's Instagram Creator/Business account accurately and build a complete content + views + caption + trending hashtags growth plan.

STRICT ACCURACY RULE:
- Cite ONLY the exact followers, views, reach, likes, comments, engagement %, and Reels vs Carousel metrics below. NEVER hallucinate or alter statistics.
- Language: Crisp Hinglish (Roman script) for performanceDiagnosis, viewsImprovementFixes, captions, and spokenSummary (${
      gender === "female"
        ? "use female Hindi verbs: main bata rahi hoon, karungi"
        : "use male Hindi verbs: main bata raha hoon, karunga"
    }).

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
${liveTrends.contextText ? `Current Live Trend Context:\n${liveTrends.contextText}` : ""}

Return:
1. performanceDiagnosis: Clear breakdown comparing Reels vs Carousel/Images, top winner vs weak posts, saves/shares behavior, and caption/hashtag audit.
2. viewsImprovementFixes: 3 high-impact fixes (3-sec visual hook, watch time/loop, shareable/saveable triggers, posting schedule around ${dashboard.audit.bestPostingHoursIst}).
3. contentIdeas: 3 high-retention Reel / Carousel / Story ideas matched to Boss's niche.
4. captions: 3 ready-to-copy viral Instagram captions (hook line + value/story + comment/save CTA) tailored to Boss's voice.
5. trendingHashtags: 6-8 currently relevant & viral reach hashtags (starting with #).
6. nicheHashtags: 6-8 hyper-targeted niche hashtags (starting with #).
7. spokenSummary: 2-3 sentence spoken Hinglish executive summary citing real top views & top fix.`;

    const interaction = await createInteractionWithFallback({
      input: prompt,
      system_instruction:
        "You are ULTRON acting as Boss's Instagram growth strategist. Ground every insight strictly in the verified metrics provided, never invent metrics, and deliver copy-ready viral captions & hashtags.",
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
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
