import { syncRemindersToNativeAndroid } from "./native-bridge";
import type {
  ChatMessage,
  DeviceActionSpec,
  MediaHistoryItem,
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
  MusicTasteMutation,
  MusicTasteSeed,
  ReminderItem,
  ReminderSettings,
  VoiceGender,
} from "./types";

const MEMORIES_KEY = "ultron_memories_v1";
const WATCHLIST_KEY = "ultron_watchlist_v1";
const CHAT_KEY = "ultron_chat_history_v1";
const MEETINGS_KEY = "ultron_meetings_v1";
const REMINDERS_KEY = "ultron_reminders_v1";
const REMINDER_SETTINGS_KEY = "ultron_reminder_settings_v1";
const VOICE_GENDER_KEY = "ultron_voice_gender_v1";
const PG13_MODE_KEY = "ultron_pg13_v1";
const WAKE_WORD_KEY = "ultron_wake_word_v1";
const MEDIA_HISTORY_KEY = "ultron_media_history_v1";
const MUSIC_TASTE_KEY = "ultron_music_taste_v1";

export const DEFAULT_MUSIC_TASTE_SEEDS: MusicTasteSeed[] = [
  {
    id: "taste_maan_panu",
    label: "Maan Panu - I Met Her Again",
    query: "Maan Panu I Met Her Again",
    weight: 10,
    playCount: 0,
    skipCount: 0,
    source: "preset",
  },
  {
    id: "taste_arijit_hits",
    label: "Arijit Singh Hits Jukebox",
    query: "Arijit Singh Hits Jukebox",
    weight: 9,
    playCount: 0,
    skipCount: 0,
    source: "preset",
  },
  {
    id: "taste_sukhe_jaguar",
    label: "Sukh E ft. Bohemia - Jaguar",
    query: "Sukh E ft Bohemia Jaguar",
    weight: 8,
    playCount: 0,
    skipCount: 0,
    source: "preset",
  },
  {
    id: "taste_indian_pop",
    label: "Indian Pop & Romantic Mix",
    query: "Indian Pop Romantic Hindi Mix",
    weight: 7,
    playCount: 0,
    skipCount: 0,
    source: "preset",
  },
];

export const DEFAULT_WATCHLIST = ["RELIANCE", "TCS", "HDFCBANK", "NVDA", "AAPL"];

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  name: "Identity",
  goals: "Goals",
  preferences: "Preferences",
  people: "People",
  tasks: "Tasks",
  meeting_notes: "Meeting Notes",
  other: "Intel",
};

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadMemories(): MemoryItem[] {
  return safeReadJson<MemoryItem[]>(MEMORIES_KEY, []);
}

export function saveMemories(memories: MemoryItem[]): void {
  safeWriteJson(MEMORIES_KEY, memories);
}

export function loadWatchlist(): string[] {
  const list = safeReadJson<string[]>(WATCHLIST_KEY, DEFAULT_WATCHLIST);
  return list.length > 0 ? list : DEFAULT_WATCHLIST;
}

export function saveWatchlist(symbols: string[]): void {
  const cleaned = Array.from(
    new Set(
      symbols
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    )
  );
  safeWriteJson(WATCHLIST_KEY, cleaned);
}

export function loadChatHistory(): ChatMessage[] {
  return safeReadJson<ChatMessage[]>(CHAT_KEY, []);
}

export function saveChatHistory(messages: ChatMessage[]): void {
  safeWriteJson(CHAT_KEY, messages.slice(-60));
}

export function loadMeetings(): MeetingSummary[] {
  return safeReadJson<MeetingSummary[]>(MEETINGS_KEY, []);
}

export function saveMeetings(meetings: MeetingSummary[]): void {
  safeWriteJson(MEETINGS_KEY, meetings.slice(0, 30));
}

export function loadReminders(): ReminderItem[] {
  return safeReadJson<ReminderItem[]>(REMINDERS_KEY, []);
}

export function saveReminders(reminders: ReminderItem[]): void {
  const clipped = reminders.slice(0, 60);
  safeWriteJson(REMINDERS_KEY, clipped);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ultron-reminders-updated"));
    const settings = loadReminderSettings();
    void syncRemindersToNativeAndroid(
      clipped,
      settings.enabled,
      loadVoiceGender(),
      loadPg13Enabled(),
      loadWakeWord()
    );
  }
}

export function upsertReminder(item: ReminderItem): ReminderItem[] {
  const current = loadReminders();
  const norm = item.title.trim().toLowerCase();
  const idx = current.findIndex(
    (r) =>
      r.id === item.id ||
      (r.title.trim().toLowerCase() === norm && r.dueAtIso === item.dueAtIso)
  );
  const next = [...current];
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...item, notified: next[idx].notified };
  } else {
    next.unshift(item);
  }
  saveReminders(next);
  return next;
}

