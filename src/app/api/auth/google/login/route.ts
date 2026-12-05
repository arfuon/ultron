import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { encryptJson } from "@/lib/crypto";
import {
  CALENDAR_WRITE_SCOPE,
  GOOGLE_STATE_COOKIE,
  READONLY_SCOPES,
  SEARCH_CONSOLE_READ_SCOPE,
  YOUTUBE_WRITE_SCOPE,
  getRedirectUri,
  isGoogleOAuthConfigured,
} from "@/lib/google-oauth";

export async function GET(req: NextRequest) {
  if (!isGoogleOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          "Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.local or Vercel.",
      },
      { status: 503 }
    );
  }

  const upgrade = req.nextUrl.searchParams.get("upgrade");
  const returnTo = req.nextUrl.searchParams.get("returnTo") || "/google";
  const safeReturnTo = returnTo.startsWith("/") ? returnTo : "/google";
  const mobileApp =
    req.nextUrl.searchParams.get("mobileApp") === "1" ||
    req.headers.get("x-requested-with") === "com.ultron.assistant";

  const scopes = [...READONLY_SCOPES];
  if (upgrade === "calendar") {
    scopes.push(CALENDAR_WRITE_SCOPE);
  } else if (upgrade === "youtube") {
    scopes.push(YOUTUBE_WRITE_SCOPE);
  } else if (upgrade === "searchconsole") {
    scopes.push(SEARCH_CONSOLE_READ_SCOPE);
  }

  const state = crypto.randomBytes(24).toString("hex");
  const redirectUri = getRedirectUri(req);

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scopes.join(" "));
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set(
    GOOGLE_STATE_COOKIE,
    encryptJson({ state, returnTo: safeReturnTo, mobileApp }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 10,
    }
  );
  return res;
}
