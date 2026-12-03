import { NextRequest, NextResponse } from "next/server";
import { decryptJson } from "@/lib/crypto";
import {
  GOOGLE_STATE_COOKIE,
  getRedirectUri,
  isGoogleOAuthConfigured,
  readGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";

export async function GET(req: NextRequest) {
  const error = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (error) {
    return NextResponse.redirect(
      new URL(`/google?oauth_error=${encodeURIComponent(error)}`, req.url)
    );
  }

  const stateCookie = req.cookies.get(GOOGLE_STATE_COOKIE)?.value;
  const parsedState = stateCookie
    ? decryptJson<{ state: string; returnTo: string }>(stateCookie)
    : null;

  if (!code || !state || !parsedState || parsedState.state !== state) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=invalid_state", req.url)
    );
  }

  if (!isGoogleOAuthConfigured()) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=not_configured", req.url)
    );
  }

  const redirectUri = getRedirectUri(req);
  const tokenBody = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID!,
    client_secret: process.env.GOOGLE_CLIENT_SECRET!,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });

  if (!tokenResp.ok) {
    return NextResponse.redirect(
      new URL("/google?oauth_error=token_exchange_failed", req.url)
    );
  }

  const tokenData = (await tokenResp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  let email: string | undefined;
  let name: string | undefined;
  let picture: string | undefined;

  try {
    const userResp = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      }
    );
    if (userResp.ok) {
      const profile = (await userResp.json()) as {
        email?: string;
        name?: string;
        picture?: string;
      };
      email = profile.email;
      name = profile.name;
      picture = profile.picture;
    }
  } catch {
    // Non-fatal if profile info fails
  }

  const existing = await readGoogleSession();
  const mergedScopes = Array.from(
    new Set([
      ...(existing?.scope ? existing.scope.split(/\s+/) : []),
      ...(tokenData.scope ? tokenData.scope.split(/\s+/) : []),
    ])
  )
    .filter(Boolean)
    .join(" ");

  const targetPath = parsedState.returnTo || "/google";
  const res = NextResponse.redirect(new URL(targetPath, req.url));
  setSessionCookie(res, {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token || existing?.refresh_token,
    expires_at: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
    scope: mergedScopes,
    email: email || existing?.email,
    name: name || existing?.name,
    picture: picture || existing?.picture,
  });

  res.cookies.set(GOOGLE_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  return res;
}
