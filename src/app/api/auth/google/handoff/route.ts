import { NextRequest, NextResponse } from "next/server";
import { decryptJson } from "@/lib/crypto";
import {
  setSessionCookie,
  type GoogleTokenSession,
} from "@/lib/google-oauth";

interface HandoffPayload {
  session?: GoogleTokenSession;
  exp: number;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const returnTo = req.nextUrl.searchParams.get("returnTo") || "/google";
  const safeReturnTo =
    returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/google";

  if (!token) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=missing_handoff_token", req.url)
    );
  }

  const parsed = decryptJson<HandoffPayload>(token);
  if (
    !parsed?.session?.access_token ||
    typeof parsed.exp !== "number" ||
    Date.now() > parsed.exp
  ) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=expired_handoff_token", req.url)
    );
  }

  const res = NextResponse.redirect(new URL(safeReturnTo, req.url));
  setSessionCookie(res, parsed.session);
  return res;
}
