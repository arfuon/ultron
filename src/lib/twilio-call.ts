import { buildTwoWayCallTwiml } from "./twiml";
import type { VoiceGender } from "./types";

export function getTwilioConfig() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const fromNumber = process.env.TWILIO_FROM_NUMBER?.trim();
  const defaultTo = process.env.REMINDER_DEFAULT_TO_PHONE?.trim();
  const configured = Boolean(accountSid && authToken && fromNumber);
  return {
    accountSid,
    authToken,
    fromNumber,
    defaultTo,
    configured,
  };
}

export async function placeTwilioReminderCall(params: {
  to?: string;
  title?: string;
  message?: string;
  voiceGender?: VoiceGender;
  publicOrigin?: string | null;
}): Promise<{ callSid?: string; status: string; to: string }> {
  const cfg = getTwilioConfig();
  if (!cfg.configured || !cfg.accountSid || !cfg.authToken || !cfg.fromNumber) {
    throw new Error(
      "Twilio credentials are not set yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER in .env.local or Vercel."
    );
  }

  const rawTo = (params.to || cfg.defaultTo || "").trim().replace(/\s+/g, "");
  if (!/^\+[1-9]\d{6,14}$/.test(rawTo)) {
    throw new Error(
      "Enter a valid phone number in international E.164 format (e.g. +919876543210)."
    );
  }

  const gender: VoiceGender =
    params.voiceGender === "female" ? "female" : "male";
  const reminderTitle = params.title?.trim() || "Upcoming scheduled task";

  const spokenMessage =
    params.message?.trim() ||
    (gender === "female"
      ? `Hello Boss, Ultron calling. Main aapko aapka reminder yaad dila rahi hoon: ${reminderTitle}.`
      : `Hello Boss, Ultron calling. Main aapko aapka reminder yaad dila raha hoon: ${reminderTitle}.`);

  const gatherActionUrl = params.publicOrigin
    ? `${params.publicOrigin}/api/reminders/call/reply?voiceGender=${gender}&title=${encodeURIComponent(
        reminderTitle
      )}`
    : null;

  const twiml = buildTwoWayCallTwiml({
    spokenText: spokenMessage,
    followUpPrompt:
      gender === "female"
        ? "Koi reply dena ho toh ab boliye Boss, main sun rahi hoon."
        : "Koi reply dena ho toh ab boliye Boss, main sun raha hoon.",
    gender,
    gatherActionUrl,
  });

  const form = new URLSearchParams({
    To: rawTo,
    From: cfg.fromNumber,
    Twiml: twiml,
  });

  const authHeader = Buffer.from(
    `${cfg.accountSid}:${cfg.authToken}`
  ).toString("base64");

  const resp = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      cfg.accountSid
    )}/Calls.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    }
  );

  const result = (await resp.json().catch(() => ({}))) as {
    sid?: string;
    status?: string;
    message?: string;
  };

  if (!resp.ok) {
    throw new Error(
      result.message || `Twilio call API error (${resp.status})`
    );
  }

  return {
    callSid: result.sid,
    status: result.status || "queued",
    to: rawTo,
  };
}
