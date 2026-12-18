"use client";

import type {
  AndroidScreenSnapshot,
  DeviceActionSpec,
  NativeAppOption,
  NativeContactOption,
  NativeSimOption,
  PcControlSpec,
  PcScreenSnapshot,
  PendingNativeChoice,
  ReminderItem,
  VoiceGender,
} from "./types";

export interface NativePermissionStatus {
  notifications: boolean;
  exactAlarm: boolean;
  microphone: boolean;
  fullScreenIntent: boolean;
  overlay?: boolean;
  accessibility?: boolean;
  ridingReady?: boolean;
}

export interface NativeRidingStatus extends NativePermissionStatus {
  active: boolean;
}

export interface CallContactResult {
  initiated: boolean;
  displayName?: string;
  phoneNumber?: string;
  notFound?: boolean;
  isRecent?: boolean;
  needPermission?: boolean;
  callAlreadyActive?: boolean;
  usedDialerFallback?: boolean;
  needsChoice?: boolean;
  needsContactConfirm?: boolean;
  queriedName?: string;
  contactSuggestions?: NativeContactOption[];
  simOptions?: NativeSimOption[];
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
    voiceGender?: VoiceGender;
    pg13Enabled?: boolean;
    wakeWord?: string;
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
  openExternalUrl(options: {
    url: string;
    appName?: string;
  }): Promise<{ opened: boolean; packageName?: string }>;
  launchApp?: (options: {
    appName: string;
    fallbackUrl?: string;
    selectedPackage?: string;
    userSerial?: number;
  }) => Promise<{
    opened: boolean;
    packageName?: string;
    usedFallbackUrl?: boolean;
    needsChoice?: boolean;
    appOptions?: NativeAppOption[];
  }>;
  playMedia?: (options: {
    query: string;
    appName?: string;
    fallbackUrl?: string;
    mediaCommand?: string;
  }) => Promise<{
    opened: boolean;
    packageName?: string;
    usedFallbackUrl?: boolean;
    usedActiveQueue?: boolean;
  }>;
  mediaControl?: (options: { command: string }) => Promise<{ opened: boolean }>;
  consumePendingAnswer(): Promise<{ reminderJson?: string | null }>;
  consumePendingAuthHandoff(): Promise<{ url?: string | null }>;
  startBackgroundListen(options?: {
    voiceGender?: VoiceGender;
    speechLang?: string;
    wakeWord?: string;
  }): Promise<{ active: boolean; error?: string }>;
  stopBackgroundListen(): Promise<{ active: boolean }>;
  pauseBackgroundListen?: () => Promise<{ paused: boolean }>;
  resumeBackgroundListen?: () => Promise<{ resumed: boolean }>;
  getBackgroundListenStatus(): Promise<{ active: boolean }>;
  consumePendingBgCommand(): Promise<{ command?: string | null }>;
  consumePendingLaunchAction(): Promise<{ action?: string | null }>;
  consumePendingBgHistory?: () => Promise<{ historyJson?: string | null }>;
  openOverlaySettings?: () => Promise<NativePermissionStatus>;
  openAccessibilitySettings?: () => Promise<NativePermissionStatus>;
  captureAndroidScreen?: (options?: {
    includeImage?: boolean;
  }) => Promise<
    Partial<AndroidScreenSnapshot> & {
      available?: boolean;
    }
  >;
  executeAndroidAction?: (options: {
    actionJson: string;
  }) => Promise<{
    executed?: boolean;
    needsAccessibilityPermission?: boolean;
    message?: string;
  }>;
  setRidingMode?: (options: {
    enabled: boolean;
    voiceGender?: VoiceGender;
    speechLang?: string;
    wakeWord?: string;
  }) => Promise<NativeRidingStatus>;
  getRidingModeStatus?: () => Promise<NativeRidingStatus>;
  requestRidingPermissions?: () => Promise<NativeRidingStatus>;
  callContact?: (options: {
    name: string;
    simHint?: string;
    simSlot?: number;
    phoneNumber?: string;
  }) => Promise<CallContactResult>;
  acceptIncomingCall?: () => Promise<{ accepted: boolean }>;
  declineIncomingCall?: () => Promise<{ declined: boolean }>;
  speakOffline?: (options: {
    text: string;
    voiceGender?: VoiceGender;
  }) => Promise<{ spoken: boolean }>;
  stopOfflineSpeech?: () => Promise<{ stopped: boolean }>;
  saveDocumentFile?: (options: {
    filename: string;
    mimeType: string;
    base64Data: string;
  }) => Promise<{
    saved: boolean;
    location?: string;
    openedViewer?: boolean;
    error?: string;
  }>;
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
  voiceGender: VoiceGender,
  pg13Enabled?: boolean,
  wakeWord?: string
): Promise<number> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin) return 0;

  try {
    if (!enabled) {
      const res = await plugin.syncAllCallAlarms({
        alarms: [],
        voiceGender,
        ...(typeof pg13Enabled === "boolean" ? { pg13Enabled } : {}),
        ...(wakeWord ? { wakeWord } : {}),
      });
      return res.synced || 0;
    }

    const now = Date.now();
    const upcoming = reminders
      .filter((r) => !r.completed && !r.notified)
      .map((r) => buildNativeAlarmPayload(r, voiceGender))
      .filter((a) => !Number.isNaN(a.triggerAtMs) && a.triggerAtMs > now - 10_000);

    const res = await plugin.syncAllCallAlarms({
      alarms: upcoming,
      voiceGender,
      ...(typeof pg13Enabled === "boolean" ? { pg13Enabled } : {}),
      ...(wakeWord ? { wakeWord } : {}),
    });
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

export async function saveNativeDocumentFile(options: {
  filename: string;
  mimeType: string;
  base64Data: string;
}): Promise<{ saved: boolean; location?: string; error?: string } | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !isAndroidApkRuntime() || !plugin.saveDocumentFile) {
    return null;
  }
  try {
    return await plugin.saveDocumentFile(options);
  } catch (err) {
    return {
      saved: false,
      error: err instanceof Error ? err.message : "Failed to save file",
    };
  }
}

