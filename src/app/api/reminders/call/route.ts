import { NextRequest, NextResponse } from "next/server";
import { getTwilioConfig, placeTwilioReminderCall } from "@/lib/twilio-call";
import { getPublicOrigin } from "@/lib/twiml";
import type { VoiceGender } from "@/lib/types";

export async function GET() {
  const cfg = getTwilioConfig();
  return NextResponse.json({
    configured: cfg.configured,
    hasDefaultTo: Boolean(cfg.defaultTo),
  });
}

export async function POST(req: NextRequest) {
  const cfg = getTwilioConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      {
        configured: false,
        error:
          "Twilio credentials are not set yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER in .env.local or Vercel.",
      },
      { status: 503 }
    );
  }

  try {
    const body = (await req.json()) as {
      to?: string;
      title?: string;
      message?: string;
      voiceGender?: VoiceGender;
    };

    const result = await placeTwilioReminderCall({
      to: body.to,
      title: body.title,
      message: body.message,
      voiceGender: body.voiceGender,
      publicOrigin: getPublicOrigin(req),
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to initiate Twilio call";
    const status = message.includes("E.164") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
