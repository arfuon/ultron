import { syncRemindersToNativeAndroid } from "./native-bridge";
import type {
  ChatMessage,
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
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
    void syncRemindersToNativeAndroid(clipped, settings.enabled, loadVoiceGender());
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
      loadVoiceGender()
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
    void syncRemindersToNativeAndroid(loadReminders(), settings.enabled, gender);
  }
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
  limit = 16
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
