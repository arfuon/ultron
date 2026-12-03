import { NextRequest, NextResponse } from "next/server";
import {
  createCalendarEvent,
  fetchTodayCalendarEvents,
} from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";

export async function GET(req: NextRequest) {
  const timeZone = req.nextUrl.searchParams.get("timeZone") || "Asia/Kolkata";
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  if (!session || !status.hasCalendarRead) {
    return NextResponse.json(
      { error: "Google Calendar read access is not connected." },
      { status: 401 }
    );
  }

  try {
    const events = await fetchTodayCalendarEvents(
      session.access_token,
      timeZone
    );
    const res = NextResponse.json({ events });
    if (refreshed) setSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch calendar events";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  if (!session) {
    return NextResponse.json(
      { error: "Google account not connected.", needsScope: "calendar" },
      { status: 401 }
    );
  }

  if (!status.hasCalendarWrite) {
    return NextResponse.json(
      {
        error:
          "Calendar write permission not yet granted. Grant Calendar write access first.",
        needsScope: "calendar",
      },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      summary?: string;
      startIso?: string;
      endIso?: string;
      description?: string;
      timeZone?: string;
    };

    if (!body.summary || !body.startIso || !body.endIso) {
      return NextResponse.json(
        { error: "summary, startIso, and endIso are required" },
        { status: 400 }
      );
    }

    const created = await createCalendarEvent(session.access_token, {
      summary: body.summary,
      startIso: body.startIso,
      endIso: body.endIso,
      description: body.description,
      timeZone: body.timeZone || "Asia/Kolkata",
    });

    const res = NextResponse.json({ event: created });
    if (refreshed) setSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create calendar event";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
