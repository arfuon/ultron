import { NextRequest, NextResponse } from "next/server";
import { getTwilioConfig } from "@/lib/twilio-call";
import { getPublicOrigin } from "@/lib/twiml";
import type {
  ReminderItem,
  VoiceGender,
  WebPushSubscriptionPayload,
} from "@/lib/types";
import {
  getVapidConfig,
  sendWebPushReminder,
  signReminderFireToken,
} from "@/lib/web-push";

function getQstashToken(): string {
  return process.env.QSTASH_TOKEN?.trim() || "";
}

export async function GET() {
  const vapid = getVapidConfig();
  const twilio = getTwilioConfig();
  const qstashToken = getQstashToken();

  return NextResponse.json({
    vapidConfigured: vapid.configured,
    vapidPublicKey: vapid.publicKey || null,
    qstashConfigured: Boolean(qstashToken),
    twilioConfigured: twilio.configured,
    hasDefaultTo: Boolean(twilio.defaultTo),
  });
}

export async function POST(req: NextRequest) {
  try {
    const isTestPush = req.nextUrl.searchParams.get("test") === "1";
    const body = (await req.json()) as {
      reminder?: ReminderItem;
      pushSubscription?: WebPushSubscriptionPayload | null;
      phoneNumber?: string;
      twilioEnabled?: boolean;
      voiceGender?: VoiceGender;
      timeZone?: string;
    };

    const reminder = body.reminder;
    if (!reminder || !reminder.id || !reminder.title || !reminder.dueAtIso) {
      return NextResponse.json(
        { error: "Valid reminder object is required." },
        { status: 400 }
      );
    }

    if (isTestPush) {
      if (!body.pushSubscription?.endpoint) {
        return NextResponse.json(
          { error: "Enable Phone Notifications first to create a push subscription." },
          { status: 400 }
        );
      }
      await sendWebPushReminder({
        subscription: body.pushSubscription,
        title: "ULTRON CALLING // TEST PUSH",
        body: `${reminder.title} — Background Web Push active! Tap to open 2-way call.`,
        reminder,
      });
      return NextResponse.json({ ok: true, pushSent: true });
    }

    const qstashToken = getQstashToken();
    const publicOrigin = getPublicOrigin(req);

    if (!qstashToken || !publicOrigin) {
      return NextResponse.json({
        scheduled: false,
        reason: !qstashToken
          ? "QSTASH_TOKEN not configured"
          : "Requires deployed HTTPS origin for QStash callback",
      });
    }

    const dueMs = new Date(reminder.dueAtIso).getTime();
    if (Number.isNaN(dueMs)) {
      return NextResponse.json(
        { error: "Invalid dueAtIso timestamp" },
        { status: 400 }
      );
    }

    const leadMs = Math.max(0, reminder.leadMinutes ?? 0) * 60_000;
    const triggerMs = dueMs - leadMs;
    const nowMs = Date.now();
    if (triggerMs <= nowMs - 10_000) {
      return NextResponse.json({ scheduled: false, reason: "Reminder in past" });
    }

    // Cancel prior cloud schedule if editing/replacing the same reminder
    if (reminder.qstashMessageId) {
      await fetch(
        `https://qstash.upstash.io/v2/messages/${encodeURIComponent(
          reminder.qstashMessageId
        )}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${qstashToken}` },
        }
      ).catch(() => {});
    }

    const fireUrl = `${publicOrigin}/api/reminders/fire`;
    const sig = signReminderFireToken(reminder.id, reminder.dueAtIso);
    const notBeforeSec = Math.max(
      Math.floor(nowMs / 1000) + 1,
      Math.floor(triggerMs / 1000)
    );

    const publishResp = await fetch(
      `https://qstash.upstash.io/v2/publish/${fireUrl}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${qstashToken}`,
          "Content-Type": "application/json",
          "Upstash-Not-Before": String(notBeforeSec),
          "Upstash-Retries": "2",
          "Upstash-Forward-X-Ultron-Fire-Sig": sig,
        },
        body: JSON.stringify({
          reminder,
          pushSubscription: body.pushSubscription || null,
          phoneNumber: body.phoneNumber || "",
          twilioEnabled: Boolean(body.twilioEnabled),
          voiceGender: body.voiceGender === "female" ? "female" : "male",
          timeZone: body.timeZone || "Asia/Kolkata",
        }),
      }
    );

    const publishData = (await publishResp.json().catch(() => ({}))) as {
      messageId?: string;
      error?: string;
    };

    if (!publishResp.ok || !publishData.messageId) {
      throw new Error(
        publishData.error || `QStash schedule failed (${publishResp.status})`
      );
    }

    return NextResponse.json({
      scheduled: true,
      qstashMessageId: publishData.messageId,
      triggerAtIso: new Date(notBeforeSec * 1000).toISOString(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to schedule cloud reminder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const messageId = req.nextUrl.searchParams.get("messageId")?.trim();
  const qstashToken = getQstashToken();
  if (!messageId || !qstashToken) {
    return NextResponse.json({ ok: false });
  }

  await fetch(
    `https://qstash.upstash.io/v2/messages/${encodeURIComponent(messageId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${qstashToken}` },
    }
  ).catch(() => {});

  return NextResponse.json({ ok: true });
}