export function loadReminderSettings(): ReminderSettings {
  const saved = safeReadJson<Partial<ReminderSettings>>(
    REMINDER_SETTINGS_KEY,
    {}
  );
  return {
    enabled: saved.enabled ?? true,
    speakAlerts: saved.speakAlerts ?? true,
    callAlerts: saved.callAlerts ?? true,
    twilioCallEnabled: saved.twilioCallEnabled ?? false,
    phoneNumber: saved.phoneNumber || "",
    defaultLeadMinutes: saved.defaultLeadMinutes ?? 10,
  };
}

export function saveReminderSettings(settings: ReminderSettings): void {
  safeWriteJson(REMINDER_SETTINGS_KEY, settings);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ultron-reminders-updated"));
    void syncRemindersToNativeAndroid(
      loadReminders(),
      settings.enabled,
      loadVoiceGender(),
      loadPg13Enabled(),
      loadWakeWord()
    );
  }
}

export function loadVoiceGender(): VoiceGender {
  const val = safeReadJson<string>(VOICE_GENDER_KEY, "male");
  return val === "female" ? "female" : "male";
}

export function saveVoiceGender(gender: VoiceGender): void {
  safeWriteJson(VOICE_GENDER_KEY, gender);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ultron-voice-gender-updated"));
    const settings = loadReminderSettings();
    void syncRemindersToNativeAndroid(
      loadReminders(),
      settings.enabled,
      gender,
      loadPg13Enabled(),
      loadWakeWord()
    );
  }
}

export function loadPg13Enabled(): boolean {
  return safeReadJson<boolean>(PG13_MODE_KEY, true);
}

export function savePg13Enabled(enabled: boolean): void {
  safeWriteJson(PG13_MODE_KEY, Boolean(enabled));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ultron-pg13-updated"));
    const settings = loadReminderSettings();
    void syncRemindersToNativeAndroid(
      loadReminders(),
      settings.enabled,
      loadVoiceGender(),
      Boolean(enabled),
      loadWakeWord()
    );
  }
}

export function normalizeWakeWord(raw: string): string {
  const cleaned = raw
    .replace(/\b(?:hey|hi|hello|ok|okay|suno|oye)\s+/gi, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 28);
  if (cleaned.length < 2) return "Ultron";
  return cleaned
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

export function loadWakeWord(): string {
  const raw = safeReadJson<string>(WAKE_WORD_KEY, "Ultron");
  return normalizeWakeWord(typeof raw === "string" ? raw : "Ultron");
}

export function saveWakeWord(raw: string): string {
  const normalized = normalizeWakeWord(raw);
  safeWriteJson(WAKE_WORD_KEY, normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("ultron-wake-word-updated", {
        detail: { wakeWord: normalized },
      })
    );
    const settings = loadReminderSettings();
    void syncRemindersToNativeAndroid(
      loadReminders(),
      settings.enabled,
      loadVoiceGender(),
      loadPg13Enabled(),
      normalized
    );
  }
  return normalized;
}

