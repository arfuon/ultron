import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { decryptJson, encryptJson } from "./crypto";
import type { InstagramAuthStatus } from "./types";

export const INSTAGRAM_SESSION_COOKIE = "ultron_instagram_session";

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
    maxAge: 60 * 60 * 24 * 60,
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
  if (raw) {
    const parsed = decryptJson<InstagramTokenSession>(raw);
    if (parsed?.access_token) return parsed;
  }

  const envToken = process.env.INSTAGRAM_ACCESS_TOKEN?.trim();
  if (envToken) {
    return {
      access_token: envToken,
      user_id: process.env.INSTAGRAM_IG_USER_ID?.trim() || "",
      api_mode: envToken.startsWith("IGAA")
        ? "instagram_graph"
        : "facebook_graph",
      expires_at: Date.now() + 60 * 24 * 3600 * 1000,
    };
  }

  return null;
}

export async function resolveFacebookInstagramAccount(accessToken: string): Promise<{
  userId: string;
  username?: string;
  name?: string;
  accountType?: string;
}> {
  // 1. Unified Login / System User Access Token endpoint (no Facebook Page required)
  try {
    const assignedUrl = new URL(
      "https://graph.facebook.com/v22.0/me/assigned_instagram_accounts"
    );
    assignedUrl.searchParams.set("fields", "id,username,name");
    assignedUrl.searchParams.set("access_token", accessToken);
    const assignedResp = await fetch(assignedUrl.toString());
    if (assignedResp.ok) {
      const assignedJson = (await assignedResp.json()) as {
        data?: Array<{ id?: string; username?: string; name?: string }>;
      };
      const firstIg = (assignedJson.data || []).find((a) => Boolean(a.id));
      if (firstIg?.id) {
        return {
          userId: firstIg.id,
          username: firstIg.username,
          name: firstIg.name,
          accountType: "PROFESSIONAL",
        };
      }
    }
  } catch {
    // Fall back to Facebook Page lookup below
  }

  // 2. Classic Page-linked Instagram lookup
  const accountsUrl = new URL("https://graph.facebook.com/v22.0/me/accounts");
  accountsUrl.searchParams.set(
    "fields",
    "id,name,instagram_business_account{id,username,name,followers_count},connected_instagram_account{id,username,name,followers_count}"
  );
  accountsUrl.searchParams.set("access_token", accessToken);

  const accResp = await fetch(accountsUrl.toString());
  if (!accResp.ok) {
    const errText = await accResp.text();
    throw new Error(`Graph token lookup failed (${accResp.status}): ${errText}`);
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
    "No Instagram account assigned/linked to this token. Assign your Instagram asset in Meta Business Settings -> System Users (or link a Facebook Page)."
  );
}

export async function resolveInstagramSessionFromToken(
  token: string
): Promise<InstagramTokenSession> {
  if (token.startsWith("IGAA")) {
    const meUrl = new URL("https://graph.instagram.com/v22.0/me");
    meUrl.searchParams.set("fields", "user_id,id,username,name,account_type");
    meUrl.searchParams.set("access_token", token);

    const meResp = await fetch(meUrl.toString());
    if (!meResp.ok) {
      const errText = await meResp.text().catch(() => "");
      throw new Error(
        `Instagram token verification failed (${meResp.status}). ${errText.slice(
          0,
          140
        )}`
      );
    }

    const me = (await meResp.json()) as {
      user_id?: string;
      id?: string;
      username?: string;
      name?: string;
      account_type?: string;
    };

    return {
      access_token: token,
      user_id: String(me.user_id || me.id || ""),
      api_mode: "instagram_graph",
      username: me.username,
      name: me.name,
      account_type: me.account_type,
      expires_at: Date.now() + 60 * 24 * 3600 * 1000,
    };
  }

  const resolved = await resolveFacebookInstagramAccount(token);
  return {
    access_token: token,
    user_id: resolved.userId,
    api_mode: "facebook_graph",
    username: resolved.username,
    name: resolved.name,
    account_type: resolved.accountType,
    expires_at: Date.now() + 60 * 24 * 3600 * 1000,
  };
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

  if (
    session.api_mode === "facebook_graph" ||
    session.access_token.startsWith("EAA")
  ) {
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
  session: InstagramTokenSession | null
): InstagramAuthStatus {
  return {
    connected: Boolean(session?.access_token),
    userId: session?.user_id,
    username: session?.username,
    name: session?.name,
    accountType: session?.account_type,
  };
}
