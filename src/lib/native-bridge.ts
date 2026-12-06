"use client";

import type { ReminderItem, VoiceGender } from "./types";

export interface NativePermissionStatus {
  notifications: boolean;
  exactAlarm: boolean;
  microphone: boolean;
  fullScreenIntent: boolean;
}

export interface NativeRingtoneSettings {
  mode: "phone" | "ultron" | "custom";
  customUri?: string;
  customName?: string;
}

interface UltronAlarmPlugin {
  scheduleCallAlarm(options: {
    id: string;
    title: string;
    dueAtIso: string;
    leadMinutes: number;
    triggerAtMs: number;
    source: string;
    voiceGender: VoiceGender;
  }): Promise<{ scheduled: boolean }>;
  cancelCallAlarm(options: { id: string }): Promise<{ cancelled: boolean }>;
  syncAllCallAlarms(options: {
    alarms: Array<{
      id: string;
      title: string;
      dueAtIso: string;
      leadMinutes: number;
      triggerAtMs: number;
      source: string;
      voiceGender: VoiceGender;
    }>;
  }): Promise<{ synced: number }>;
  testIncomingCall(options?: {
    title?: string;
    voiceGender?: VoiceGender;
  }): Promise<{ ok: boolean }>;
  getRingtoneSettings(): Promise<NativeRingtoneSettings>;
  setRingtoneMode(options: {
    mode: "phone" | "ultron" | "custom";
  }): Promise<NativeRingtoneSettings>;
  pickSystemRingtone(): Promise<NativeRingtoneSettings>;
  pickCustomAudio(): Promise<NativeRingtoneSettings>;
  checkPermissions(): Promise<NativePermissionStatus>;
  requestPermissions(): Promise<NativePermissionStatus>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  consumePendingAnswer(): Promise<{ reminderJson?: string | null }>;
  consumePendingAuthHandoff(): Promise<{ url?: string | null }>;
  startBackgroundListen(options?: {
    voiceGender?: VoiceGender;
    speechLang?: string;
  }): Promise<{ active: boolean; error?: string }>;
  stopBackgroundListen(): Promise<{ active: boolean }>;
  getBackgroundListenStatus(): Promise<{ active: boolean }>;
  consumePendingBgCommand(): Promise<{ command?: string | null }>;
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      UltronAlarm?: UltronAlarmPlugin;
    };
  };
}

export function getUltronAlarmPlugin(): UltronAlarmPlugin | null {
  if (typeof window === "undefined") return null;
  const w = window as CapacitorWindow;
  if (!w.Capacitor?.isNativePlatform?.()) return null;
  return w.Capacitor.Plugins?.UltronAlarm ?? null;
}

export function isAndroidApkRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as CapacitorWindow;
  return Boolean(
    w.Capacitor?.isNativePlatform?.() && w.Capacitor.getPlatform?.() === "android"
  );
}

function buildNativeAlarmPayload(
  rem: ReminderItem,
  voiceGender: VoiceGender
) {
  const dueMs = new Date(rem.dueAtIso).getTime();
  const leadMs = Math.max(0, rem.leadMinutes ?? 0) * 60_000;
  return {
    id: rem.id,
    title: rem.title,
    dueAtIso: rem.dueAtIso,
    leadMinutes: rem.leadMinutes ?? 0,
    triggerAtMs: dueMs - leadMs,
    source: rem.source || "manual",
    voiceGender,
  };
}

export async function syncRemindersToNativeAndroid(
  reminders: ReminderItem[],
  enabled: boolean,
  voiceGender: VoiceGender
): Promise<number> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin) return 0;

  try {
    if (!enabled) {
      const res = await plugin.syncAllCallAlarms({ alarms: [] });
      return res.synced || 0;
    }

    const now = Date.now();
    const upcoming = reminders
      .filter((r) => !r.completed && !r.notified)
      .map((r) => buildNativeAlarmPayload(r, voiceGender))
      .filter((a) => !Number.isNaN(a.triggerAtMs) && a.triggerAtMs > now - 10_000);

    const res = await plugin.syncAllCallAlarms({ alarms: upcoming });
    return res.synced || 0;
  } catch {
    return 0;
  }
}

export async function scheduleNativeCallAlarm(
  reminder: ReminderItem,
  voiceGender: VoiceGender
): Promise<boolean> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || reminder.completed || reminder.notified) return false;

  const payload = buildNativeAlarmPayload(reminder, voiceGender);
  if (Number.isNaN(payload.triggerAtMs) || payload.triggerAtMs <= Date.now() - 10_000) {
    return false;
  }

  try {
    const res = await plugin.scheduleCallAlarm(payload);
    return Boolean(res.scheduled);
  } catch {
    return false;
  }
}

export async function cancelNativeCallAlarm(id: string): Promise<void> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin) return;
  try {
    await plugin.cancelCallAlarm({ id });
  } catch {
    // Ignore native cleanup failure
  }
}

export async function openExternalFileUrl(relativePath: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const plugin = getUltronAlarmPlugin();
  if (plugin && isAndroidApkRuntime() && plugin.openExternalUrl) {
    const fullUrl = relativePath.startsWith("http")
      ? relativePath
      : `${window.location.origin}${relativePath}`;
    try {
      const res = await plugin.openExternalUrl({ url: fullUrl });
      return Boolean(res?.opened);
    } catch {
      return false;
    }
  }
  return false;
}

export async function startNativeBackgroundListen(
  voiceGender: VoiceGender,
  speechLang = "en-IN"
): Promise<{ active: boolean; error?: string }> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.startBackgroundListen) {
    return { active: false, error: "Only available in Android APK." };
  }
  try {
    return await plugin.startBackgroundListen({ voiceGender, speechLang });
  } catch (err) {
    return {
      active: false,
      error: err instanceof Error ? err.message : "Failed to start BG mic",
    };
  }
}

export async function stopNativeBackgroundListen(): Promise<boolean> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.stopBackgroundListen) return false;
  try {
    const res = await plugin.stopBackgroundListen();
    return Boolean(res?.active);
  } catch {
    return false;
  }
}

export async function getNativeBackgroundListenActive(): Promise<boolean> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.getBackgroundListenStatus) return false;
  try {
    const res = await plugin.getBackgroundListenStatus();
    return Boolean(res?.active);
  } catch {
    return false;
  }
}

export async function consumePendingNativeBgCommand(): Promise<string | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.consumePendingBgCommand) return null;
  try {
    const res = await plugin.consumePendingBgCommand();
    return typeof res?.command === "string" ? res.command : null;
  } catch {
    return null;
  }
}

export async function startGoogleOAuthLogin(relativeLoginPath: string): Promise<void> {
  if (typeof window === "undefined") return;
  const plugin = getUltronAlarmPlugin();
  if (plugin && isAndroidApkRuntime()) {
    const sep = relativeLoginPath.includes("?") ? "&" : "?";
    const fullUrl = `${window.location.origin}${relativeLoginPath}${sep}mobileApp=1`;
    if (plugin.openExternalUrl) {
      const res = await plugin.openExternalUrl({ url: fullUrl }).catch(() => null);
      if (res?.opened) return;
    }
    window.open(fullUrl, "_system");
    return;
  }
  window.location.assign(relativeLoginPath);
}
