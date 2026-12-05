import type { NextRequest } from "next/server";
import type { VoiceGender } from "./types";

export function escapeTwiml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function getTwilioVoice(gender: VoiceGender): string {
  return gender === "female"
    ? "Google.en-IN-Standard-A"
    : "Google.en-IN-Standard-B";
}

export function getPublicOrigin(req: NextRequest): string | null {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const host = forwardedHost || req.headers.get("host") || "";
  const forwardedProto = req.headers.get("x-forwarded-proto") || "https";

  if (
    host &&
    !host.includes("localhost") &&
    !host.startsWith("127.0.0.1") &&
    !host.startsWith("[::1]")
  ) {
    return `${forwardedProto}://${host}`;
  }

  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (
    configured &&
    configured.startsWith("https://") &&
    !configured.includes("localhost") &&
    !configured.includes("127.0.0.1")
  ) {
    return configured;
  }

  return null;
}

export function buildTwoWayCallTwiml(params: {
  spokenText: string;
  followUpPrompt?: string;
  gender: VoiceGender;
  gatherActionUrl?: string | null;
  hangup?: boolean;
}): string {
  const voice = getTwilioVoice(params.gender);
  const safeSpoken = escapeTwiml(params.spokenText);

  if (params.hangup || !params.gatherActionUrl) {
    const ending = params.hangup ? "<Hangup/>" : "";
    return `<Response><Pause length="1"/><Say voice="${voice}" language="en-IN">${safeSpoken}</Say>${ending}</Response>`;
  }

  const promptLine = escapeTwiml(
    params.followUpPrompt ||
      "Aap kuch kehna chahte hain toh boliye Boss, main sun raha hoon."
  );

  return `<Response><Pause length="1"/><Say voice="${voice}" language="en-IN">${safeSpoken}</Say><Gather input="speech" action="${escapeTwiml(
    params.gatherActionUrl
  )}" method="POST" language="en-IN" speechTimeout="auto" hints="Ultron, ok, snooze, cancel, yes, bye"><Say voice="${voice}" language="en-IN">${promptLine}</Say></Gather><Say voice="${voice}" language="en-IN">All systems standing by, Boss.</Say></Response>`;
}