export async function startNativeBackgroundListen(
  voiceGender: VoiceGender,
  speechLang = "en-IN",
  wakeWord?: string
): Promise<{ active: boolean; error?: string }> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.startBackgroundListen) {
    return { active: false, error: "Only available in Android APK." };
  }
  try {
    return await plugin.startBackgroundListen({
      voiceGender,
      speechLang,
      ...(wakeWord ? { wakeWord } : {}),
    });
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

export async function pauseNativeBackgroundListen(): Promise<void> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin?.pauseBackgroundListen) return;
  try {
    await plugin.pauseBackgroundListen();
  } catch {
    // Ignore pause race
  }
}

export async function resumeNativeBackgroundListen(): Promise<void> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin?.resumeBackgroundListen) return;
  try {
    await plugin.resumeBackgroundListen();
  } catch {
    // Ignore resume race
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

export async function consumePendingNativeLaunchAction(): Promise<string | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.consumePendingLaunchAction) return null;
  try {
    const res = await plugin.consumePendingLaunchAction();
    return res?.action?.trim() || null;
  } catch {
    return null;
  }
}

export interface PendingNativeBgHistoryItem {
  userText: string;
  replyText: string;
  deviceAction?: DeviceActionSpec | null;
  reminderAction?: ReminderItem | null;
  timestamp?: number;
}

export async function consumePendingNativeBgHistory(): Promise<
  PendingNativeBgHistoryItem[]
> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.consumePendingBgHistory) return [];
  try {
    const res = await plugin.consumePendingBgHistory();
    if (!res?.historyJson) return [];
    const parsed = JSON.parse(res.historyJson);
    return Array.isArray(parsed) ? (parsed as PendingNativeBgHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export async function openNativeOverlaySettings(): Promise<NativePermissionStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.openOverlaySettings) return null;
  try {
    return await plugin.openOverlaySettings();
  } catch {
    return null;
  }
}

export async function hasNativeOverlayPermission(): Promise<boolean> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.checkPermissions) return true;
  try {
    const res = await plugin.checkPermissions();
    return res?.overlay !== false;
  } catch {
    return true;
  }
}

