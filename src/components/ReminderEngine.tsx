"use client";

import { useEffect, useState } from "react";
import {
  loadReminderSettings,
  loadReminders,
  loadVoiceGender,
  saveReminders,
  upsertReminder,
} from "@/lib/memory";
import {
  ensureWebPushSubscription,
  syncReminderToCloud,
} from "@/lib/push-client";
import {
  getUltronAlarmPlugin,
  isAndroidApkRuntime,
  syncRemindersToNativeAndroid,
} from "@/lib/native-bridge";
import type { CalendarEventItem, ReminderItem } from "@/lib/types";
import { playHudChime, speakWithElevenLabs } from "@/lib/voice";
import {
  UltronCallModal,
  type ActiveUltronCall,
} from "@/components/UltronCallModal";

export async function showUltronNotification(
  title: string,
  body: string
): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return false;
  }
  if (Notification.permission !== "granted") {
    return false;
  }

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          tag: `ultron-rem-${Date.now()}`,
          requireInteraction: true,
          data: { url: "/" },
        });
        return true;
      }
    }
  } catch {
    // Fallback to window Notification below
  }

  try {
    new Notification(title, {
      body,
      icon: "/icons/icon-192.png",
    });
    return true;
  } catch {
    return false;
  }
}

export async function triggerReminderAlert(
  item: ReminderItem,
  speakAlerts: boolean
): Promise<void> {
  const settings = loadReminderSettings();
  const gender = loadVoiceGender();
  const verb = gender === "female" ? "yaad dila rahi hoon" : "yaad dila raha hoon";
  const verbDevanagari =
    gender === "female" ? "याद दिला रही हूँ" : "याद दिला रहा हूँ";

  const dueDate = new Date(item.dueAtIso);
  const minsLeft = Math.round((dueDate.getTime() - Date.now()) / 60_000);
  const timeStr = dueDate.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  const body =
    minsLeft > 1
      ? `${item.title} (${minsLeft} min mein — ${timeStr})`
      : `${item.title} (Abhi — ${timeStr})`;

  const spokenText =
    minsLeft > 1
      ? `Boss, main aapko ${verb}: ${minsLeft} minute mein aapka ${
          item.source === "calendar" ? "meeting" : "task"
        } hai — ${item.title}.`
      : `Boss, main aapko ${verb}: time ho gaya hai — ${item.title}.`;

  const spokenTtsText =
    minsLeft > 1
      ? `Boss, मैं आपको ${verbDevanagari}: ${minsLeft} minute में आपका ${
          item.source === "calendar" ? "meeting" : "task"
        } है — ${item.title}.`
      : `Boss, मैं आपको ${verbDevanagari}: time हो गया है — ${item.title}.`;

  await showUltronNotification("ULTRON CALLING // REMINDER", body);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("ultron-reminder-fired", {
        detail: { item, spokenText },
      })
    );
  }

  // Trigger optional real PSTN phone call via Twilio Voice API when enabled
  if (settings.twilioCallEnabled) {
    void fetch("/api/reminders/call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: settings.phoneNumber?.trim() || undefined,
        title: item.title,
        message: spokenText,
        voiceGender: gender,
      }),
    }).catch(() => {});
  }

  const useCallUi = settings.callAlerts !== false;
  if (useCallUi && typeof window !== "undefined") {
    const callPayload: ActiveUltronCall = {
      item,
      spokenText,
      spokenTtsText,
      timeStr,
      autoSpeak: speakAlerts,
    };
    window.dispatchEvent(
      new CustomEvent("ultron-incoming-call", { detail: callPayload })
    );
    return;
  }

  playHudChime("wake");
  if (speakAlerts) {
    await speakWithElevenLabs(spokenText, {
      ttsText: spokenTtsText,
    }).catch(() => {});
  }
}