export function createMemoryId(): string {
  try {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback for non-secure HTTP contexts
  }
  return `mem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Merges newly extracted facts into existing memories, updating matching
 * category+key pairs instead of creating duplicates.
 */
export function mergeExtractedMemories(
  existing: MemoryItem[],
  extracted: Array<{ category: MemoryCategory; key: string; value: string }>,
  source: "auto" | "manual" | "meeting" = "auto"
): { updated: MemoryItem[]; addedCount: number } {
  if (!extracted.length) {
    return { updated: existing, addedCount: 0 };
  }

  const next = [...existing];
  let addedCount = 0;
  const now = new Date().toISOString();

  for (const item of extracted) {
    const cleanKey = item.key.trim();
    const cleanValue = item.value.trim();
    if (!cleanKey || !cleanValue) continue;

    const normalizedKey = cleanKey.toLowerCase();
    const idx = next.findIndex(
      (m) =>
        m.category === item.category &&
        m.key.trim().toLowerCase() === normalizedKey
    );

    if (idx >= 0) {
      if (next[idx].value !== cleanValue) {
        next[idx] = {
          ...next[idx],
          value: cleanValue,
          updatedAt: now,
          source,
          embedding: undefined,
        };
        addedCount += 1;
      }
    } else {
      next.unshift({
        id: createMemoryId(),
        category: item.category,
        key: cleanKey,
        value: cleanValue,
        source,
        updatedAt: now,
      });
      addedCount += 1;
    }
  }

  return { updated: next, addedCount };
}

/**
 * Selects the most relevant memories for a given user message/request so every
 * call gets personal context without blowing up prompt size.
 */
export function selectRelevantMemories(
  memories: MemoryItem[],
  query: string,
  limit = 8
): MemoryItem[] {
  if (memories.length <= limit) return memories;

  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);

  const scored = memories.map((mem) => {
    let score = 0;
    if (mem.category === "name") score += 100;
    if (mem.category === "preferences") score += 30;
    if (mem.category === "goals") score += 25;
    if (mem.category === "tasks") score += 20;

    const hay = `${mem.key} ${mem.value} ${mem.category}`.toLowerCase();
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 25;
    }

    const ageHours =
      (Date.now() - new Date(mem.updatedAt).getTime()) / (1000 * 60 * 60);
    if (!Number.isNaN(ageHours) && ageHours < 24) score += 10;

    return { mem, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.mem);
}

export function loadMediaHistory(): MediaHistoryItem[] {
  return safeReadJson<MediaHistoryItem[]>(MEDIA_HISTORY_KEY, []);
}

export function recordMediaHistory(
  entry: Omit<MediaHistoryItem, "id" | "playedAtIso" | "playCount">
): MediaHistoryItem[] {
  const cleanTitle = entry.title.trim();
  if (!cleanTitle) return loadMediaHistory();
  const existing = loadMediaHistory();
  const normalized = cleanTitle.toLowerCase();
  const nowIso = new Date().toISOString();

  const matchIdx = existing.findIndex(
    (item) =>
      item.kind === entry.kind &&
      item.title.trim().toLowerCase() === normalized
  );

  let updated: MediaHistoryItem[];
  if (matchIdx >= 0) {
    const prev = existing[matchIdx];
    const merged: MediaHistoryItem = {
      ...prev,
      query: entry.query || prev.query,
      url: entry.url || prev.url,
      appHint: entry.appHint || prev.appHint,
      playedAtIso: nowIso,
      playCount: (prev.playCount || 1) + 1,
    };
    updated = [merged, ...existing.filter((_, i) => i !== matchIdx)];
  } else {
    const created: MediaHistoryItem = {
      id: `mh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: entry.kind,
      title: cleanTitle,
      query: entry.query,
      url: entry.url,
      appHint: entry.appHint,
      playedAtIso: nowIso,
      playCount: 1,
    };
    updated = [created, ...existing];
  }

  const clipped = updated.slice(0, 40);
  safeWriteJson(MEDIA_HISTORY_KEY, clipped);
  return clipped;
}

export function extractYouTubeVideoIdFromUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const vMatch = rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{6,})/);
  if (vMatch?.[1]) return vMatch[1];
  const shortMatch = rawUrl.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
  return shortMatch?.[1];
}

const INVALID_VIDEO_IDS = new Set(["GIhmg77LfAo"]);

export function loadMusicTaste(): MusicTasteSeed[] {
  const stored = safeReadJson<MusicTasteSeed[]>(MUSIC_TASTE_KEY, []);
  if (stored.length > 0) {
    let dirty = false;
    const cleaned = stored.map((seed) => {
      if (seed.videoId && INVALID_VIDEO_IDS.has(seed.videoId)) {
        dirty = true;
        const rest = { ...seed };
        delete rest.videoId;
        return rest;
      }
      return seed;
    });
    if (dirty) saveMusicTaste(cleaned);
    return cleaned;
  }
  return DEFAULT_MUSIC_TASTE_SEEDS.map((s) => ({ ...s }));
}

export function saveMusicTaste(seeds: MusicTasteSeed[]): void {
  safeWriteJson(MUSIC_TASTE_KEY, seeds.slice(0, 24));
}