export async function setNativeRidingMode(
  enabled: boolean,
  voiceGender: VoiceGender = "male",
  speechLang = "en-IN",
  wakeWord?: string
): Promise<NativeRidingStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.setRidingMode) return null;
  try {
    return await plugin.setRidingMode({
      enabled,
      voiceGender,
      speechLang,
      ...(wakeWord ? { wakeWord } : {}),
    });
  } catch {
    return null;
  }
}

export async function getNativeRidingModeStatus(): Promise<NativeRidingStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.getRidingModeStatus) return null;
  try {
    return await plugin.getRidingModeStatus();
  } catch {
    return null;
  }
}

export async function requestNativeRidingPermissions(): Promise<NativeRidingStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.requestRidingPermissions) return null;
  try {
    return await plugin.requestRidingPermissions();
  } catch {
    return null;
  }
}

export async function callNativeContact(
  name: string,
  options?: { simHint?: string; simSlot?: number; phoneNumber?: string }
): Promise<CallContactResult | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.callContact) return null;
  try {
    return await plugin.callContact({
      name,
      ...(options?.simHint ? { simHint: options.simHint } : {}),
      ...(options?.simSlot ? { simSlot: options.simSlot } : {}),
      ...(options?.phoneNumber ? { phoneNumber: options.phoneNumber } : {}),
    });
  } catch {
    return null;
  }
}

export async function speakOfflineNative(
  text: string,
  voiceGender: VoiceGender = "male"
): Promise<boolean> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.speakOffline) return false;
  try {
    const res = await plugin.speakOffline({ text, voiceGender });
    return Boolean(res?.spoken);
  } catch {
    return false;
  }
}

export function stopOfflineSpeechNative(): void {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !plugin.stopOfflineSpeech) return;
  void plugin.stopOfflineSpeech().catch(() => {});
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

const KNOWN_WEB_URLS: Record<string, string> = {
  youtube: "https://www.youtube.com/",
  yt: "https://www.youtube.com/",
  "youtube music": "https://music.youtube.com/",
  "yt music": "https://music.youtube.com/",
  ytmusic: "https://music.youtube.com/",
  spotify: "https://open.spotify.com/",
  jiosaavn: "https://www.jiosaavn.com/",
  saavn: "https://www.jiosaavn.com/",
  gaana: "https://gaana.com/",
  wynk: "https://wynk.in/music",
  "apple music": "https://music.apple.com/",
  "amazon music": "https://music.amazon.in/",
  instagram: "https://www.instagram.com/",
  insta: "https://www.instagram.com/",
  ig: "https://www.instagram.com/",
  whatsapp: "https://web.whatsapp.com/",
  wa: "https://web.whatsapp.com/",
  gmail: "https://mail.google.com/",
  mail: "https://mail.google.com/",
  maps: "https://www.google.com/maps/",
  "google maps": "https://www.google.com/maps/",
  google: "https://www.google.com/",
  chrome: "https://www.google.com/",
  github: "https://github.com/",
  linkedin: "https://www.linkedin.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  netflix: "https://www.netflix.com/",
  hotstar: "https://www.hotstar.com/",
  jiohotstar: "https://www.hotstar.com/",
  flipkart: "https://www.flipkart.com/",
  amazon: "https://www.amazon.in/",
  technowiz: "https://technowiz.dev/",
};

function normalizeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate =
    /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveDeviceActionUrl(action: DeviceActionSpec): string {
  const query = (action.query || action.targetName || "").trim();
  const appLower = (action.appHint || action.targetName || "")
    .toLowerCase()
    .trim();
  const explicitUrl = normalizeHttpUrl(action.url);

  if (action.actionType === "play_music") {
    // Prefer exact playable deep/watch URLs (e.g. YouTube watch?v=..., playlist list=..., Spotify track/playlist)
    if (
      explicitUrl &&
      /(?:watch\?v=|list=|youtu\.be\/|open\.spotify\.com\/(?:track|playlist|album)|music\.youtube\.com\/(?:watch|playlist))/i.test(
        explicitUrl
      )
    ) {
      return explicitUrl;
    }

    const encoded = encodeURIComponent(query);
    if (appLower.includes("spotify")) {
      return query
        ? `https://open.spotify.com/search/${encoded}`
        : "https://open.spotify.com/";
    }
    if (
      appLower.includes("youtube music") ||
      appLower.includes("yt music") ||
      appLower.includes("ytmusic")
    ) {
      return query
        ? `https://music.youtube.com/search?q=${encoded}`
        : "https://music.youtube.com/";
    }
    if (appLower.includes("saavn") || appLower.includes("jiosaavn")) {
      return query
        ? `https://www.jiosaavn.com/search/${encoded}`
        : "https://www.jiosaavn.com/";
    }
    if (appLower.includes("gaana")) {
      return query
        ? `https://gaana.com/search/${encoded}`
        : "https://gaana.com/";
    }
    if (appLower.includes("apple")) {
      return query
        ? `https://music.apple.com/search?term=${encoded}`
        : "https://music.apple.com/";
    }
    if (appLower.includes("amazon music")) {
      return query
        ? `https://music.amazon.in/search/${encoded}`
        : "https://music.amazon.in/";
    }
    if (explicitUrl) return explicitUrl;
    if (query) {
      return `https://www.youtube.com/results?search_query=${encoded}`;
    }
    return "https://www.youtube.com/";
  }

  if (action.actionType === "search_web") {
    const encoded = encodeURIComponent(query);
    if (appLower.includes("youtube")) {
      return `https://www.youtube.com/results?search_query=${encoded}`;
    }
    if (appLower.includes("spotify")) {
      return `https://open.spotify.com/search/${encoded}`;
    }
    if (appLower.includes("amazon")) {
      return `https://www.amazon.in/s?k=${encoded}`;
    }
    if (appLower.includes("flipkart")) {
      return `https://www.flipkart.com/search?q=${encoded}`;
    }
    if (appLower.includes("github")) {
      return `https://github.com/search?q=${encoded}`;
    }
    if (appLower.includes("wikipedia") || appLower.includes("wiki")) {
      return `https://en.wikipedia.org/wiki/Special:Search?search=${encoded}`;
    }
    if (appLower.includes("maps")) {
      return `https://www.google.com/maps/search/${encoded}`;
    }
    return `https://www.google.com/search?q=${encoded}`;
  }

  if (explicitUrl) return explicitUrl;

  if (query && appLower.includes("youtube") && !appLower.includes("music")) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  }

  const mapped = KNOWN_WEB_URLS[appLower];
  if (mapped) return mapped;

  if (appLower.includes("revanced") || appLower.includes("rvx")) {
    return appLower.includes("music")
      ? "https://music.youtube.com/"
      : "https://www.youtube.com/";
  }

  const domainGuess = normalizeHttpUrl(action.targetName);
  if (domainGuess) return domainGuess;

  return `https://www.google.com/search?q=${encodeURIComponent(
    query || action.targetName || "technowiz"
  )}`;
}

export interface PcControlStatus {
  available: boolean;
  mode: "local_server" | "local_agent" | "unavailable";
  hostname?: string;
  capabilities?: string[];
}

const PC_DESKTOP_ONLY_APPS = new Set([
  "vscode",
  "vs code",
  "visual studio code",
  "code",
  "cursor",
  "notepad",
  "calculator",
  "calc",
  "paint",
  "mspaint",
  "cmd",
  "command prompt",
  "powershell",
  "terminal",
  "windows terminal",
  "explorer",
  "file explorer",
  "my computer",
  "this pc",
  "computer",
  "recycle bin",
  "trash",
  "task manager",
  "taskmgr",
  "device manager",
  "settings",
  "bluetooth settings",
  "wifi settings",
  "network settings",
  "display settings",
  "sound settings",
  "control panel",
  "camera",
  "snipping",
  "snipping tool",
  "word",
  "ms word",
  "excel",
  "ms excel",
  "powerpoint",
  "ms powerpoint",
  "outlook",
  "vlc",
  "obs",
  "obs studio",
]);