export function ReminderEngine() {
  const [activeCall, setActiveCall] = useState<ActiveUltronCall | null>(null);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("ultron-call-active", {
        detail: { active: Boolean(activeCall) },
      })
    );
  }, [activeCall]);

  useEffect(() => {
    let disposed = false;

    const onIncomingCall = (ev: Event) => {
      const custom = ev as CustomEvent<ActiveUltronCall>;
      if (custom.detail?.item) {
        setActiveCall(custom.detail);
      }
    };
    window.addEventListener("ultron-incoming-call", onIncomingCall);

    const openCallFromReminder = (item: ReminderItem) => {
      const gender = loadVoiceGender();
      const verb =
        gender === "female" ? "yaad dila rahi hoon" : "yaad dila raha hoon";
      const verbDev =
        gender === "female" ? "याद दिला रही हूँ" : "याद दिला रहा हूँ";
      const dueDate = new Date(item.dueAtIso);
      const timeStr = Number.isNaN(dueDate.getTime())
        ? ""
        : dueDate.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          });
      const settings = loadReminderSettings();
      const current = loadReminders();
      if (current.some((r) => r.id === item.id && !r.notified)) {
        saveReminders(
          current.map((r) => (r.id === item.id ? { ...r, notified: true } : r))
        );
      }
      setActiveCall({
        item,
        spokenText: `Boss, main aapko ${verb}: ${item.title}.`,
        spokenTtsText: `Boss, मैं आपको ${verbDev}: ${item.title}.`,
        timeStr: timeStr || "Abhi",
        autoSpeak: settings.speakAlerts,
      });
    };

    const onSwMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; reminder?: ReminderItem } | null;
      if (data?.type === "ultron-open-call" && data.reminder) {
        openCallFromReminder(data.reminder);
      }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }

    try {
      const url = new URL(window.location.href);
      const rawParam = url.searchParams.get("callReminder");
      if (rawParam) {
        const parsed = JSON.parse(rawParam) as ReminderItem;
        url.searchParams.delete("callReminder");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        queueMicrotask(() => openCallFromReminder(parsed));
      }
    } catch {
      // Ignore malformed deep link
    }

    if (!isAndroidApkRuntime()) {
      void ensureWebPushSubscription();
    }

    const settingsAtBoot = loadReminderSettings();
    void syncRemindersToNativeAndroid(
      loadReminders(),
      settingsAtBoot.enabled,
      loadVoiceGender()
    );

    const checkNativePendingAnswer = async () => {
      const plugin = getUltronAlarmPlugin();
      if (!plugin) return;
      try {
        if (plugin.consumePendingAuthHandoff) {
          const authRes = await plugin.consumePendingAuthHandoff();
          if (authRes?.url) {
            window.location.replace(authRes.url);
            return;
          }
        }
        const res = await plugin.consumePendingAnswer();
        if (res.reminderJson) {
          const parsed = JSON.parse(res.reminderJson) as ReminderItem;
          if (parsed?.id && parsed?.title) {
            openCallFromReminder(parsed);
          }
        }
      } catch {
        // Ignore malformed native answer payload
      }
    };
    void checkNativePendingAnswer();

    const onNativeCallJson = (ev: Event) => {
      const custom = ev as CustomEvent<string>;
      if (!custom.detail) return;
      try {
        const parsed = JSON.parse(custom.detail) as ReminderItem;
        if (parsed?.id && parsed?.title) {
          openCallFromReminder(parsed);
        }
      } catch {
        // Ignore malformed native call event
      }
    };
    window.addEventListener("ultron-open-call-json", onNativeCallJson);

    const onAppVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkNativePendingAnswer();
      }
    };
    document.addEventListener("visibilitychange", onAppVisibility);

    const syncCalendarReminders = async () => {
      try {
        const settings = loadReminderSettings();
        if (!settings.enabled) return;

        const timeZone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
        const resp = await fetch(
          `/api/google/calendar/events?timeZone=${encodeURIComponent(timeZone)}`
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { events?: CalendarEventItem[] };
        if (disposed || !Array.isArray(data.events)) return;

        for (const ev of data.events) {
          if (!ev.start || !ev.start.includes("T")) continue;
          const startMs = new Date(ev.start).getTime();
          if (Number.isNaN(startMs) || startMs < Date.now() - 10 * 60_000) {
            continue;
          }
          const existing = loadReminders().find((r) => r.id === `cal_${ev.id}`);
          const calReminder: ReminderItem = {
            id: `cal_${ev.id}`,
            title: ev.summary,
            dueAtIso: ev.start,
            leadMinutes: settings.defaultLeadMinutes || 10,
            source: "calendar",
          };
          upsertReminder(calReminder);
          if (!existing?.cloudScheduled) {
            void syncReminderToCloud(calReminder);
          }
        }
      } catch {
        // Non-fatal if Google Calendar isn't linked
      }
    };

    const checkDueReminders = async () => {
      const settings = loadReminderSettings();
      if (!settings.enabled) return;

      const reminders = loadReminders();
      if (reminders.length === 0) return;

      const now = Date.now();
      let changed = false;
      const toFire: ReminderItem[] = [];

      const updated = reminders.map((rem) => {
        if (rem.completed || rem.notified) return rem;
        const dueMs = new Date(rem.dueAtIso).getTime();
        if (Number.isNaN(dueMs)) return rem;

        const leadMs = Math.max(0, rem.leadMinutes ?? 10) * 60_000;
        const triggerAt = dueMs - leadMs;

        // Fire if inside reminder window (and not older than 30 mins past due)
        if (now >= triggerAt && now <= dueMs + 30 * 60_000) {
          changed = true;
          const marked = { ...rem, notified: true };
          toFire.push(marked);
          return marked;
        }
        return rem;
      });

      if (changed) {
        saveReminders(updated);
      }

      for (const item of toFire) {
        if (disposed) break;
        await triggerReminderAlert(item, settings.speakAlerts);
      }
    };

    void syncCalendarReminders().then(() => checkDueReminders());

    const checkTimer = setInterval(() => {
      void checkDueReminders();
    }, 20_000);

    const calSyncTimer = setInterval(() => {
      void syncCalendarReminders();
    }, 5 * 60_000);

    const onUpdated = () => {
      void checkDueReminders();
    };
    window.addEventListener("ultron-reminders-updated", onUpdated);

    return () => {
      disposed = true;
      clearInterval(checkTimer);
      clearInterval(calSyncTimer);
      window.removeEventListener("ultron-reminders-updated", onUpdated);
      window.removeEventListener("ultron-incoming-call", onIncomingCall);
      window.removeEventListener("ultron-open-call-json", onNativeCallJson);
      document.removeEventListener("visibilitychange", onAppVisibility);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, []);

  const handleSnooze = (item: ReminderItem) => {
    const snoozeItem: ReminderItem = {
      id: `snooze_${Date.now()}`,
      title: item.title,
      dueAtIso: new Date(Date.now() + 5 * 60_000).toISOString(),
      leadMinutes: 0,
      source: item.source,
      notified: false,
      completed: false,
    };
    upsertReminder(snoozeItem);
    void syncReminderToCloud(snoozeItem);
  };

  return (
    <UltronCallModal
      call={activeCall}
      onClose={() => setActiveCall(null)}
      onSnooze={handleSnooze}
    />
  );
}
