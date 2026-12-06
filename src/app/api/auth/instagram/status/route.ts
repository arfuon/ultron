import { NextRequest, NextResponse } from "next/server";
import {
  clearInstagramSessionCookie,
  getInstagramAuthStatus,
  getValidInstagramSession,
  resolveInstagramSessionFromToken,
  setInstagramSessionCookie,
} from "@/lib/instagram-oauth";

export async function GET() {
  const { session, refreshed } = await getValidInstagramSession();
  const res = NextResponse.json(getInstagramAuthStatus(session));
  if (refreshed && session) {
    setInstagramSessionCookie(res, session);
  }
  return res;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { accessToken?: string };
    const token = body.accessToken?.trim();
    if (!token) {
      return NextResponse.json(
        { error: "Paste a valid Meta or Instagram Graph Access Token." },
        { status: 400 }
      );
    }

    const session = await resolveInstagramSessionFromToken(token);
    const res = NextResponse.json(getInstagramAuthStatus(session));
    setInstagramSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to verify Instagram token";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  clearInstagramSessionCookie(res);
  return res;
}
