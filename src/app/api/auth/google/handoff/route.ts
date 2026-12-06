import { NextRequest, NextResponse } from "next/server";
import { decryptJson } from "@/lib/crypto";
import {
  setSessionCookie,
  type GoogleTokenSession,
} from "@/lib/google-oauth";
import {
  setInstagramSessionCookie,
  type InstagramTokenSession,
} from "@/lib/instagram-oauth";

interface HandoffPayload {
  session?: GoogleTokenSession;
  instagramSession?: InstagramTokenSession;
  exp: number;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const returnTo = req.nextUrl.searchParams.get("returnTo") || "/google";
  const safeReturnTo = returnTo.startsWith("/") ? returnTo : "/google";

  if (!token) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=missing_handoff_token", req.url)
    );
  }

  const parsed = decryptJson<HandoffPayload>(token);
  const hasValidGoogle = Boolean(parsed?.session?.access_token);
  const hasValidInstagram = Boolean(parsed?.instagramSession?.access_token);

  if (
    !parsed ||
    (!hasValidGoogle && !hasValidInstagram) ||
    typeof parsed.exp !== "number" ||
    Date.now() > parsed.exp
  ) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=expired_handoff_token", req.url)
    );
  }

  const res = NextResponse.redirect(new URL(safeReturnTo, req.url));
  if (parsed.session?.access_token) {
    setSessionCookie(res, parsed.session);
  }
  if (parsed.instagramSession?.access_token) {
    setInstagramSessionCookie(res, parsed.instagramSession);
  }
  return res;
}