export async function checkPcControlStatus(): Promise<PcControlStatus> {
  if (typeof window === "undefined" || isAndroidApkRuntime()) {
    return { available: false, mode: "unavailable" };
  }

  // Prefer native ULTRON-Desktop.exe (Port 4789) for Screen Vision, Mouse/UIAutomation, and HUD Overlay
  try {
    const agentResp = await fetch("http://127.0.0.1:4789/status", {
      signal: AbortSignal.timeout(700),
    });
    if (agentResp.ok) {
      const data = (await agentResp.json()) as {
        available?: boolean;
        hostname?: string;
        capabilities?: string[];
      };
      if (data.available) {
        return {
          available: true,
          mode: "local_agent",
          hostname: data.hostname,
          capabilities: Array.isArray(data.capabilities)
            ? data.capabilities
            : ["vision", "mouse", "ui_automation", "hud_overlay"],
        };
      }
    }
  } catch {
    // Fall back to local Next.js server PC endpoint below
  }

  try {
    const resp = await fetch("/api/pc-control", {
      signal: AbortSignal.timeout(1000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        available?: boolean;
        hostname?: string;
      };
      if (data.available) {
        return {
          available: true,
          mode: "local_server",
          hostname: data.hostname,
          capabilities: ["basic"],
        };
      }
    }
  } catch {
    // Desktop agent not running
  }

  return { available: false, mode: "unavailable" };
}

export async function capturePcScreenSnapshot(): Promise<PcScreenSnapshot | null> {
  if (typeof window === "undefined" || isAndroidApkRuntime()) return null;
  try {
    const resp = await fetch("http://127.0.0.1:4789/screen", {
      signal: AbortSignal.timeout(2800),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as PcScreenSnapshot & { ok?: boolean };
    if (!data?.imageBase64) return null;
    return {
      imageBase64: data.imageBase64,
      width: data.width || 1920,
      height: data.height || 1080,
      cursorX: data.cursorX || 0,
      cursorY: data.cursorY || 0,
      activeWindow: data.activeWindow || "",
      uiElements: Array.isArray(data.uiElements) ? data.uiElements : [],
    };
  } catch {
    return null;
  }
}

export async function abortPcDesktopSequence(): Promise<void> {
  if (typeof window === "undefined" || isAndroidApkRuntime()) return;
  try {
    await fetch("http://127.0.0.1:4789/abort", {
      method: "POST",
      signal: AbortSignal.timeout(800),
    });
  } catch {
    // Ignore abort error
  }
}

export async function executePcDesktopAction(spec: PcControlSpec): Promise<{
  ok: boolean;
  message: string;
  needsLocalAgent?: boolean;
  data?: Record<string, unknown>;
}> {
  const status = await checkPcControlStatus();
  if (!status.available) {
    return {
      ok: false,
      needsLocalAgent: true,
      message:
        "ULTRON Desktop software connect nahi hai — upar 'PC APP: GET .EXE' se ULTRON-Desktop.exe download karke double-click karein, Boss!",
    };
  }

  const endpoint =
    status.mode === "local_agent"
      ? "http://127.0.0.1:4789/execute"
      : "/api/pc-control";

  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(spec),
      signal: AbortSignal.timeout(14000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      needsLocalAgent?: boolean;
      data?: Record<string, unknown>;
    };
    return {
      ok: Boolean(data.ok),
      message: data.message || (resp.ok ? "Done, Boss!" : "PC command failed."),
      needsLocalAgent: data.needsLocalAgent,
      data: data.data,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : "PC control connection failed.",
    };
  }
}

export async function getNativePermissionStatus(): Promise<NativePermissionStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin || !isAndroidApkRuntime()) return null;
  try {
    return await plugin.checkPermissions();
  } catch {
    return null;
  }
}

export async function openAndroidAccessibilitySettings(): Promise<NativePermissionStatus | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin?.openAccessibilitySettings || !isAndroidApkRuntime()) return null;
  try {
    return await plugin.openAccessibilitySettings();
  } catch {
    return null;
  }
}

