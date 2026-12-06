import { NextRequest, NextResponse } from "next/server";
import { decryptJson, encryptJson } from "@/lib/crypto";
import {
  INSTAGRAM_STATE_COOKIE,
  getInstagramRedirectUri,
  isInstagramOAuthConfigured,
  setInstagramSessionCookie,
  type InstagramTokenSession,
} from "@/lib/instagram-oauth";

export async function GET(req: NextRequest) {
  const error = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (error) {
    return NextResponse.redirect(
      new URL(`/google?ig_error=${encodeURIComponent(error)}`, req.url)
    );
  }

  const stateCookie = req.cookies.get(INSTAGRAM_STATE_COOKIE)?.value;
  const parsedState = stateCookie
    ? decryptJson<{ state: string; returnTo: string; mobileApp?: boolean }>(
        stateCookie
      )
    : null;

  if (!code || !state || !parsedState || parsedState.state !== state) {
    return NextResponse.redirect(
      new URL("/google?ig_error=invalid_state", req.url)
    );
  }

  if (!isInstagramOAuthConfigured()) {
    return NextResponse.redirect(
      new URL("/google?ig_error=not_configured", req.url)
    );
  }

  const redirectUri = getInstagramRedirectUri(req);
  const cleanCode = code.replace(/#_$/, "");

  const tokenBody = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID!.trim(),
    client_secret: process.env.INSTAGRAM_APP_SECRET!.trim(),
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code: cleanCode,
  });

  const shortResp = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });

  if (!shortResp.ok) {
    return NextResponse.redirect(
      new URL("/google?ig_error=token_exchange_failed", req.url)
    );
  }

  const shortData = (await shortResp.json()) as {
    access_token?: string;
    user_id?: string | number;
  };

  if (!shortData.access_token) {
    return NextResponse.redirect(
      new URL("/google?ig_error=missing_access_token", req.url)
    );
  }

  let finalToken = shortData.access_token;
  let expiresInSec = 3600;

  // Upgrade short-lived token to 60-day long-lived token
  try {
    const exchangeUrl = new URL("https://graph.instagram.com/access_token");
    exchangeUrl.searchParams.set("grant_type", "ig_exchange_token");
    exchangeUrl.searchParams.set(
      "client_secret",
      process.env.INSTAGRAM_APP_SECRET!.trim()
    );
    exchangeUrl.searchParams.set("access_token", shortData.access_token);
    const longResp = await fetch(exchangeUrl.toString());
    if (longResp.ok) {
      const longData = (await longResp.json()) as {
        access_token?: string;
        expires_in?: number;
      };
      if (longData.access_token) {
        finalToken = longData.access_token;
        expiresInSec = longData.expires_in ?? 60 * 24 * 3600;
      }
    }
  } catch {
    // Fallback to short-lived token
  }

  let userId = String(shortData.user_id || "");
  let username: string | undefined;
  let name: string | undefined;
  let accountType: string | undefined;

  try {
    const meUrl = new URL("https://graph.instagram.com/v22.0/me");
    meUrl.searchParams.set("fields", "user_id,id,username,name,account_type");
    meUrl.searchParams.set("access_token", finalToken);
    const meResp = await fetch(meUrl.toString());
    if (meResp.ok) {
      const me = (await meResp.json()) as {
        user_id?: string;
        id?: string;
        username?: string;
        name?: string;
        account_type?: string;
      };
      userId = String(me.user_id || me.id || userId);
      username = me.username;
      name = me.name;
      accountType = me.account_type;
    }
  } catch {
    // Non-fatal
  }

  const targetPath = parsedState.returnTo || "/google";
  const nextSession: InstagramTokenSession = {
    access_token: finalToken,
    user_id: userId,
    username,
    name,
    account_type: accountType,
    expires_at: Date.now() + expiresInSec * 1000,
  };

  if (parsedState.mobileApp) {
    const handoffToken = encryptJson({
      instagramSession: nextSession,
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
      .card { max-width:380px; width:100%; border:1px solid rgba(255,48,70,0.45); border-radius:22px; background:rgba(12,6,18,0.95); padding:28px 22px; box-shadow:0 0 40px rgba(255,48,70,0.2); }
      .tag { font-family:monospace; font-size:11px; letter-spacing:0.18em; color:#f472b6; margin-bottom:10px; }
      h1 { font-size:19px; margin:0 0 10px; color:#fff; }
      p { font-size:13px; color:#94a3b8; line-height:1.5; margin:0 0 20px; }
      a.btn { display:inline-block; width:100%; box-sizing:border-box; padding:14px 18px; border-radius:999px; background:linear-gradient(90deg,#ec4899,#ff3046); color:#fff; font-weight:700; font-size:14px; text-decoration:none; letter-spacing:0.06em; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="tag">ULTRON // INSTAGRAM CREATOR LINKED</div>
      <h1>Instagram Account Connected</h1>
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
    setInstagramSessionCookie(mobileRes, nextSession);
    mobileRes.cookies.set(INSTAGRAM_STATE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return mobileRes;
  }

  const res = NextResponse.redirect(new URL(targetPath, req.url));
  setInstagramSessionCookie(res, nextSession);
  res.cookies.set(INSTAGRAM_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
