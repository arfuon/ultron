import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import { fetchYouTubeDashboard } from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import type {
  YouTubeChannelStats,
  YouTubeCommentItem,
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

interface YouTubeAiSuggestions {
  ideas: YouTubeVideoIdea[];
  commentDrafts: Array<{
    commentId: string;
    suggestedReply: string;
  }>;
}

const YT_SUGGESTIONS_SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          hook: { type: "string" },
          angle: { type: "string" },
        },
        required: ["title", "hook", "angle"],
      },
    },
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
  required: ["ideas", "commentDrafts"],
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      channel: YouTubeChannelStats | null;
      videos: YouTubeVideoItem[];
      comments: YouTubeCommentItem[];
    };

    const prompt = `Analyze Boss's YouTube channel data and generate:
1. 3 high-CTR next video ideas & clickable titles tailored to their recent videos.
2. Concise, authentic, creator-friendly draft replies for each of the top comments below (match the commenter's English/Hinglish vibe).

Channel: ${JSON.stringify(body.channel)}
Latest Videos: ${JSON.stringify(body.videos.slice(0, 6))}
Top Comments: ${JSON.stringify(
      body.comments.slice(0, 8).map((c) => ({
        commentId: c.commentId,
        author: c.authorDisplayName,
        videoTitle: c.videoTitle,
        text: c.textDisplay,
      }))
    )}`;

    const interaction = await createInteractionWithFallback({
      input: prompt,
      system_instruction:
        "You are ULTRON acting as Boss's YouTube strategist. Return crisp, high-impact titles and natural reply drafts.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: YT_SUGGESTIONS_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<YouTubeAiSuggestions>(
      interaction.output_text
    );

    return NextResponse.json({
      ideas: parsed?.ideas || [],
      commentDrafts: parsed?.commentDrafts || [],
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate YouTube drafts";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
