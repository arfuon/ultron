import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { decryptJson, encryptJson } from "./crypto";
import type { GoogleAuthStatus } from "./types";

export const GOOGLE_SESSION_COOKIE = "ultron_google_session";
export const GOOGLE_STATE_COOKIE = "ultron_oauth_state";

export const SEARCH_CONSOLE_READ_SCOPE =
  "https://www.googleapis.com/auth/webmasters.readonly";

export const READONLY_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  SEARCH_CONSOLE_READ_SCOPE,
];

export const CALENDAR_WRITE_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";

export const YOUTUBE_WRITE_SCOPE =
  "https://www.googleapis.com/auth/youtube.force-ssl";

export interface GoogleTokenSession {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  scope: string;
  email?: string;
  name?: string;
  picture?: string;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  );
}

export function getRedirectUri(req: NextRequest): string {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const host = forwardedHost || req.headers.get("host");
  const forwardedProto = req.headers.get("x-forwarded-proto");

  if (host) {
    const isLocalHost =
      host.includes("localhost") ||
      host.startsWith("127.0.0.1") ||
      host.startsWith("[::1]");
    const proto = forwardedProto || (isLocalHost ? "http" : "https");
    return `${proto}://${host}/api/auth/google/callback`;
  }

  if (req.nextUrl?.origin) {
    return `${req.nextUrl.origin}/api/auth/google/callback`;
  }

  const base = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
  return `${base}/api/auth/google/callback`;
}

export function setSessionCookie(
  res: NextResponse,
  session: GoogleTokenSession
): void {
  const encrypted = encryptJson(session);
  res.cookies.set(GOOGLE_SESSION_COOKIE, encrypted, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(GOOGLE_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function readGoogleSession(): Promise<GoogleTokenSession | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(GOOGLE_SESSION_COOKIE)?.value;
  if (!raw) return null;
  return decryptJson<GoogleTokenSession>(raw);
}

export async function refreshGoogleAccessToken(
  session: GoogleTokenSession
): Promise<GoogleTokenSession | null> {
  if (
    !session.refresh_token ||
    !process.env.GOOGLE_CLIENT_ID ||
    !process.env.GOOGLE_CLIENT_SECRET
  ) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: session.refresh_token,
    grant_type: "refresh_token",
  });

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!resp.ok) {
    return null;
  }

  const data = (await resp.json()) as {
    access_token: string;
    expires_in?: number;
    scope?: string;
  };

  return {
    ...session,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in ?? 3600) * 1000,
    scope: data.scope || session.scope,
  };
}

export async function getValidGoogleSession(): Promise<{
  session: GoogleTokenSession | null;
  refreshed: boolean;
}> {
  const session = await readGoogleSession();
  if (!session) return { session: null, refreshed: false };

  if (Date.now() < session.expires_at - 60_000) {
    return { session, refreshed: false };
  }

  const updated = await refreshGoogleAccessToken(session);
  if (!updated) {
    return { session: null, refreshed: false };
  }
  return { session: updated, refreshed: true };
}

export function getAuthStatusFromSession(
  session: GoogleTokenSession | null
): GoogleAuthStatus {
  if (!session) {
    return {
      connected: false,
      scopes: [],
      hasCalendarRead: false,
      hasCalendarWrite: false,
      hasYouTubeRead: false,
      hasYouTubeWrite: false,
      hasSearchConsoleRead: false,
    };
  }

  const scopes = session.scope.split(/\s+/).filter(Boolean);
  const hasCalendarWrite = scopes.includes(CALENDAR_WRITE_SCOPE) ||
    scopes.includes("https://www.googleapis.com/auth/calendar");
  const hasCalendarRead =
    hasCalendarWrite ||
    scopes.includes("https://www.googleapis.com/auth/calendar.readonly");

  const hasYouTubeWrite =
    scopes.includes(YOUTUBE_WRITE_SCOPE) ||
    scopes.includes("https://www.googleapis.com/auth/youtube");
  const hasYouTubeRead =
    hasYouTubeWrite ||
    scopes.includes("https://www.googleapis.com/auth/youtube.readonly");

  const hasSearchConsoleRead =
    scopes.includes(SEARCH_CONSOLE_READ_SCOPE) ||
    scopes.includes("https://www.googleapis.com/auth/webmasters");

  return {
    connected: true,
    email: session.email,
    name: session.name,
    picture: session.picture,
    scopes,
    hasCalendarRead,
    hasCalendarWrite,
    hasYouTubeRead,
    hasYouTubeWrite,
    hasSearchConsoleRead,
  };
}
