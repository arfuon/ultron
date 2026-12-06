import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { encryptJson } from "@/lib/crypto";
import {
  INSTAGRAM_SCOPES,
  INSTAGRAM_STATE_COOKIE,
  getInstagramRedirectUri,
  isInstagramOAuthConfigured,
} from "@/lib/instagram-oauth";

export async function GET(req: NextRequest) {
  if (!isInstagramOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          "Instagram OAuth is not configured. Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET in .env.local or Vercel.",
      },
      { status: 503 }
    );
  }

  const returnTo = req.nextUrl.searchParams.get("returnTo") || "/google";
  const safeReturnTo = returnTo.startsWith("/") ? returnTo : "/google";
  const mobileApp =
    req.nextUrl.searchParams.get("mobileApp") === "1" ||
    req.headers.get("x-requested-with") === "com.ultron.assistant";

  const state = crypto.randomBytes(24).toString("hex");
  const redirectUri = getInstagramRedirectUri(req);

  const authUrl = new URL("https://www.instagram.com/oauth/authorize");
  authUrl.searchParams.set("client_id", process.env.INSTAGRAM_APP_ID!.trim());
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", INSTAGRAM_SCOPES.join(","));
  authUrl.searchParams.set("state", state);

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set(
    INSTAGRAM_STATE_COOKIE,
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