export function learnMusicPreferenceFromAction(
  action: DeviceActionSpec,
  resolvedUrl?: string
): MusicTasteSeed[] {
  if (action.actionType !== "play_music") return loadMusicTaste();
  const rawLabel = (action.targetName || action.query || "").trim();
  const rawQuery = (action.query || action.targetName || "").trim();
  if (!rawQuery) return loadMusicTaste();

  const videoId = extractYouTubeVideoIdFromUrl(resolvedUrl || action.url);
  const current = loadMusicTaste();
  const normQuery = rawQuery.toLowerCase();
  const nowIso = new Date().toISOString();

  const idx = current.findIndex((seed) => {
    if (videoId && seed.videoId && seed.videoId === videoId) return true;
    const sq = seed.query.toLowerCase();
    const sl = seed.label.toLowerCase();
    return (
      sq === normQuery ||
      sl === normQuery ||
      (normQuery.length >= 5 && (sq.includes(normQuery) || normQuery.includes(sq)))
    );
  });

  let updated: MusicTasteSeed[];
  if (idx >= 0) {
    const existing = current[idx];
    const nextItem: MusicTasteSeed = {
      ...existing,
      videoId: videoId || existing.videoId,
      playCount: (existing.playCount || 0) + 1,
      weight: Math.min(20, (existing.weight || 8) + 1),
      lastPlayedAtIso: nowIso,
    };
    updated = [nextItem, ...current.filter((_, i) => i !== idx)];
  } else {
    const created: MusicTasteSeed = {
      id: `taste_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: rawLabel.slice(0, 80),
      query: rawQuery.slice(0, 80),
      ...(videoId ? { videoId } : {}),
      weight: 10,
      playCount: 1,
      skipCount: 0,
      lastPlayedAtIso: nowIso,
      source: "learned",
    };
    updated = [created, ...current];
  }

  saveMusicTaste(updated);
  return updated;
}

export function applyMusicTasteMutation(
  mutation: MusicTasteMutation
): MusicTasteSeed[] {
  if (mutation.mode === "reset") {
    const fresh = DEFAULT_MUSIC_TASTE_SEEDS.map((s) => ({ ...s }));
    saveMusicTaste(fresh);
    return fresh;
  }

  const current = loadMusicTaste();
  const qClean = (mutation.query || "").trim();
  const qLower = qClean.toLowerCase();
  const nowIso = new Date().toISOString();

  if (mutation.mode === "skip") {
    const targetIdx = qLower
      ? current.findIndex(
          (s) =>
            s.query.toLowerCase().includes(qLower) ||
            s.label.toLowerCase().includes(qLower)
        )
      : current.reduce(
          (bestIdx, item, idx, arr) =>
            (item.lastPlayedAtIso || "") > (arr[bestIdx]?.lastPlayedAtIso || "")
              ? idx
              : bestIdx,
          0
        );
    if (targetIdx >= 0 && current[targetIdx]) {
      const target = current[targetIdx];
      current[targetIdx] = {
        ...target,
        skipCount: (target.skipCount || 0) + 1,
        weight: Math.max(1, (target.weight || 8) - 2),
        lastPlayedAtIso: nowIso,
      };
      saveMusicTaste(current);
    }
    return current;
  }

  if (mutation.mode === "remove" && qLower) {
    const filtered = current.filter(
      (s) =>
        !s.query.toLowerCase().includes(qLower) &&
        !s.label.toLowerCase().includes(qLower)
    );
    const finalList =
      filtered.length > 0
        ? filtered
        : DEFAULT_MUSIC_TASTE_SEEDS.map((s) => ({ ...s }));
    saveMusicTaste(finalList);
    return finalList;
  }

  if ((mutation.mode === "add" || mutation.mode === "focus") && qClean) {
    const idx = current.findIndex(
      (s) =>
        s.query.toLowerCase().includes(qLower) ||
        qLower.includes(s.query.toLowerCase())
    );
    const targetWeight = mutation.mode === "focus" ? 15 : 11;
    let next: MusicTasteSeed[];
    if (idx >= 0) {
      const prev = current[idx];
      next = [
        {
          ...prev,
          weight: Math.max(prev.weight, targetWeight),
          skipCount: 0,
          source: "custom",
          ...(mutation.videoId ? { videoId: mutation.videoId } : {}),
        },
        ...current.filter((_, i) => i !== idx),
      ];
    } else {
      next = [
        {
          id: `taste_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label: qClean.slice(0, 80),
          query: qClean.slice(0, 80),
          ...(mutation.videoId ? { videoId: mutation.videoId } : {}),
          weight: targetWeight,
          playCount: 0,
          skipCount: 0,
          source: "custom",
        },
        ...current,
      ];
    }
    saveMusicTaste(next);
    return next;
  }

  return current;
}

export function recordMediaFromDeviceAction(
  action: DeviceActionSpec,
  resolvedUrl?: string
): MediaHistoryItem[] {
  if (action.actionType === "play_music") {
    learnMusicPreferenceFromAction(action, resolvedUrl);
    const title = (action.query || action.targetName || "").trim();
    if (!title) return loadMediaHistory();
    return recordMediaHistory({
      kind: "music",
      title,
      query: action.query || title,
      url: resolvedUrl || action.url,
      appHint: action.appHint || "youtube",
    });
  }

  if (action.actionType === "search_web") {
    const q = (action.query || action.targetName || "").trim();
    if (!q) return loadMediaHistory();
    return recordMediaHistory({
      kind: action.appHint?.includes("youtube") ? "video" : "website",
      title: q,
      query: q,
      url: resolvedUrl || action.url,
      appHint: action.appHint || "google",
    });
  }

  return recordMediaHistory({
    kind: "website",
    title: action.targetName,
    url: resolvedUrl || action.url,
    appHint: action.appHint,
  });
}
