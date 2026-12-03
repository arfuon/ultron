import { NextRequest, NextResponse } from "next/server";
import { postYouTubeCommentReply } from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";

export async function POST(req: NextRequest) {
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  if (!session) {
    return NextResponse.json(
      { error: "Google account not connected.", needsScope: "youtube" },
      { status: 401 }
    );
  }

  if (!status.hasYouTubeWrite) {
    return NextResponse.json(
      {
        error:
          "YouTube reply permission not yet granted. Authorize YouTube reply access first.",
        needsScope: "youtube",
      },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      parentId?: string;
      text?: string;
    };

    const parentId = body.parentId?.trim();
    const text = body.text?.trim();
    if (!parentId || !text) {
      return NextResponse.json(
        { error: "parentId and reply text are required" },
        { status: 400 }
      );
    }

    const posted = await postYouTubeCommentReply(
      session.access_token,
      parentId,
      text
    );

    const res = NextResponse.json({ posted });
    if (refreshed) setSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to post YouTube reply";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
