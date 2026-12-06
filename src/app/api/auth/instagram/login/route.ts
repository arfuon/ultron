import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { encryptJson } from "@/lib/crypto";
import {
  FB_INSTAGRAM_SCOPES,
  INSTAGRAM_STATE_COOKIE,
  getInstagramRedirectUri,
  isInstagramOAuthConfigured,
} from "@/lib/instagram-oauth";

export async function GET(req: NextRequest) {
  if (!isInstagramOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          "Instagram/Meta App is not configured. Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET in .env.local or Vercel.",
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
  const configId = process.env.INSTAGRAM_LOGIN_CONFIG_ID?.trim();

  const authUrl = new URL("https://www.facebook.com/v22.0/dialog/oauth");
  authUrl.searchParams.set("client_id", process.env.INSTAGRAM_APP_ID!.trim());
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("state", state);

  if (configId) {
    authUrl.searchParams.set("config_id", configId);
    authUrl.searchParams.set("override_default_response_type", "true");
  } else {
    authUrl.searchParams.set("scope", FB_INSTAGRAM_SCOPES.join(","));
  }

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
