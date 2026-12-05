import { NextRequest, NextResponse } from "next/server";
import { decryptJson, encryptJson } from "@/lib/crypto";
import {
  GOOGLE_STATE_COOKIE,
  getRedirectUri,
  isGoogleOAuthConfigured,
  readGoogleSession,
  setSessionCookie,
  type GoogleTokenSession,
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
    ? decryptJson<{ state: string; returnTo: string; mobileApp?: boolean }>(
        stateCookie
      )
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
  const nextSession: GoogleTokenSession = {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token || existing?.refresh_token,
    expires_at: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
    scope: mergedScopes,
    email: email || existing?.email,
    name: name || existing?.name,
    picture: picture || existing?.picture,
  };

  if (parsedState.mobileApp) {
    const handoffToken = encryptJson({
      session: nextSession,
      exp: Date.now() + 120_000,
    });
    const deepLink = `com.ultron.assistant://auth?token=${encodeURIComponent(
      handoffToken
    )}&returnTo=${encodeURIComponent(targetPath)}`;

    const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>Returning to ULTRON App...</title>
    <style>
      body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:#02050b; color:#e2e8f0; font-family:system-ui,-apple-system,sans-serif; padding:24px; text-align:center; }
      .card { max-width:380px; width:100%; border:1px solid rgba(0,229,255,0.4); border-radius:22px; background:rgba(6,16,30,0.95); padding:28px 22px; box-shadow:0 0 40px rgba(0,229,255,0.18); }
      .tag { font-family:monospace; font-size:11px; letter-spacing:0.18em; color:#00e5ff; margin-bottom:10px; }
      h1 { font-size:19px; margin:0 0 10px; color:#fff; }
      p { font-size:13px; color:#94a3b8; line-height:1.5; margin:0 0 20px; }
      a.btn { display:inline-block; width:100%; box-sizing:border-box; padding:14px 18px; border-radius:999px; background:linear-gradient(90deg,#10b981,#06b6d4); color:#021014; font-weight:700; font-size:14px; text-decoration:none; letter-spacing:0.06em; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="tag">ULTRON // GOOGLE OAUTH VERIFIED</div>
      <h1>Google Account Connected</h1>
      <p>Returning to your ULTRON Android app automatically...</p>
      <a class="btn" href="${deepLink.replace(/"/g, "&quot;")}">OPEN ULTRON APP</a>
    </div>
    <script>
      setTimeout(function () {
        window.location.href = ${JSON.stringify(deepLink)};
      }, 150);
    </script>
  </body>
</html>`;

    const mobileRes = new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
    setSessionCookie(mobileRes, nextSession);
    mobileRes.cookies.set(GOOGLE_STATE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return mobileRes;
  }

  const res = NextResponse.redirect(new URL(targetPath, req.url));
  setSessionCookie(res, nextSession);

  res.cookies.set(GOOGLE_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  return res;
}