export async function captureAndroidScreenSnapshot(
  includeImage = false
): Promise<AndroidScreenSnapshot | null> {
  const plugin = getUltronAlarmPlugin();
  if (!plugin?.captureAndroidScreen || !isAndroidApkRuntime()) return null;
  try {
    const res = await plugin.captureAndroidScreen({ includeImage });
    if (!res?.available) return null;
    return {
      width: res.width || 1080,
      height: res.height || 2400,
      activeApp: res.activeApp || "",
      screenText: res.screenText || "",
      uiElements: Array.isArray(res.uiElements) ? res.uiElements : [],
      ...(res.imageBase64 ? { imageBase64: res.imageBase64 } : {}),
      accessibilityEnabled: Boolean(res.accessibilityEnabled),
    };
  } catch {
    return null;
  }
}

export async function executeDeviceAction(
  action: DeviceActionSpec
): Promise<{
  executed: boolean;
  usedFallback?: boolean;
  resolvedUrl: string;
  resolvedDisplayName?: string;
  notFound?: boolean;
  needPermission?: boolean;
  pendingChoice?: PendingNativeChoice;
  pcMessage?: string;
  needsPcAgent?: boolean;
}> {
  const resolvedUrl = resolveDeviceActionUrl(action);
  const plugin = getUltronAlarmPlugin();

  if (plugin && isAndroidApkRuntime()) {
    try {
      if (action.actionType === "android_control") {
        if (plugin.executeAndroidAction) {
          const res = await plugin.executeAndroidAction({
            actionJson: JSON.stringify(action),
          });
          return {
            executed: Boolean(res?.executed),
            resolvedUrl,
            needPermission: Boolean(res?.needsAccessibilityPermission),
            pcMessage: res?.message,
          };
        }
        return { executed: false, resolvedUrl };
      }
      if (action.actionType === "riding_mode") {
        const enable = action.ridingModeAction !== "deactivate";
        if (plugin.setRidingMode) {
          const res = await plugin.setRidingMode({ enabled: enable });
          return { executed: res?.active === enable, resolvedUrl };
        }
        return { executed: false, resolvedUrl };
      }
      if (action.actionType === "call_contact") {
        if (plugin.callContact) {
          const contactTarget = action.contactQuery || action.query || action.targetName;
          const res = await plugin.callContact({
            name: contactTarget,
            ...(action.simHint ? { simHint: action.simHint } : {}),
            ...(action.simSlot ? { simSlot: action.simSlot } : {}),
          });
          if (res?.needsContactConfirm && res.contactSuggestions?.length) {
            const heard = res.queriedName || contactTarget;
            const list = res.contactSuggestions;
            const promptText =
              list.length === 1
                ? `"${heard}" nahi mila Boss — kya aap ${list[0].displayName} ko call karna chahte hain? Haan ya Nahi boliye.`
                : `"${heard}" nahi mila Boss — kya inmein se kisi ko call karu: ${list
                    .map((c, idx) => `${idx + 1}) ${c.displayName}`)
                    .join(" ya ")}?`;
            return {
              executed: false,
              resolvedUrl,
              pendingChoice: {
                kind: "contact_confirm",
                queriedName: heard,
                simHint: action.simHint,
                contactOptions: list,
                promptText,
              },
            };
          }
          if (res?.needsChoice && res.simOptions && res.simOptions.length >= 2) {
            const cName = res.displayName || contactTarget;
            const listStr = res.simOptions.map((s) => s.label).join(" ya ");
            const isRecentPrefix =
              contactTarget === "__RECENT_CALL__" || res.isRecent
                ? `Recent call ${cName} ki thi — `
                : "";
            return {
              executed: false,
              resolvedUrl,
              resolvedDisplayName: cName,
              pendingChoice: {
                kind: "sim",
                contactName: cName,
                phoneNumber: res.phoneNumber,
                simOptions: res.simOptions,
                promptText: `${isRecentPrefix}Do SIM hain Boss: ${listStr} — ${cName} ko kis SIM se call karu?`,
              },
            };
          }
          return {
            executed: Boolean(res?.initiated),
            usedFallback: Boolean(res?.usedDialerFallback),
            resolvedDisplayName: res?.displayName,
            notFound: Boolean(res?.notFound),
            needPermission: Boolean(res?.needPermission),
            resolvedUrl,
          };
        }
        return { executed: false, resolvedUrl };
      }
      if (action.actionType === "media_control") {
        if (plugin.mediaControl && action.mediaCommand) {
          const res = await plugin.mediaControl({ command: action.mediaCommand });
          return { executed: Boolean(res?.opened), resolvedUrl };
        }
        return { executed: false, resolvedUrl };
      }
      if (action.actionType === "open_app" && plugin.launchApp) {
        const requestedName = action.appHint || action.targetName;
        const res = await plugin.launchApp({
          appName: requestedName,
          fallbackUrl: resolvedUrl,
          ...(action.selectedPackage ? { selectedPackage: action.selectedPackage } : {}),
          ...(typeof action.userSerial === "number" ? { userSerial: action.userSerial } : {}),
        });
        if (res?.needsChoice && res.appOptions && res.appOptions.length >= 2) {
          const listStr = res.appOptions
            .map((opt, idx) => `${idx + 1}) ${opt.label}`)
            .join(" ya ");
          return {
            executed: false,
            resolvedUrl,
            pendingChoice: {
              kind: "app",
              appName: requestedName,
              fallbackUrl: resolvedUrl,
              appOptions: res.appOptions,
              promptText: `Aapke phone mein ${res.appOptions.length} apps mile hain Boss: ${listStr} — kaunsa open karu?`,
            },
          };
        }
        return {
          executed: Boolean(res?.opened),
          usedFallback: Boolean(res?.usedFallbackUrl),
          resolvedUrl,
        };
      }
      if (action.actionType === "play_music" && plugin.playMedia) {
        if (action.mediaCommand === "next" || action.mediaCommand === "previous") {
          const skipRes = await plugin.playMedia({
            query: action.query || action.targetName,
            appName: action.appHint || undefined,
            fallbackUrl: resolvedUrl,
            mediaCommand: action.mediaCommand,
          });
          if (skipRes?.opened) {
            return {
              executed: true,
              usedFallback: Boolean(skipRes.usedFallbackUrl),
              resolvedUrl,
            };
          }
        }
        if (
          action.url &&
          /(?:watch\?v=|list=|youtu\.be\/)/i.test(resolvedUrl) &&
          plugin.openExternalUrl
        ) {
          const res = await plugin.openExternalUrl({
            url: resolvedUrl,
            appName: action.appHint || "youtube",
          });
          if (res?.opened) {
            return { executed: true, resolvedUrl };
          }
        }
        const res = await plugin.playMedia({
          query: action.query || action.targetName,
          appName: action.appHint || undefined,
          fallbackUrl: resolvedUrl,
          ...(action.mediaCommand ? { mediaCommand: action.mediaCommand } : {}),
        });
        return {
          executed: Boolean(res?.opened),
          usedFallback: Boolean(res?.usedFallbackUrl),
          resolvedUrl,
        };
      }
      if (plugin.openExternalUrl) {
        const res = await plugin.openExternalUrl({
          url: resolvedUrl,
          appName: action.appHint || action.targetName,
        });
        return {
          executed: Boolean(res?.opened),
          resolvedUrl,
        };
      }
    } catch {
      // Fall back to standard browser opening below
    }
  }

  if (action.actionType === "pc_control" && (action.pcSteps?.length || action.pcControl)) {
    if (isAndroidApkRuntime()) {
      return {
        executed: false,
        resolvedUrl,
        pcMessage:
          "Yeh PC Desktop command hai Boss — isse Windows PC par ULTRON Desktop software mein chalayein!",
      };
    }
    const steps = action.pcSteps?.length
      ? action.pcSteps
      : action.pcControl
      ? [action.pcControl]
      : [];
    let lastMsg = "Done, Boss!";
    let allOk = true;
    let needsAgent = false;
    for (let i = 0; i < steps.length; i++) {
      const res = await executePcDesktopAction(steps[i]);
      lastMsg = res.message;
      if (!res.ok) {
        allOk = false;
        needsAgent = Boolean(res.needsLocalAgent);
        break;
      }
      if (i + 1 < steps.length) {
        await new Promise((r) => setTimeout(r, 180));
      }
    }
    return {
      executed: allOk,
      resolvedUrl,
      pcMessage: lastMsg,
      needsPcAgent: needsAgent,
    };
  }

  if (action.actionType === "call_contact") {
    const rawNum = (action.contactQuery || action.query || "").replace(/[^0-9+]/g, "");
    if (/^\+?[0-9]{7,15}$/.test(rawNum) && typeof window !== "undefined") {
      window.location.href = `tel:${rawNum}`;
      return { executed: true, resolvedUrl: `tel:${rawNum}` };
    }
    return { executed: false, resolvedUrl };
  }

  if (action.actionType === "media_control") {
    if (!isAndroidApkRuntime() && action.mediaCommand) {
      const mediaKind =
        action.mediaCommand === "next"
          ? "next"
          : action.mediaCommand === "previous"
          ? "prev"
          : "play_pause";
      const pcRes = await executePcDesktopAction({
        kind: "media",
        value: mediaKind,
      });
      if (pcRes.ok || pcRes.needsLocalAgent) {
        return {
          executed: pcRes.ok,
          resolvedUrl,
          pcMessage: pcRes.message,
          needsPcAgent: pcRes.needsLocalAgent,
        };
      }
    }
    return { executed: false, resolvedUrl };
  }

  if (action.actionType === "riding_mode") {
    return { executed: true, resolvedUrl };
  }

  if (!isAndroidApkRuntime()) {
    const pcStatus = await checkPcControlStatus();
    if (action.actionType === "open_app") {
      const appLower = (action.appHint || action.targetName || "").toLowerCase().trim();
      const isDesktopOnly = PC_DESKTOP_ONLY_APPS.has(appLower);
      const isDesktopCapable =
        isDesktopOnly ||
        appLower === "chrome" ||
        appLower === "google chrome" ||
        appLower === "edge" ||
        appLower === "microsoft edge" ||
        appLower === "brave" ||
        appLower === "firefox" ||
        appLower === "whatsapp" ||
        appLower === "spotify" ||
        appLower === "discord" ||
        appLower === "telegram" ||
        appLower === "youtube";
      if (isDesktopCapable) {
        if (pcStatus.available) {
          const pcRes = await executePcDesktopAction({
            kind: appLower === "youtube" ? "open_url" : "open_app",
            target: appLower === "youtube" ? resolvedUrl : (action.appHint || action.targetName),
          });
          if (pcRes.ok || isDesktopOnly) {
            return {
              executed: pcRes.ok,
              resolvedUrl,
              pcMessage: pcRes.message,
              needsPcAgent: pcRes.needsLocalAgent,
            };
          }
        } else if (isDesktopOnly) {
          return {
            executed: false,
            resolvedUrl,
            needsPcAgent: true,
            pcMessage:
              `"${action.targetName}" open karne ke liye ULTRON-Desktop.exe software chalayein, Boss!`,
          };
        }
      }
    }

    // Bypass async browser popup blockers for voice/AI open_url, play_music, and search_web when ULTRON Desktop Agent is live!
    if (
      pcStatus.available &&
      pcStatus.mode === "local_agent" &&
      (action.actionType === "open_url" ||
        action.actionType === "play_music" ||
        action.actionType === "search_web") &&
      resolvedUrl
    ) {
      const pcRes = await executePcDesktopAction({
        kind: "open_url",
        target: resolvedUrl,
        label: action.targetName || resolvedUrl,
      });
      if (pcRes.ok) {
        return {
          executed: true,
          resolvedUrl,
        };
      }
    }
  }

  if (typeof window !== "undefined") {
    const win = window.open(resolvedUrl, "_blank", "noopener,noreferrer");
    return {
      executed: Boolean(win),
      resolvedUrl,
    };
  }

  return { executed: false, resolvedUrl };
}
