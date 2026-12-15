"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  Plus,
  Phone,
  Search,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { triggerReminderAlert } from "@/components/ReminderEngine";
import { VoiceGenderToggle } from "@/components/VoiceGenderToggle";
import {
  MEMORY_CATEGORY_LABELS,
  createMemoryId,
  loadMeetings,
  loadMemories,
  loadReminderSettings,
  loadReminders,
  loadVoiceGender,
  saveMemories,
  saveReminderSettings,
  saveReminders,
  upsertReminder,
} from "@/lib/memory";
import {
  cancelCloudReminder,
  ensureWebPushSubscription,
  syncReminderToCloud,
} from "@/lib/push-client";
import {
  clearChatRagEntries,
  embedMemoriesInBackground,
  loadChatRagEntries,
  loadRagVault,
  removeRagDocument,
  upsertRagDocument,
} from "@/lib/rag-store";
import {
  cancelNativeCallAlarm,
  getUltronAlarmPlugin,
  isAndroidApkRuntime,
  type NativePermissionStatus,
  type NativeRingtoneSettings,
} from "@/lib/native-bridge";
import type {
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
  RagDocument,
  ReminderItem,
  ReminderSettings,
} from "@/lib/types";

const CATEGORIES: MemoryCategory[] = [
  "name",
  "goals",
  "preferences",
  "people",
  "tasks",
  "meeting_notes",
  "other",
];

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [remSettings, setRemSettings] = useState<ReminderSettings>({
    enabled: true,
    speakAlerts: true,
    callAlerts: true,
    twilioCallEnabled: false,
    phoneNumber: "",
    defaultLeadMinutes: 10,
  });
  const [notifPerm, setNotifPerm] = useState<string>("default");
  const [twilioConfigured, setTwilioConfigured] = useState(false);
  const [cloudPushReady, setCloudPushReady] = useState(false);
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [callingPhone, setCallingPhone] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [callStatus, setCallStatus] = useState<string | null>(null);
  const [isAndroidApk, setIsAndroidApk] = useState(false);
  const [apkPerms, setApkPerms] = useState<NativePermissionStatus | null>(null);
  const [ringSettings, setRingSettings] = useState<NativeRingtoneSettings>({
    mode: "phone",
  });
  const [remTitle, setRemTitle] = useState("");
  const [remDue, setRemDue] = useState("");
  const [remLead, setRemLead] = useState(10);
  const [ragDocs, setRagDocs] = useState<RagDocument[]>([]);
  const [chatRagCount, setChatRagCount] = useState(0);
  const [ragIndexing, setRagIndexing] = useState(false);
  const [ragStatus, setRagStatus] = useState<string | null>(null);

  const [activeCategory, setActiveCategory] = useState<MemoryCategory | "all">(
    "all"
  );
  const [search, setSearch] = useState("");

  // Add form
  const [newCategory, setNewCategory] = useState<MemoryCategory>("goals");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<MemoryCategory>("other");
  const [editKey, setEditKey] = useState("");
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    const syncState = () => {
      setMemories(loadMemories());
      setMeetings(loadMeetings());
      setReminders(loadReminders());
      setRemSettings(loadReminderSettings());
      setRagDocs(loadRagVault());
      setChatRagCount(loadChatRagEntries().length);
      if (typeof window !== "undefined" && "Notification" in window) {
        setNotifPerm(Notification.permission);
      }
    };
    queueMicrotask(() => {
      syncState();
      const apk = isAndroidApkRuntime();
      setIsAndroidApk(apk);
      if (apk) {
        const plugin = getUltronAlarmPlugin();
        plugin
          ?.checkPermissions()
          .then((p) => {
            setApkPerms(p);
            setNotifPerm(p.notifications ? "granted" : "default");
          })
          .catch(() => {});
        plugin
          ?.getRingtoneSettings?.()
          .then((r) => setRingSettings(r))
          .catch(() => {});
      }
    });
    fetch("/api/reminders/schedule")
      .then((r) => r.json())
      .then(
        (d: {
          twilioConfigured?: boolean;
          qstashConfigured?: boolean;
          vapidConfigured?: boolean;
        }) => {
          setTwilioConfigured(Boolean(d.twilioConfigured));
          setVapidConfigured(Boolean(d.vapidConfigured));
          setCloudPushReady(
            Boolean(d.qstashConfigured && d.vapidConfigured)
          );
        }
      )
      .catch(() => {});
    window.addEventListener("ultron-reminders-updated", syncState);
    return () => {
      window.removeEventListener("ultron-reminders-updated", syncState);
    };
  }, []);

  const requestNotifPermission = async () => {
    if (isAndroidApkRuntime()) {
      await handleGrantApkPerms();
      return;
    }
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === "granted") {
        await ensureWebPushSubscription();
      }
    } catch {
      // Ignore
    }
  };

  const toggleSpeakAlerts = () => {
    const next = { ...remSettings, speakAlerts: !remSettings.speakAlerts };
    setRemSettings(next);
    saveReminderSettings(next);
  };

  const toggleCallAlerts = () => {
    const next = {
      ...remSettings,
      callAlerts: !(remSettings.callAlerts ?? true),
    };
    setRemSettings(next);
    saveReminderSettings(next);
  };

  const toggleTwilioCalls = () => {
    const next = {
      ...remSettings,
      twilioCallEnabled: !remSettings.twilioCallEnabled,
    };
    setRemSettings(next);
    saveReminderSettings(next);
  };

  const handlePhoneChange = (phone: string) => {
    const next = { ...remSettings, phoneNumber: phone };
    setRemSettings(next);
    saveReminderSettings(next);
  };

  const handleTestRealPhoneCall = async () => {
    setCallingPhone(true);
    setCallStatus(null);
    try {
      const resp = await fetch("/api/reminders/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: remSettings.phoneNumber?.trim() || undefined,
          title: "ULTRON Test Meeting / Task Call",
          voiceGender: loadVoiceGender(),
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        status?: string;
        to?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || "Phone call failed");
      }
      setCallStatus(`Real phone call initiated (${data.status}) to ${data.to}`);
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not trigger real phone call"
      );
    } finally {
      setCallingPhone(false);
    }
  };

  const handleAddReminder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim() || !remDue) return;
    const dueMs = new Date(remDue).getTime();
    if (Number.isNaN(dueMs)) return;
    const item: ReminderItem = {
      id: createMemoryId(),
      title: remTitle.trim(),
      dueAtIso: new Date(remDue).toISOString(),
      leadMinutes: remLead,
      source: "manual",
      notified: false,
      completed: false,
    };
    const next = upsertReminder(item);
    setReminders(next);
    setRemTitle("");
    setRemDue("");
    void syncReminderToCloud(item);
  };

  const handleToggleReminderDone = (id: string) => {
    const target = reminders.find((r) => r.id === id);
    const nextCompleted = !target?.completed;
    const next = reminders.map((r) =>
      r.id === id ? { ...r, completed: nextCompleted } : r
    );
    setReminders(next);
    saveReminders(next);
    if (nextCompleted) {
      void cancelNativeCallAlarm(id);
      if (target?.qstashMessageId) {
        void cancelCloudReminder(target.qstashMessageId);
      }
    }
  };

  const handleDeleteReminder = (id: string) => {
    const target = reminders.find((r) => r.id === id);
    const next = reminders.filter((r) => r.id !== id);
    setReminders(next);
    saveReminders(next);
    void cancelNativeCallAlarm(id);
    if (target?.qstashMessageId) {
      void cancelCloudReminder(target.qstashMessageId);
    }
  };

  const handleGrantApkPerms = async () => {
    const plugin = getUltronAlarmPlugin();
    if (!plugin) return;
    try {
      const p = await plugin.requestPermissions();
      setApkPerms(p);
      setNotifPerm(p.notifications ? "granted" : "default");
      setCallStatus(
        p.exactAlarm && p.notifications
          ? "Android APK Alarm & Full-Screen Call permissions ready!"
          : "Please allow Notifications, Microphone, and Alarms & Reminders in Android settings."
      );
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not check Android permissions"
      );
    }
  };

  const handleTestNativeApkRing = async () => {
    const plugin = getUltronAlarmPlugin();
    if (!plugin) return;
    setCallStatus(null);
    try {
      await plugin.testIncomingCall({
        title: "ULTRON Wake-Up Test Call",
        voiceGender: loadVoiceGender(),
      });
      setCallStatus(
        "Native Incoming Call screen + ringtone triggered on Android!"
      );
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Native test call failed"
      );
    }
  };

  const handleSetRingMode = async (mode: "phone" | "ultron") => {
    const plugin = getUltronAlarmPlugin();
    if (!plugin?.setRingtoneMode) return;
    try {
      const next = await plugin.setRingtoneMode({ mode });
      setRingSettings(next);
      setCallStatus(
        mode === "phone"
          ? "Call ringtone set to Mobile Default Ringtone (with ULTRON fallback)."
          : "Call ringtone set to ULTRON Built-in Cyber Ring."
      );
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not change ringtone mode"
      );
    }
  };

  const handlePickSystemRingtone = async () => {
    const plugin = getUltronAlarmPlugin();
    if (!plugin?.pickSystemRingtone) return;
    try {
      const next = await plugin.pickSystemRingtone();
      setRingSettings(next);
      if (next.mode === "custom" && next.customName) {
        setCallStatus(`Selected system ringtone: ${next.customName}`);
      }
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not open ringtone picker"
      );
    }
  };

  const handlePickCustomAudio = async () => {
    const plugin = getUltronAlarmPlugin();
    if (!plugin?.pickCustomAudio) return;
    try {
      const next = await plugin.pickCustomAudio();
      setRingSettings(next);
      if (next.mode === "custom" && next.customName) {
        setCallStatus(`Selected custom audio ringtone: ${next.customName}`);
      }
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not pick custom audio file"
      );
    }
  };

  const handleTestBackgroundPush = async () => {
    if (isAndroidApk) {
      await handleTestNativeApkRing();
      setCallStatus(
        "Android APK uses Native AlarmManager (Web Push not needed) — triggered Native Call & Notification!"
      );
      return;
    }
    setTestingPush(true);
    setCallStatus(null);
    try {
      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission !== "granted"
      ) {
        await requestNotifPermission();
      }
      const sub = await ensureWebPushSubscription();
      if (!sub) {
        throw new Error(
          "Web Push subscription unavailable — allow notifications & set VAPID keys on server."
        );
      }
      const resp = await fetch("/api/reminders/schedule?test=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pushSubscription: sub,
          reminder: {
            id: `push_test_${Date.now()}`,
            title: "Test Background Phone Push",
            dueAtIso: new Date().toISOString(),
            leadMinutes: 0,
            source: "task",
          },
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || "Background Push failed");
      }
      setCallStatus("Background Web Push sent to this device!");
    } catch (err) {
      setCallStatus(
        err instanceof Error ? err.message : "Could not send Web Push"
      );
    } finally {
      setTestingPush(false);
    }
  };

  const handleTestAlert = async () => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "default"
    ) {
      await requestNotifPermission();
    }
    await triggerReminderAlert(
      {
        id: "test_alert",
        title: "Test Meeting / Task Reminder",
        dueAtIso: new Date(Date.now() + 5 * 60_000).toISOString(),
        leadMinutes: 5,
        source: "task",
      },
      remSettings.speakAlerts
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (activeCategory !== "all" && m.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        m.key.toLowerCase().includes(q) ||
        m.value.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [activeCategory, memories, search]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey.trim() || !newValue.trim()) return;
    const item: MemoryItem = {
      id: createMemoryId(),
      category: newCategory,
      key: newKey.trim(),
      value: newValue.trim(),
      source: "manual",
      updatedAt: new Date().toISOString(),
    };
    const next = [item, ...memories];
    setMemories(next);
    saveMemories(next);
    setNewKey("");
    setNewValue("");
    void embedMemoriesInBackground((updated) => setMemories(updated));
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditCategory(item.category);
    setEditKey(item.key);
    setEditValue(item.value);
  };

  const saveEdit = (id: string) => {
    if (!editKey.trim() || !editValue.trim()) return;
    const next = memories.map((m) =>
      m.id === id
        ? {
            ...m,
            category: editCategory,
            key: editKey.trim(),
            value: editValue.trim(),
            updatedAt: new Date().toISOString(),
            embedding: undefined,
          }
        : m
    );
    setMemories(next);
    saveMemories(next);
    setEditingId(null);
    void embedMemoriesInBackground((updated) => setMemories(updated));
  };

  const handleDelete = (id: string) => {
    const next = memories.filter((m) => m.id !== id);
    setMemories(next);
    saveMemories(next);
  };

  const handleUploadRagDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 3_500_000) {
      setRagStatus("File must be under 3.5 MB for fast RAG indexing.");
      return;
    }
    setRagIndexing(true);
    setRagStatus(null);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      const isText = ["txt", "md", "csv", "json"].includes(ext);
      const mime =
        file.type ||
        (ext === "docx"
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : ext === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : ext === "pdf"
              ? "application/pdf"
              : ext === "pptx"
                ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                : "text/plain");

      let textContent: string | undefined;
      let dataBase64: string | undefined;
      if (isText) {
        textContent = (await file.text()).slice(0, 24000);
      } else {
        dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Could not read file"));
          reader.readAsDataURL(file);
        });
      }

      const resp = await fetch("/api/rag/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: mime,
          textContent,
          dataBase64,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        doc?: RagDocument;
        error?: string;
      };
      if (!resp.ok || !data.doc) {
        throw new Error(data.error || "Failed to index document.");
      }
      const next = upsertRagDocument(data.doc);
      setRagDocs(next);
      setRagStatus(
        `Indexed "${data.doc.title}" (${data.doc.chunks.length} chunks${
          data.doc.chunks.some((c) => c.embedding?.length)
            ? ", vector + lexical RAG"
            : ", lexical RAG"
        }).`
      );
    } catch (err) {
      setRagStatus(err instanceof Error ? err.message : "RAG indexing failed.");
    } finally {
      setRagIndexing(false);
    }
  };

  const handleDeleteRagDoc = (id: string) => {
    setRagDocs(removeRagDocument(id));
  };

  const handleSyncMemoryVectors = async () => {
    setRagIndexing(true);
    setRagStatus(null);
    try {
      const count = await embedMemoriesInBackground((updated) =>
        setMemories(updated)
      );
      setRagStatus(
        count > 0
          ? `Generated semantic RAG vectors for ${count} personal memories.`
          : "All personal memories already have semantic vectors."
      );
    } finally {
      setRagIndexing(false);
    }
  };

  const handleClearChatRag = () => {
    clearChatRagEntries();
    setChatRagCount(0);
    setRagStatus("Cleared archived Chat RAG exchanges.");
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
            <Brain className="w-5 h-5 text-[#ff3046]" />
            ULTRON MEMORY &amp; REMINDERS
          </h1>
          <p className="text-xs font-mono text-zinc-400 mt-1">
            Facts, upcoming meetings, and task alerts saved automatically from
            chats &amp; Google Calendar.
          </p>
        </div>
        <span className="px-3 py-1 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 font-mono text-xs text-cyan-200">
          {memories.length} STORED
        </span>
      </div>

      {/* RAG KNOWLEDGE VAULT SECTION */}
      <section
        id="rag-vault"
        className="rounded-2xl border border-[#00e5ff]/35 bg-zinc-950/95 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff] flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Document RAG Knowledge Vault ({ragDocs.length})
            </h2>
            <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
              Upload company Word templates (.docx), Excel leads (.xlsx), PDFs, or Docs. ULTRON chunks &amp; embeds them so future chats &amp; Word exports automatically mirror your exact format and data.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#00e5ff]/45 bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 text-cyan-100 text-[11px] font-mono cursor-pointer shrink-0">
            <Plus className="w-3.5 h-3.5" />
            {ragIndexing ? "Indexing..." : "Upload Doc / Template"}
            <input
              type="file"
              accept=".docx,.xlsx,.xls,.pdf,.pptx,.csv,.txt,.md,.json"
              disabled={ragIndexing}
              onChange={(e) => void handleUploadRagDoc(e)}
              className="hidden"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-black/70 px-3 py-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-3 text-zinc-300">
            <span>
              Chat RAG:{" "}
              <strong className="text-[#00e5ff]">{chatRagCount}</strong> archived turns
            </span>
            <span>·</span>
            <span>
              Memory Vectors:{" "}
              <strong className="text-[#00e5ff]">
                {memories.filter((m) => m.embedding?.length).length}/{memories.length}
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={ragIndexing}
              onClick={() => void handleSyncMemoryVectors()}
              className="px-2.5 py-1 rounded-lg border border-[#00e5ff]/40 bg-[#00e5ff]/10 hover:bg-[#00e5ff]/20 text-cyan-200 text-[10px] cursor-pointer disabled:opacity-50"
            >
              Sync Vectors
            </button>
            {chatRagCount > 0 && (
              <button
                type="button"
                onClick={handleClearChatRag}
                className="px-2.5 py-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:border-[#ff3046]/50 hover:text-red-300 text-zinc-300 text-[10px] cursor-pointer"
              >
                Clear Chat RAG
              </button>
            )}
          </div>
        </div>

        {ragStatus && (
          <div className="text-[11px] font-mono text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-lg px-3 py-2">
            {ragStatus}
          </div>
        )}

        {ragDocs.length === 0 ? (
          <div className="text-xs font-mono text-zinc-500 border border-zinc-900 rounded-xl p-3 text-center">
            No indexed documents yet. Upload a sample Word proposal (.docx) or rate card to enable permanent RAG retrieval.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {ragDocs.map((doc) => (
              <div
                key={doc.id}
                className="rounded-xl border border-zinc-800 bg-black/75 p-3 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-semibold text-zinc-100 truncate">
                    {doc.title}
                  </div>
                  <div className="text-[10px] font-mono text-zinc-400 truncate">
                    {doc.fileName} · {doc.chunks.length} chunks
                    {doc.styleTemplate ? " · Word style saved" : ""}
                  </div>
                  {doc.chunks[0]?.text && (
                    <div className="text-[11px] text-zinc-500 line-clamp-2">
                      {doc.chunks[0].text}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRagDoc(doc.id)}
                  aria-label="Delete indexed document"
                  className="text-zinc-500 hover:text-[#ff3046] p-1 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* REMINDERS & PHONE ALERTS SECTION */}
      <section
        id="reminders"
        className="rounded-2xl border border-[#ff3046]/35 bg-zinc-950/95 p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046] flex items-center gap-2">
              <Bell className="w-4 h-4" />
              Upcoming Meeting &amp; Task Reminders
            </h2>
            <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
              Fires PWA notification + voice alert automatically while app is
              open or running in background tab.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <VoiceGenderToggle />

            <button
              type="button"
              onClick={toggleCallAlerts}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-mono cursor-pointer ${
                remSettings.callAlerts !== false
                  ? "border-[#ff3046]/55 bg-[#ff3046]/15 text-red-200"
                  : "border-zinc-800 bg-black text-zinc-400"
              }`}
            >
              <Phone className="w-3.5 h-3.5" />
              Call Screen: {remSettings.callAlerts !== false ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={toggleSpeakAlerts}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-mono cursor-pointer ${
                remSettings.speakAlerts
                  ? "border-[#00e5ff]/50 bg-[#00e5ff]/15 text-cyan-200"
                  : "border-zinc-800 bg-black text-zinc-400"
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              Auto-Speak: {remSettings.speakAlerts ? "ON" : "OFF"}
            </button>

            {notifPerm !== "granted" ? (
              <button
                type="button"
                onClick={() => void requestNotifPermission()}
                className="px-3 py-1.5 rounded-full bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-[11px] font-mono uppercase cursor-pointer"
              >
                Enable Phone Notifications
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 text-[11px] font-mono">
                Notifications: GRANTED
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleTestAlert()}
              className="px-3 py-1.5 rounded-full border border-zinc-700 hover:border-[#00e5ff]/50 text-zinc-200 text-[11px] font-mono cursor-pointer"
            >
              Test Call &amp; Alert
            </button>

            <button
              type="button"
              onClick={() => void handleTestBackgroundPush()}
              disabled={testingPush}
              className="px-3 py-1.5 rounded-full border border-[#00e5ff]/45 bg-[#00e5ff]/10 hover:bg-[#00e5ff]/20 text-cyan-200 text-[11px] font-mono cursor-pointer disabled:opacity-50"
            >
              {isAndroidApk
                ? "Test Background Call"
                : testingPush
                ? "Sending Push..."
                : "Test Background Push"}
            </button>
          </div>
        </div>

        {/* Cloud Background Push + Real Phone Call Status */}
        <div className="rounded-xl border border-zinc-800/90 bg-black/75 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <Phone className="w-3.5 h-3.5 text-[#00e5ff]" />
              <span className="text-zinc-200">
                Closed-App Push &amp; Real Call (QStash + Web Push + Twilio)
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] border ${
                  isAndroidApk || cloudPushReady
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : vapidConfigured
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                    : "border-zinc-700 bg-zinc-900 text-zinc-400"
                }`}
              >
                {isAndroidApk
                  ? "APK NATIVE ALARM ACTIVE"
                  : cloudPushReady
                  ? "CLOUD PUSH READY"
                  : vapidConfigured
                  ? "NEEDS QSTASH_TOKEN"
                  : "NEEDS VAPID & QSTASH"}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] border ${
                  twilioConfigured
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                }`}
              >
                {twilioConfigured ? "TWILIO READY" : "NEEDS TWILIO KEYS"}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleTwilioCalls}
              className={`px-2.5 py-1 rounded-full border text-[10px] font-mono cursor-pointer ${
                remSettings.twilioCallEnabled
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                  : "border-zinc-800 bg-zinc-950 text-zinc-500"
              }`}
            >
              Auto Real Call: {remSettings.twilioCallEnabled ? "ON" : "OFF"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="tel"
              value={remSettings.phoneNumber || ""}
              onChange={(e) => handlePhoneChange(e.target.value)}
              placeholder="+9198XXXXXXXX (your phone number with country code)"
              className="flex-1 min-w-[220px] bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
            />
            <button
              type="button"
              onClick={() => void handleTestRealPhoneCall()}
              disabled={callingPhone}
              className="px-3 py-1.5 rounded-xl border border-[#00e5ff]/45 bg-[#00e5ff]/10 hover:bg-[#00e5ff]/20 text-cyan-200 text-[11px] font-mono cursor-pointer disabled:opacity-50"
            >
              {callingPhone ? "Calling..." : "Test Real Phone Call"}
            </button>
          </div>

          {callStatus && (
            <p className="text-[11px] font-mono text-cyan-200/90">{callStatus}</p>
          )}
        </div>

        {isAndroidApk && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <Phone className="w-3.5 h-3.5 text-emerald-300" />
                <span className="text-emerald-200">
                  Android APK Native Ringing Call Engine
                </span>
                {apkPerms && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] border ${
                      apkPerms.notifications && apkPerms.exactAlarm
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                    }`}
                  >
                    {apkPerms.notifications && apkPerms.exactAlarm
                      ? "ALARM + RING READY"
                      : "PERMISSIONS NEEDED"}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleGrantApkPerms()}
                  className="px-3 py-1 rounded-full border border-emerald-500/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 text-[10px] font-mono cursor-pointer"
                >
                  Grant Call Permissions
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestNativeApkRing()}
                  className="px-3 py-1 rounded-full border border-[#00e5ff]/50 bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 text-cyan-100 text-[10px] font-mono cursor-pointer"
                >
                  Test Native Ringing Call
                </button>
              </div>
            </div>
            <p className="text-[11px] font-mono text-zinc-400">
              Reminders automatically schedule an exact Android AlarmManager call
              that rings full-screen over lock screen without Twilio.
            </p>

            <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono text-zinc-300">
                Ringtone:
              </span>
              <button
                type="button"
                onClick={() => void handleSetRingMode("phone")}
                className={`px-2.5 py-1 rounded-full border text-[10px] font-mono cursor-pointer ${
                  ringSettings.mode === "phone"
                    ? "border-[#00e5ff]/60 bg-[#00e5ff]/20 text-cyan-100"
                    : "border-zinc-800 bg-black text-zinc-400"
                }`}
              >
                Phone Default
              </button>
              <button
                type="button"
                onClick={() => void handleSetRingMode("ultron")}
                className={`px-2.5 py-1 rounded-full border text-[10px] font-mono cursor-pointer ${
                  ringSettings.mode === "ultron"
                    ? "border-[#00e5ff]/60 bg-[#00e5ff]/20 text-cyan-100"
                    : "border-zinc-800 bg-black text-zinc-400"
                }`}
              >
                ULTRON Cyber Ring
              </button>
              <button
                type="button"
                onClick={() => void handlePickSystemRingtone()}
                className={`px-2.5 py-1 rounded-full border text-[10px] font-mono cursor-pointer ${
                  ringSettings.mode === "custom"
                    ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-100"
                    : "border-zinc-700 bg-black text-zinc-300 hover:border-[#00e5ff]/50"
                }`}
              >
                Pick Phone Ringtone...
              </button>
              <button
                type="button"
                onClick={() => void handlePickCustomAudio()}
                className="px-2.5 py-1 rounded-full border border-zinc-700 bg-black hover:border-[#00e5ff]/50 text-zinc-300 text-[10px] font-mono cursor-pointer"
              >
                Pick Custom MP3/Audio...
              </button>
              {ringSettings.mode === "custom" && ringSettings.customName && (
                <span className="text-[10px] font-mono text-emerald-300">
                  Active: {ringSettings.customName}
                </span>
              )}
            </div>
          </div>
        )}

        <form
          onSubmit={handleAddReminder}
          className="grid grid-cols-1 sm:grid-cols-4 gap-2"
        >
          <input
            type="text"
            value={remTitle}
            onChange={(e) => setRemTitle(e.target.value)}
            placeholder="Task / meeting reminder..."
            className="sm:col-span-2 bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
          />
          <input
            type="datetime-local"
            value={remDue}
            onChange={(e) => setRemDue(e.target.value)}
            className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#00e5ff]/50"
          />
          <div className="flex items-center gap-2">
            <select
              value={remLead}
              onChange={(e) => setRemLead(Number(e.target.value))}
              className="flex-1 bg-black border border-zinc-800 rounded-xl px-2.5 py-2 text-xs text-zinc-200"
            >
              <option value={0}>At time</option>
              <option value={5}>5m before</option>
              <option value={10}>10m before</option>
              <option value={15}>15m before</option>
            </select>
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-cyan-100 text-xs font-mono cursor-pointer"
            >
              Add
            </button>
          </div>
        </form>

        {reminders.length === 0 ? (
          <p className="text-xs font-mono text-zinc-500">
            No scheduled reminders yet. Say &ldquo;10 min baad yaad dilana&rdquo;
            or connect Google Calendar for automatic meeting alerts.
          </p>
        ) : (
          <div className="space-y-2">
            {reminders.map((rem) => (
              <div
                key={rem.id}
                className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                  rem.completed
                    ? "border-zinc-900 bg-black/40 opacity-55"
                    : "border-zinc-800 bg-black/80"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleToggleReminderDone(rem.id)}
                    aria-label="Toggle reminder done"
                    className="mt-0.5 text-zinc-400 hover:text-[#00e5ff] cursor-pointer"
                  >
                    <CheckCircle2
                      className={`w-4 h-4 ${
                        rem.completed ? "text-emerald-400" : ""
                      }`}
                    />
                  </button>
                  <div>
                    <div
                      className={`font-medium ${
                        rem.completed
                          ? "line-through text-zinc-500"
                          : "text-white"
                      }`}
                    >
                      {rem.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-zinc-400 mt-0.5">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#00e5ff]" />
                        {new Date(rem.dueAtIso).toLocaleString()}
                      </span>
                      <span>· {rem.leadMinutes}m lead</span>
                      <span>· [{rem.source}]</span>
                      {rem.notified && (
                        <span className="text-emerald-400">· alerted</span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteReminder(rem.id)}
                  aria-label="Delete reminder"
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-[#ff3046] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Memory Card */}
      <form
        onSubmit={handleAdd}
        className="rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 p-4 space-y-3"
      >
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#00e5ff]">
          Add Memory Manually
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
            className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#00e5ff]/50"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {MEMORY_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="Label (e.g. Target Subscribers)"
            className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
          />
          <input
            type="text"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            placeholder="Value (e.g. Reach 100k by Q4)"
            className="sm:col-span-2 bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Save Memory
          </button>
        </div>
      </form>

      {/* Filter & Search */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
          <Search className="w-4 h-4 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Boss memories..."
            className="flex-1 bg-transparent text-xs text-zinc-100 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory("all")}
            className={`px-3 py-1 rounded-full text-[11px] font-mono border cursor-pointer transition ${
              activeCategory === "all"
                ? "border-[#ff3046] bg-[#ff3046]/20 text-white"
                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
            }`}
          >
            All ({memories.length})
          </button>
          {CATEGORIES.map((cat) => {
            const count = memories.filter((m) => m.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1 rounded-full text-[11px] font-mono border cursor-pointer transition ${
                  activeCategory === cat
                    ? "border-[#00e5ff] bg-[#00e5ff]/15 text-cyan-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                }`}
              >
                {MEMORY_CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Memory List */}
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-zinc-900 bg-zinc-950/70 p-6 text-center text-xs font-mono text-zinc-500">
            No matching memories yet. Chat with Ultron or add one above.
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-zinc-800/90 bg-zinc-950/90 p-3.5 transition hover:border-[#00e5ff]/35"
            >
              {editingId === item.id ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={editCategory}
                      onChange={(e) =>
                        setEditCategory(e.target.value as MemoryCategory)
                      }
                      className="bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {MEMORY_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editKey}
                      onChange={(e) => setEditKey(e.target.value)}
                      className="sm:col-span-2 bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    className="w-full bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="flex items-center gap-1 px-3 py-1 rounded-lg border border-zinc-700 text-xs text-zinc-400 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => saveEdit(item.id)}
                      className="flex items-center gap-1 px-3 py-1 rounded-lg bg-[#00e5ff]/20 border border-[#00e5ff]/50 text-xs text-cyan-200 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase border border-[#ff3046]/40 bg-[#ff3046]/10 text-red-200">
                        {MEMORY_CATEGORY_LABELS[item.category]}
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {item.key}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-500">
                        [{item.source}]
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {item.value}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      aria-label="Edit memory"
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#00e5ff] hover:border-[#00e5ff]/40 transition cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      aria-label="Delete memory"
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#ff3046] hover:border-[#ff3046]/40 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Saved Meeting Logs */}
      {meetings.length > 0 && (
        <section className="pt-4 space-y-3 border-t border-zinc-900">
          <h2 className="font-mono text-xs tracking-[0.2em] uppercase text-[#00e5ff] flex items-center gap-2">
            <FileText className="w-4 h-4" />
            RECENT MEETING ARCHIVE ({meetings.length})
          </h2>
          <div className="space-y-3">
            {meetings.map((mt) => (
              <div
                key={mt.id}
                className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{mt.title}</span>
                  <span className="font-mono text-[10px] text-zinc-500">
                    {new Date(mt.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-zinc-300">{mt.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
