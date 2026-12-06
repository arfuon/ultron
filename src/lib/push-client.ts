"use client";

import {
  loadReminderSettings,
  loadReminders,
  loadVoiceGender,
  saveReminders,
} from "./memory";
import { isAndroidApkRuntime } from "./native-bridge";
import type { ReminderItem, WebPushSubscriptionPayload } from "./types";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function ensureWebPushSubscription(): Promise<WebPushSubscriptionPayload | null> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window) ||
    Notification.permission !== "granted"
  ) {
    return null;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();

    if (!sub) {
      let vapidPublic = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || "";
      if (!vapidPublic) {
        const cfgResp = await fetch("/api/reminders/schedule").catch(() => null);
        if (cfgResp?.ok) {
          const cfg = (await cfgResp.json()) as { vapidPublicKey?: string };
          vapidPublic = cfg.vapidPublicKey || "";
        }
      }
      if (!vapidPublic) return null;

      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublic),
      });
    }

    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return null;
    }

    return {
      endpoint: json.endpoint,
      expirationTime: json.expirationTime ?? null,
      keys: {
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
    };
  } catch {
    return null;
  }
}

export async function syncReminderToCloud(
  reminder: ReminderItem
): Promise<{ scheduled: boolean; qstashMessageId?: string }> {
  if (
    typeof window === "undefined" ||
    reminder.completed ||
    reminder.notified
  ) {
    return { scheduled: false };
  }

  try {
    const settings = loadReminderSettings();
    if (!settings.enabled) return { scheduled: false };
    if (isAndroidApkRuntime() && !settings.twilioCallEnabled) {
      return { scheduled: false };
    }

    const pushSubscription = isAndroidApkRuntime()
      ? null
      : await ensureWebPushSubscription();
    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

    const resp = await fetch("/api/reminders/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reminder,
        pushSubscription,
        phoneNumber: settings.phoneNumber || "",
        twilioEnabled: Boolean(settings.twilioCallEnabled),
        voiceGender: loadVoiceGender(),
        timeZone,
      }),
    });

    if (!resp.ok) return { scheduled: false };
    const data = (await resp.json()) as {
      scheduled?: boolean;
      qstashMessageId?: string;
    };

    if (data.scheduled && data.qstashMessageId) {
      const current = loadReminders();
      const updated = current.map((r) =>
        r.id === reminder.id
          ? {
              ...r,
              cloudScheduled: true,
              qstashMessageId: data.qstashMessageId,
            }
          : r
      );
      saveReminders(updated);
      return {
        scheduled: true,
        qstashMessageId: data.qstashMessageId,
      };
    }

    return { scheduled: false };
  } catch {
    return { scheduled: false };
  }
}

export async function cancelCloudReminder(
  qstashMessageId?: string
): Promise<void> {
  if (!qstashMessageId || typeof window === "undefined") return;
  await fetch(
    `/api/reminders/schedule?messageId=${encodeURIComponent(qstashMessageId)}`,
    { method: "DELETE" }
  ).catch(() => {});
}
