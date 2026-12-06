import { NextRequest, NextResponse } from "next/server";
import {
  clearInstagramSessionCookie,
  getInstagramAuthStatus,
  getValidInstagramSession,
  resolveFacebookInstagramAccount,
  setInstagramSessionCookie,
  type InstagramTokenSession,
} from "@/lib/instagram-oauth";

export async function GET(req: NextRequest) {
  const { session, refreshed } = await getValidInstagramSession();
  const status = getInstagramAuthStatus(session, req);
  const res = NextResponse.json(status);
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
        { error: "Paste a valid Instagram or Meta Graph Access Token." },
        { status: 400 }
      );
    }

    let session: InstagramTokenSession;

    if (token.startsWith("IGAA")) {
      const meUrl = new URL("https://graph.instagram.com/v22.0/me");
      meUrl.searchParams.set("fields", "user_id,id,username,name,account_type");
      meUrl.searchParams.set("access_token", token);

      const meResp = await fetch(meUrl.toString());
      if (!meResp.ok) {
        const errText = await meResp.text().catch(() => "");
        return NextResponse.json(
          {
            error: `Instagram token verification failed (${meResp.status}). ${errText.slice(
              0,
              140
            )}`,
          },
          { status: 400 }
        );
      }

      const me = (await meResp.json()) as {
        user_id?: string;
        id?: string;
        username?: string;
        name?: string;
        account_type?: string;
      };

      session = {
        access_token: token,
        user_id: String(me.user_id || me.id || ""),
        api_mode: "instagram_graph",
        username: me.username,
        name: me.name,
        account_type: me.account_type,
        expires_at: Date.now() + 60 * 24 * 3600 * 1000,
      };
    } else {
      const resolved = await resolveFacebookInstagramAccount(token);
      session = {
        access_token: token,
        user_id: resolved.userId,
        api_mode: "facebook_graph",
        username: resolved.username,
        name: resolved.name,
        account_type: resolved.accountType,
        expires_at: Date.now() + 60 * 24 * 3600 * 1000,
      };
    }

    const res = NextResponse.json(getInstagramAuthStatus(session, req));
    setInstagramSessionCookie(res, session);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to verify Instagram token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  clearInstagramSessionCookie(res);
  return res;
}
