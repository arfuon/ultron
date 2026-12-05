import { NextRequest, NextResponse } from "next/server";
import { getTwilioConfig, placeTwilioReminderCall } from "@/lib/twilio-call";
import { getPublicOrigin } from "@/lib/twiml";
import type {
  ReminderItem,
  VoiceGender,
  WebPushSubscriptionPayload,
} from "@/lib/types";
import {
  getVapidConfig,
  sendWebPushReminder,
  verifyReminderFireToken,
} from "@/lib/web-push";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      reminder?: ReminderItem;
      pushSubscription?: WebPushSubscriptionPayload | null;
      phoneNumber?: string;
      twilioEnabled?: boolean;
      voiceGender?: VoiceGender;
      timeZone?: string;
    };

    const reminder = body.reminder;
    if (!reminder || !reminder.id || !reminder.dueAtIso) {
      return NextResponse.json(
        { error: "Invalid reminder payload" },
        { status: 400 }
      );
    }

    const sig = req.headers.get("x-ultron-fire-sig");
    if (!verifyReminderFireToken(reminder.id, reminder.dueAtIso, sig)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const gender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";
    const timeZone = body.timeZone || "Asia/Kolkata";
    const dueDate = new Date(reminder.dueAtIso);
    const timeStr = Number.isNaN(dueDate.getTime())
      ? ""
      : new Intl.DateTimeFormat("en-IN", {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
        }).format(dueDate);

    const minsLeft = Math.round((dueDate.getTime() - Date.now()) / 60_000);
    const bodyText =
      minsLeft > 1
        ? `${reminder.title} (${minsLeft} min mein${timeStr ? ` — ${timeStr}` : ""})`
        : `${reminder.title} (${timeStr || "Abhi"})`;

    const spokenCallText =
      gender === "female"
        ? `Hello Boss, Ultron calling. Main aapko aapka reminder yaad dila rahi hoon: ${reminder.title}.`
        : `Hello Boss, Ultron calling. Main aapko aapka reminder yaad dila raha hoon: ${reminder.title}.`;

    let pushSent = false;
    let pushError: string | undefined;
    if (body.pushSubscription?.endpoint && getVapidConfig().configured) {
      try {
        await sendWebPushReminder({
          subscription: body.pushSubscription,
          title: "ULTRON CALLING // REMINDER",
          body: bodyText,
          reminder,
        });
        pushSent = true;
      } catch (err) {
        pushError = err instanceof Error ? err.message : "Push failed";
      }
    }

    let callPlaced = false;
    let callError: string | undefined;
    const twilio = getTwilioConfig();
    if (
      body.twilioEnabled &&
      twilio.configured &&
      (body.phoneNumber?.trim() || twilio.defaultTo)
    ) {
      try {
        await placeTwilioReminderCall({
          to: body.phoneNumber?.trim(),
          title: reminder.title,
          message: spokenCallText,
          voiceGender: gender,
          publicOrigin: getPublicOrigin(req),
        });
        callPlaced = true;
      } catch (err) {
        callError = err instanceof Error ? err.message : "Twilio call failed";
      }
    }

    return NextResponse.json({
      ok: true,
      pushSent,
      pushError,
      callPlaced,
      callError,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fire background reminder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
