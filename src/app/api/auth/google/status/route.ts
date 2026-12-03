import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  getAuthStatusFromSession,
  getRedirectUri,
  getValidGoogleSession,
  isGoogleOAuthConfigured,
  setSessionCookie,
} from "@/lib/google-oauth";

export async function GET(req: NextRequest) {
  const configured = isGoogleOAuthConfigured();
  const redirectUri = getRedirectUri(req);
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  const res = NextResponse.json({
    configured,
    redirectUri,
    ...status,
  });

  if (session && refreshed) {
    setSessionCookie(res, session);
  }

  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ disconnected: true });
  clearSessionCookie(res);
  return res;
}
