import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { decryptJson, encryptJson } from "./crypto";
import type { InstagramAuthStatus } from "./types";

export const INSTAGRAM_SESSION_COOKIE = "ultron_instagram_session";
export const INSTAGRAM_STATE_COOKIE = "ultron_instagram_oauth_state";

export const FB_INSTAGRAM_SCOPES = [
  "instagram_basic",
  "instagram_manage_insights",
  "pages_show_list",
  "pages_read_engagement",
];

export type InstagramApiHostMode = "facebook_graph" | "instagram_graph";

export interface InstagramTokenSession {
  access_token: string;
  user_id: string;
  api_mode?: InstagramApiHostMode;
  username?: string;
  name?: string;
  account_type?: string;
  expires_at: number;
}

export function isInstagramOAuthConfigured(): boolean {
  return Boolean(
    process.env.INSTAGRAM_APP_ID?.trim() &&
      process.env.INSTAGRAM_APP_SECRET?.trim()
  );
}

export function getInstagramRedirectUri(req: NextRequest): string {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const host = forwardedHost || req.headers.get("host");
  const forwardedProto = req.headers.get("x-forwarded-proto");

  if (host) {
    const isLocalHost =
      host.includes("localhost") ||
      host.startsWith("127.0.0.1") ||
      host.startsWith("[::1]");
    const proto = forwardedProto || (isLocalHost ? "http" : "https");
    return `${proto}://${host}/api/auth/instagram/callback`;
  }

  if (req.nextUrl?.origin) {
    return `${req.nextUrl.origin}/api/auth/instagram/callback`;
  }

  const base = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
  return `${base}/api/auth/instagram/callback`;
}

export function setInstagramSessionCookie(
  res: NextResponse,
  session: InstagramTokenSession
): void {
  const encrypted = encryptJson(session);
  res.cookies.set(INSTAGRAM_SESSION_COOKIE, encrypted, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 45,
  });
}

export function clearInstagramSessionCookie(res: NextResponse): void {
  res.cookies.set(INSTAGRAM_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function readInstagramSession(): Promise<InstagramTokenSession | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(INSTAGRAM_SESSION_COOKIE)?.value;
  if (!raw) return null;
  return decryptJson<InstagramTokenSession>(raw);
}

export async function resolveFacebookInstagramAccount(accessToken: string): Promise<{
  userId: string;
  username?: string;
  name?: string;
  accountType?: string;
}> {
  const accountsUrl = new URL("https://graph.facebook.com/v22.0/me/accounts");
  accountsUrl.searchParams.set(
    "fields",
    "id,name,instagram_business_account{id,username,name,followers_count},connected_instagram_account{id,username,name,followers_count}"
  );
  accountsUrl.searchParams.set("access_token", accessToken);

  const accResp = await fetch(accountsUrl.toString());
  if (!accResp.ok) {
    const errText = await accResp.text();
    throw new Error(`Facebook Pages lookup failed (${accResp.status}): ${errText}`);
  }

  const accData = (await accResp.json()) as {
    data?: Array<{
      id?: string;
      name?: string;
      instagram_business_account?: {
        id?: string;
        username?: string;
        name?: string;
      };
      connected_instagram_account?: {
        id?: string;
        username?: string;
        name?: string;
      };
    }>;
  };

  for (const page of accData.data || []) {
    const ig = page.instagram_business_account || page.connected_instagram_account;
    if (ig?.id) {
      return {
        userId: ig.id,
        username: ig.username,
        name: ig.name || page.name,
        accountType: "PROFESSIONAL",
      };
    }
  }

  throw new Error(
    "No Instagram Business/Creator account linked to your Facebook Pages. In Instagram App -> Edit Profile -> Page, link a Facebook Page and retry."
  );
}

export async function getValidInstagramSession(): Promise<{
  session: InstagramTokenSession | null;
  refreshed: boolean;
}> {
  const session = await readInstagramSession();
  if (!session || !session.access_token) {
    return { session: null, refreshed: false };
  }

  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  if (session.expires_at > Date.now() + sevenDaysMs) {
    return { session, refreshed: false };
  }

  // Only Instagram-host IGAA tokens support ig_refresh_token directly; Facebook EAA long-lived tokens last ~60 days
  if (session.api_mode === "facebook_graph" || session.access_token.startsWith("EAA")) {
    return session.expires_at > Date.now()
      ? { session, refreshed: false }
      : { session: null, refreshed: false };
  }

  try {
    const url = new URL("https://graph.instagram.com/refresh_access_token");
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", session.access_token);
    const resp = await fetch(url.toString());
    if (!resp.ok) {
      return session.expires_at > Date.now()
        ? { session, refreshed: false }
        : { session: null, refreshed: false };
    }
    const data = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) {
      return { session, refreshed: false };
    }
    return {
      session: {
        ...session,
        access_token: data.access_token,
        expires_at: Date.now() + (data.expires_in ?? 60 * 24 * 3600) * 1000,
      },
      refreshed: true,
    };
  } catch {
    return { session, refreshed: false };
  }
}

export function getInstagramAuthStatus(
  session: InstagramTokenSession | null,
  req?: NextRequest
): InstagramAuthStatus {
  return {
    configured: isInstagramOAuthConfigured(),
    connected: Boolean(session?.access_token),
    userId: session?.user_id,
    username: session?.username,
    name: session?.name,
    accountType: session?.account_type,
    redirectUri: req ? getInstagramRedirectUri(req) : undefined,
  };
}
