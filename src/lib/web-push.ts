import crypto from "crypto";
import { sendNotification } from "web-push";
import type { ReminderItem, WebPushSubscriptionPayload } from "./types";

export function getVapidConfig() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
  const subject =
    process.env.VAPID_SUBJECT?.trim() || "mailto:ultron@localhost.local";

  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey),
  };
}

function getFireSigningSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.VAPID_PRIVATE_KEY?.trim() ||
    "ultron-dev-fire-secret"
  );
}

export function signReminderFireToken(
  reminderId: string,
  dueAtIso: string
): string {
  return crypto
    .createHmac("sha256", getFireSigningSecret())
    .update(`${reminderId}:${dueAtIso}`)
    .digest("hex");
}

export function verifyReminderFireToken(
  reminderId: string,
  dueAtIso: string,
  token: string | null | undefined
): boolean {
  if (!token) return false;
  const expected = signReminderFireToken(reminderId, dueAtIso);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function sendWebPushReminder(params: {
  subscription: WebPushSubscriptionPayload;
  title: string;
  body: string;
  reminder: ReminderItem;
}): Promise<void> {
  const vapid = getVapidConfig();
  if (!vapid.configured) {
    throw new Error("VAPID keys are not configured.");
  }

  const payload = JSON.stringify({
    title: params.title,
    body: params.body,
    url: "/",
    tag: `ultron-rem-${params.reminder.id}`,
    reminder: params.reminder,
  });

  await sendNotification(
    {
      endpoint: params.subscription.endpoint,
      keys: params.subscription.keys,
    },
    payload,
    {
      TTL: 60 * 60,
      urgency: "high",
      vapidDetails: {
        subject: vapid.subject,
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
      },
    }
  );
}
