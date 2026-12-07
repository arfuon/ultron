import { NextRequest, NextResponse } from "next/server";
import { fetchTechnoWizContext } from "@/lib/business-context";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import {
  computeYouTubeGrowthAudit,
  fetchYouTubeDashboard,
} from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import { gatherLiveWebContext } from "@/lib/live-web";
import type {
  CreatorCaptionSuggestion,
  VoiceGender,
  YouTubeChannelStats,
  YouTubeCommentItem,
  YouTubeGrowthAudit,
  YouTubeStrategyAdvice,
  YouTubeVideoIdea,
  YouTubeVideoItem,
} from "@/lib/types";

export async function GET() {
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  if (!session || !status.hasYouTubeRead) {
    return NextResponse.json(
      { error: "YouTube read access is not connected." },
      { status: 401 }
    );
  }

  try {
    const data = await fetchYouTubeDashboard(session.access_token);
    const res = NextResponse.json(data);
    if (refreshed) setSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load YouTube data";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

interface YouTubeAiSuggestions extends YouTubeStrategyAdvice {
  commentDrafts: Array<{
    commentId: string;
    suggestedReply: string;
  }>;
}

const YT_SUGGESTIONS_SCHEMA = {
  type: "object",
  properties: {
    performanceDiagnosis: { type: "string" },
    viewsImprovementFixes: {
      type: "array",
      items: { type: "string" },
    },
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          hook: { type: "string" },
          angle: { type: "string" },
          format: { type: "string", enum: ["Short", "Long"] },
        },
        required: ["title", "hook", "angle", "format"],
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
    commentDrafts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          commentId: { type: "string" },
          suggestedReply: { type: "string" },
        },
        required: ["commentId", "suggestedReply"],
      },
    },
  },
  required: [
    "performanceDiagnosis",
    "viewsImprovementFixes",
    "ideas",
    "captions",
    "trendingHashtags",
    "nicheHashtags",
    "spokenSummary",
    "commentDrafts",
  ],
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      channel: YouTubeChannelStats | null;
      videos: YouTubeVideoItem[];
      comments: YouTubeCommentItem[];
      audit?: YouTubeGrowthAudit | null;
      voiceGender?: VoiceGender;
    };

    const videos = Array.isArray(body.videos) ? body.videos : [];
    const comments = Array.isArray(body.comments) ? body.comments : [];
    const audit = body.audit || computeYouTubeGrowthAudit(videos);
    const gender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";

    const topicSeed =
      audit.topVideoTitle || body.channel?.title || "YouTube creator growth";
    const [technoWiz, liveTrends] = await Promise.all([
      fetchTechnoWizContext().catch(() => ({ contextText: "", sources: [] })),
      gatherLiveWebContext(
        `youtube shorts web development saas digital products trends india ${topicSeed.slice(0, 70)}`
      ).catch(() => ({ contextText: "", sources: [] })),
    ]);

    const sortedByViews = [...videos].sort(
      (a, b) => Number(b.viewCount || 0) - Number(a.viewCount || 0)
    );

    const prompt = `Analyze Boss's YouTube channel data accurately and return a deep, TechnoWiz-aligned growth blueprint.
STRICT ACCURACY & BUSINESS RULE:
- NEVER give generic advice. Connect ideas & CTAs to Boss's real business:
  * TechnoWiz Agency (` +
      "`https://technowiz.dev/`" +
      `): Custom websites, web apps, mobile apps, UI/UX for businesses & startups.
  * TechnoWiz Store (` +
      "`https://technowiz.pythonanywhere.com/`" +
      `): Ready-made website templates & business tools.
- Use ONLY the exact subscriber, view, like, comment, engagement %, and Shorts vs Long-form metrics provided below. NEVER invent fake analytics numbers or miscalculate totals.
- Language: Crisp Hinglish (Roman script) for performanceDiagnosis, fixes, captions, and spokenSummary (${
      gender === "female"
        ? "use female Hindi verbs: main bata rahi hoon, karungi"
        : "use male Hindi verbs: main bata raha hoon, karunga"
    }).

${technoWiz.contextText}

Channel: ${JSON.stringify(body.channel ? { title: body.channel.title, subs: body.channel.subscriberCount, views: body.channel.viewCount, videos: body.channel.videoCount } : null)}
Audit (${audit.analyzedVideos} vids): ${JSON.stringify(audit)}
Top Videos: ${JSON.stringify(
      sortedByViews.slice(0, 4).map((v) => ({
        title: v.title,
        views: v.viewCount,
        likes: v.likeCount,
        comments: v.commentCount,
        isShort: v.isShort,
        engPct: v.engagementRatePct,
      }))
    )}
Lowest Videos: ${JSON.stringify(
      sortedByViews.slice(-3).map((v) => ({
        title: v.title,
        views: v.viewCount,
        isShort: v.isShort,
        engPct: v.engagementRatePct,
      }))
    )}
Comments: ${JSON.stringify(
      comments.slice(0, 6).map((c) => ({
        commentId: c.commentId,
        author: c.authorDisplayName,
        videoTitle: c.videoTitle?.slice(0, 60),
        text: c.textDisplay.slice(0, 140),
      }))
    )}
${liveTrends.contextText ? `Trends:\n${liveTrends.contextText.slice(0, 700)}` : ""}

Generate:
1. performanceDiagnosis: Exact analysis of Shorts vs Long-form performance, top video vs weak video contrast, and why views/engagement or client leads are at current levels.
2. viewsImprovementFixes: 3 concrete changes (CTR/thumbnail/title/first-15s retention/proof-of-work screen recordings/upload cadence) to immediately improve views and client leads.
3. ideas: 3 high-CTR next video/Short ideas (with format "Short" or "Long", 3-sec hook, and TechnoWiz client/store angle).
4. captions: 3 ready-to-copy YouTube descriptions/hook captions linking naturally to technowiz.dev & technowiz.pythonanywhere.com.
5. trendingHashtags: 6-8 high-discovery YouTube trending hashtags (starting with #).
6. nicheHashtags: 6-8 targeted topic hashtags for Boss's agency & store niche (starting with #).
7. spokenSummary: 2-3 sentence spoken Hinglish briefing for Boss citing real top views & #1 growth fix.
8. commentDrafts: Concise creator-friendly reply drafts for each comment.`;

    const interaction = await createInteractionWithFallback({
      input: prompt,
      fastMode: true,
      generation_config: {
        max_output_tokens: 2800,
      },
      system_instruction:
        "You are ULTRON acting as Boss's precision YouTube growth strategist for TechnoWiz (technowiz.dev & technowiz.pythonanywhere.com). Always cite exact verified metrics and avoid generic fluff or invented numbers.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: YT_SUGGESTIONS_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<YouTubeAiSuggestions>(
      interaction.output_text
    );

    const strategy: YouTubeStrategyAdvice | null = parsed
      ? {
          performanceDiagnosis: parsed.performanceDiagnosis || "",
          viewsImprovementFixes: parsed.viewsImprovementFixes || [],
          ideas: (parsed.ideas || []) as YouTubeVideoIdea[],
          captions: (parsed.captions || []) as CreatorCaptionSuggestion[],
          trendingHashtags: parsed.trendingHashtags || [],
          nicheHashtags: parsed.nicheHashtags || [],
          spokenSummary: parsed.spokenSummary || "",
        }
      : null;

    return NextResponse.json({
      audit,
      strategy,
      ideas: parsed?.ideas || [],
      commentDrafts: parsed?.commentDrafts || [],
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate YouTube drafts";
    const status = message.includes("429") ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
