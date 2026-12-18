"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  Brain,
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Navigation,
  Paperclip,
  Pencil,
  Phone,
  Play,
  Radio,
  Send,
  ShieldCheck,
  SkipForward,
  Smartphone,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { DocumentDownloadCard } from "@/components/DocumentDownloadCard";
import { UiDesignPreviewCard } from "@/components/UiDesignPreviewCard";
import { UltronCore, type CoreState } from "@/components/UltronCore";
import { VoiceGenderToggle } from "@/components/VoiceGenderToggle";
import {
  applyMusicTasteMutation,
  createMemoryId,
  loadChatHistory,
  loadMediaHistory,
  loadMeetings,
  loadMemories,
  loadMusicTaste,
  loadPg13Enabled,
  loadVoiceGender,
  loadWakeWord,
  mergeExtractedMemories,
  recordMediaFromDeviceAction,
  saveChatHistory,
  saveMeetings,
  saveMemories,
  savePg13Enabled,
  saveWakeWord,
  selectRelevantMemories,
  upsertReminder,
} from "@/lib/memory";
import {
  abortPcDesktopSequence,
  callNativeContact,
  captureAndroidScreenSnapshot,
  capturePcScreenSnapshot,
  checkPcControlStatus,
  consumePendingNativeBgCommand,
  consumePendingNativeBgHistory,
  consumePendingNativeLaunchAction,
  executeDeviceAction,
  getNativeBackgroundListenActive,
  getNativePermissionStatus,
  getNativeRidingModeStatus,
  hasNativeOverlayPermission,
  isAndroidApkRuntime,
  openAndroidAccessibilitySettings,
  openNativeOverlaySettings,
  pauseNativeBackgroundListen,
  requestNativeRidingPermissions,
  resumeNativeBackgroundListen,
  setNativeRidingMode,
  startGoogleOAuthLogin,
  startNativeBackgroundListen,
  stopNativeBackgroundListen,
  type PcControlStatus,
} from "@/lib/native-bridge";
import { syncReminderToCloud } from "@/lib/push-client";
import { sanitizePg13Text } from "@/lib/pg13";
import {
  buildChatRagPayloadForQuery,
  buildRagPayloadForQuery,
  embedChatTurnsAndSave,
  embedMemoriesInBackground,
  loadChatRagEntries,
  loadRagVault,
  upsertRagDocument,
} from "@/lib/rag-store";
import {
  getNetworkQuality,
  tryBuildOfflineDeviceCommand,
} from "@/lib/offline-commands";
import type {
  ActiveWebSession,
  AttachmentKind,
  CalendarDraft,
  ChatAttachment,
  ChatMessage,
  DeviceActionSpec,
  DocumentDraftSpec,
  DocxStyleTemplate,
  GroundingSource,
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
  MusicTasteMutation,
  NativeAppOption,
  NativeContactOption,
  NativeSimOption,
  PendingNativeChoice,
  ReminderItem,
  UiDesignSpec,
} from "@/lib/types";
import {
  getSpeechRecognitionCtor,
  isMicPermissionDenied,
  isMobileBrowser,
  markMicBoostUnsupported,
  parseInterruptPhrase,
  parseWakePhrase,
  playHudChime,
  releaseSharedMicBoost,
  speakWithElevenLabs,
  startBackgroundKeepAlive,
  startRecognitionWithBoost,
  stopBackgroundKeepAlive,
  stopSpeaking,
  type SpeechRecognitionInstance,
} from "@/lib/voice";

type SpeechLang = "en-IN" | "en-US" | "hi-IN";

export default function UltronHomePage() {
  const [coreState, setCoreState] = useState<CoreState>("idle");
  const [audioLevel, setAudioLevel] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [textInput, setTextInput] = useState("");
  const [liveTranscript, setLiveTranscript] = useState("");
  const [wakeHeardPreview, setWakeHeardPreview] = useState("");
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(true);
  const [followUpEnabled, setFollowUpEnabled] = useState(true);
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const [androidRuntime, setAndroidRuntime] = useState(false);
  const [pcCtrlStatus, setPcCtrlStatus] = useState<PcControlStatus>({
    available: false,
    mode: "unavailable",
  });
  const pcCtrlStatusRef = useRef<PcControlStatus>({
    available: false,
    mode: "unavailable",
  });
  const [screenWatchEnabled, setScreenWatchEnabled] = useState(false);
  const screenWatchRef = useRef(false);
  const [pcSetupOpen, setPcSetupOpen] = useState(false);
  const [bgListenActive, setBgListenActive] = useState(false);
  const [bgOverlayGranted, setBgOverlayGranted] = useState(true);
  const [androidAccessGranted, setAndroidAccessGranted] = useState(true);
  const [ridingModeActive, setRidingModeActive] = useState(false);
  const [ridingPermsReady, setRidingPermsReady] = useState(true);
  const ridingModeRef = useRef(false);
  const [pg13Enabled, setPg13Enabled] = useState(true);
  const pg13EnabledRef = useRef(true);
  const [wakeWord, setWakeWord] = useState("Ultron");
  const wakeWordRef = useRef("Ultron");
  const [wakeEditorOpen, setWakeEditorOpen] = useState(false);
  const [wakeDraft, setWakeDraft] = useState("Ultron");
  const [pendingAttachments, setPendingAttachments] = useState<
    ChatAttachment[]
  >([]);
  const [vaultDocCount, setVaultDocCount] = useState(0);
  const [chatRagCount, setChatRagCount] = useState(0);
  const [indexingAttId, setIndexingAttId] = useState<string | null>(null);
  const [savedVaultAttIds, setSavedVaultAttIds] = useState<string[]>([]);
  const [speechLang, setSpeechLang] = useState<SpeechLang>("en-IN");
  const [speechSupported, setSpeechSupported] = useState(true);
  const [secureContextOk, setSecureContextOk] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [activeWebSession, setActiveWebSession] =
    useState<ActiveWebSession | null>(null);
  const activeWebSessionRef = useRef<ActiveWebSession | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Meeting mode state
  const [meetingActive, setMeetingActive] = useState(false);
  const [meetingTitleHint, setMeetingTitleHint] = useState("");
  const [meetingTranscript, setMeetingTranscript] = useState("");
  const [meetingInterim, setMeetingInterim] = useState("");
  const [meetingSeconds, setMeetingSeconds] = useState(0);
  const [meetingProcessing, setMeetingProcessing] = useState(false);
  const [latestMeeting, setLatestMeeting] = useState<MeetingSummary | null>(
    null
  );

  const activeRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const wakeRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const meetingRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const activeMicCleanupRef = useRef<(() => void) | null>(null);
  const wakeMicCleanupRef = useRef<(() => void) | null>(null);
  const meetingActiveRef = useRef(false);
  const wakeActiveRef = useRef(true);
  const followUpRef = useRef(true);
  const lastInputWasVoiceRef = useRef(false);
  const callModalOpenRef = useRef(false);
  const busyRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const spokenTextRef = useRef("");
  const chatAbortRef = useRef<AbortController | null>(null);
  const speechInterruptedRef = useRef(false);
  const bgPausedForUiRef = useRef(false);
  const pendingNativeChoiceRef = useRef<PendingNativeChoice | null>(null);
  const pendingFollowUpInputRef = useRef(false);
  const latestFileContextRef = useRef<string>("");
  const latestDocStyleTemplateRef = useRef<DocxStyleTemplate | undefined>(undefined);
  const sendMessageRef = useRef<
    (
      text: string,
      fromVoice?: boolean,
      attachmentsOverride?: ChatAttachment[],
      audioOverride?: { audioBase64: string; audioMimeType: string }
    ) => Promise<void>
  >(async () => {});
  const audioFallbackStopRef = useRef<(() => void) | null>(null);
  const startActiveMicRef = useRef<
    (onFinalCaptured?: (text: string) => void, isFollowUp?: boolean) => void
  >(() => {});

  useEffect(() => {
    let removeVisListener: (() => void) | null = null;
    let backfillTimer: ReturnType<typeof setTimeout> | null = null;
    queueMicrotask(() => {
      const initialHistory = loadChatHistory();
      const initialMems = loadMemories();
      setMessages(initialHistory);
      setMemories(initialMems);
      setVaultDocCount(loadRagVault().length);
      setChatRagCount(loadChatRagEntries().length);
      backfillTimer = setTimeout(() => {
        // Backfill missing vector embeddings for existing memories and past chat turns
        const unembeddedMems = loadMemories().filter(
          (m) => !Array.isArray(m.embedding) || m.embedding.length === 0
        );
        if (unembeddedMems.length > 0) {
          void embedMemoriesInBackground((updatedMems) => {
            setMemories(updatedMems);
          });
        }
        const storedChat = loadChatHistory();
        const existingRag = loadChatRagEntries();
        if (storedChat.length >= 2 && existingRag.length === 0) {
          const pairs: Array<{
            userText: string;
            assistantText: string;
            createdAtIso?: string;
          }> = [];
          for (let i = 0; i < storedChat.length - 1; i++) {
            if (
              storedChat[i].role === "user" &&
              storedChat[i + 1].role === "assistant"
            ) {
              pairs.push({
                userText: storedChat[i].text,
                assistantText: storedChat[i + 1].text,
                createdAtIso: storedChat[i + 1].timestamp,
              });
            }
          }
          if (pairs.length > 0) {
            void embedChatTurnsAndSave(pairs.slice(-16), (cnt) => {
              setChatRagCount(cnt);
            });
          }
        }
      }, 2500);
      const savedPg13 = loadPg13Enabled();
      setPg13Enabled(savedPg13);
      pg13EnabledRef.current = savedPg13;
      const savedWake = loadWakeWord();
      setWakeWord(savedWake);
      wakeWordRef.current = savedWake;
      setWakeDraft(savedWake);
      const hasSpeech = Boolean(getSpeechRecognitionCtor());
      const isSecure =
        typeof window === "undefined" ? true : Boolean(window.isSecureContext);
      setSpeechSupported(hasSpeech);
      setSecureContextOk(isSecure);
      const isApk = isAndroidApkRuntime();
      setAndroidRuntime(isApk);
      if (!isApk) {
        void checkPcControlStatus().then((st) => {
          pcCtrlStatusRef.current = st;
          setPcCtrlStatus(st);
        });
      }
      if (!isSecure || isApk || isMobileBrowser()) {
        // Prevent mobile WebView/Chrome from repeatedly chiming the system mic beep on startup
        setWakeWordEnabled(false);
      }
      if (isApk) {
        const syncBgState = async () => {
          const [active, overlayOk, ridingSt, permSt, bgLogs] = await Promise.all([
            getNativeBackgroundListenActive(),
            hasNativeOverlayPermission(),
            getNativeRidingModeStatus(),
            getNativePermissionStatus(),
            consumePendingNativeBgHistory(),
          ]);
          setBgListenActive(active);
          if (active) setWakeWordEnabled(false);
          setBgOverlayGranted(overlayOk);
          if (typeof permSt?.accessibility === "boolean") {
            setAndroidAccessGranted(permSt.accessibility);
          }
          if (ridingSt) {
            setRidingModeActive(Boolean(ridingSt.active));
            ridingModeRef.current = Boolean(ridingSt.active);
            setRidingPermsReady(ridingSt.ridingReady !== false);
          }
          if (bgLogs.length > 0) {
            const addedMsgs: ChatMessage[] = [];
            for (const item of bgLogs) {
              const tsIso = item.timestamp
                ? new Date(item.timestamp).toISOString()
                : new Date().toISOString();
              if (item.userText) {
                addedMsgs.push({
                  id: createMemoryId(),
                  role: "user",
                  text: item.userText,
                  timestamp: tsIso,
                });
              }
              if (item.replyText) {
                addedMsgs.push({
                  id: createMemoryId(),
                  role: "assistant",
                  text: item.replyText,
                  timestamp: tsIso,
                  deviceAction: item.deviceAction || null,
                  reminderAction: item.reminderAction || null,
                });
              }
              if (item.reminderAction) {
                upsertReminder(item.reminderAction);
              }
              if (item.deviceAction) {
                recordMediaFromDeviceAction(
                  item.deviceAction,
                  item.deviceAction.url || ""
                );
              }
            }
            if (addedMsgs.length > 0) {
              const bgTurns = bgLogs
                .filter((l) => l.userText && l.replyText)
                .map((l) => ({
                  userText: l.userText!,
                  assistantText: l.replyText!,
                  createdAtIso: l.timestamp
                    ? new Date(l.timestamp).toISOString()
                    : new Date().toISOString(),
                }));
              if (bgTurns.length > 0) {
                void embedChatTurnsAndSave(bgTurns, (cnt) => {
                  setChatRagCount(cnt);
                });
              }
              setMessages((prev) => {
                const next = [...prev, ...addedMsgs];
                saveChatHistory(next);
                return next;
              });
            }
          }
        };
        void syncBgState();
        const onVisChange = () => {
          if (document.visibilityState === "visible") {
            void syncBgState();
          } else if (
            document.visibilityState === "hidden" &&
            bgPausedForUiRef.current &&
            !meetingActiveRef.current
          ) {
            bgPausedForUiRef.current = false;
            void resumeNativeBackgroundListen();
          }
        };
        document.addEventListener("visibilitychange", onVisChange);
        removeVisListener = () =>
          document.removeEventListener("visibilitychange", onVisChange);
        void consumePendingNativeBgCommand().then((cmd) => {
          if (cmd === null) return;
          if (cmd.trim()) {
            setTimeout(() => {
              void sendMessageRef.current(cmd.trim(), true);
            }, 350);
          } else {
            setTimeout(() => {
              startActiveMicRef.current();
            }, 350);
          }
        });
        void consumePendingNativeLaunchAction().then((action) => {
          if (action === "quick_listen") {
            setTimeout(() => {
              if (!busyRef.current) startActiveMicRef.current();
            }, 350);
          }
        });
      }
    });
    const onBgVoiceCommand = (ev: Event) => {
      const custom = ev as CustomEvent<{ command?: string }>;
      if (!custom.detail) return;
      const cmd = custom.detail.command?.trim() || "";
      if (cmd) {
        void sendMessageRef.current(cmd, true);
      } else if (!busyRef.current) {
        startActiveMicRef.current();
      }
    };
    const onQuickListen = () => {
      if (!busyRef.current) {
        startActiveMicRef.current();
      }
    };
    window.addEventListener("ultron-bg-voice-command", onBgVoiceCommand);
    window.addEventListener("ultron-quick-listen", onQuickListen);
    if (
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("quickListen") === "1"
    ) {
      setTimeout(() => {
        if (!busyRef.current) startActiveMicRef.current();
      }, 450);
    }
    const onReminderFired = (ev: Event) => {
      const custom = ev as CustomEvent<{
        item: ReminderItem;
        spokenText: string;
      }>;
      if (!custom.detail?.spokenText) return;
      const alertMsg: ChatMessage = {
        id: createMemoryId(),
        role: "assistant",
        text: custom.detail.spokenText,
        timestamp: new Date().toISOString(),
        reminderAction: custom.detail.item,
      };
      setMessages((prev) => {
        const next = [...prev, alertMsg];
        saveChatHistory(next);
        return next;
      });
    };

    const onCallActive = (ev: Event) => {
      const custom = ev as CustomEvent<{ active?: boolean }>;
      const active = Boolean(custom.detail?.active);
      callModalOpenRef.current = active;
      setCallModalOpen(active);
      if (active) {
        stopSpeaking();
        activeRecRef.current?.abort();
      }
    };

    const onKeyDownGlobal = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && pcCtrlStatusRef.current.mode === "local_agent") {
        void abortPcDesktopSequence();
      }
    };

    window.addEventListener("ultron-reminder-fired", onReminderFired);
    window.addEventListener("ultron-call-active", onCallActive);
    window.addEventListener("keydown", onKeyDownGlobal);
    return () => {
      if (backfillTimer) clearTimeout(backfillTimer);
      removeVisListener?.();
      window.removeEventListener("ultron-bg-voice-command", onBgVoiceCommand);
      window.removeEventListener("ultron-quick-listen", onQuickListen);
      window.removeEventListener("ultron-reminder-fired", onReminderFired);
      window.removeEventListener("ultron-call-active", onCallActive);
      window.removeEventListener("keydown", onKeyDownGlobal);
      stopSpeaking();
      activeRecRef.current?.abort();
      activeMicCleanupRef.current?.();
      activeMicCleanupRef.current = null;
      wakeRecRef.current?.abort();
      wakeMicCleanupRef.current?.();
      wakeMicCleanupRef.current = null;
      meetingRecRef.current?.abort();
      releaseSharedMicBoost();
      stopBackgroundKeepAlive();
    };
  }, []);

  useEffect(() => {
    meetingActiveRef.current = meetingActive;
  }, [meetingActive]);

  useEffect(() => {
    isSpeakingRef.current = coreState === "speaking";
  }, [coreState]);

  useEffect(() => {
    wakeActiveRef.current = wakeWordEnabled;
    if (!wakeWordEnabled) {
      releaseSharedMicBoost();
      stopBackgroundKeepAlive();
    }
  }, [wakeWordEnabled]);

  useEffect(() => {
    followUpRef.current = followUpEnabled;
  }, [followUpEnabled]);

  useEffect(() => {
    if (!keepAwake || typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }

    let sentinel: WakeLockSentinel | null = null;
    let released = false;

    const requestLock = async () => {
      if (released || document.visibilityState !== "visible") return;
      try {
        sentinel = await navigator.wakeLock.request("screen");
      } catch {
        // Ignore if battery saver / unsupported
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void requestLock();
      }
    };

    void requestLock();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisibility);
      sentinel?.release().catch(() => {});
    };
  }, [keepAwake]);

  useEffect(() => {
    if (!meetingActive) return;
    const timer = setInterval(() => {
      setMeetingSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [meetingActive]);

  const stopWakeListener = useCallback((): boolean => {
    let wasActive = false;
    if (wakeRecRef.current) {
      wasActive = true;
      wakeRecRef.current.onend = null;
      wakeRecRef.current.abort();
      wakeRecRef.current = null;
    }
    if (wakeMicCleanupRef.current) {
      wakeMicCleanupRef.current();
      wakeMicCleanupRef.current = null;
    }
    return wasActive;
  }, []);

  const interruptSpeechAndListen = useCallback(
    (openMicAfter = true) => {
      speechInterruptedRef.current = true;
      spokenTextRef.current = "";
      stopSpeaking();
      setAudioLevel(0);

      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
        busyRef.current = false;
      }

      if (openMicAfter && !meetingActiveRef.current) {
        startActiveMicRef.current();
      } else {
        setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
      }
    },
    []
  );

  const speakReply = useCallback(
    async (text: string, ttsText?: string) => {
      if (!voiceEnabled) return;
      speechInterruptedRef.current = false;
      spokenTextRef.current = `${text} ${ttsText || ""}`.trim();
      isSpeakingRef.current = true;
      setCoreState("speaking");
      await speakWithElevenLabs(text, {
        ttsText,
        onStart: () => {
          isSpeakingRef.current = true;
          setCoreState("speaking");
        },
        onLevel: (lvl) => setAudioLevel(lvl),
        onError: (err) => {
          setStatusError(`Voice output note: ${err}`);
        },
        onEnd: () => {
          isSpeakingRef.current = false;
          spokenTextRef.current = "";
          setAudioLevel(0);
          if (speechInterruptedRef.current) {
            return;
          }
          const wantFollowUpMic = pendingFollowUpInputRef.current;
          pendingFollowUpInputRef.current = false;
          const canListenHere =
            typeof document === "undefined" ||
            document.visibilityState === "visible";
          if (
            canListenHere &&
            ((lastInputWasVoiceRef.current && followUpRef.current) ||
              wantFollowUpMic) &&
            !meetingActiveRef.current &&
            !callModalOpenRef.current &&
            Boolean(getSpeechRecognitionCtor())
          ) {
            setCoreState("listening");
            setTimeout(() => {
              if (!meetingActiveRef.current && !callModalOpenRef.current && !busyRef.current) {
                startActiveMicRef.current(undefined, true);
              }
            }, isMobileBrowser() ? 240 : 120);
            return;
          }
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        },
      });
      isSpeakingRef.current = false;
      spokenTextRef.current = "";
    },
    [voiceEnabled]
  );

  const handleSelectNativeChoice = useCallback(
    async (
      choice: PendingNativeChoice,
      picked: {
        sim?: NativeSimOption;
        app?: NativeAppOption;
        contact?: NativeContactOption;
      },
      userEchoText?: string
    ) => {
      if (busyRef.current) return;
      pendingNativeChoiceRef.current = null;
      busyRef.current = true;
      setCoreState("thinking");
      stopSpeaking();
      stopWakeListener();

      const labelText =
        picked.sim?.label ||
        picked.app?.label ||
        picked.contact?.displayName ||
        "Selection";
      const userMsg: ChatMessage = {
        id: createMemoryId(),
        role: "user",
        text: userEchoText || labelText,
        timestamp: new Date().toISOString(),
      };

      let replyText = "";
      let spawnedAction: DeviceActionSpec | null = null;
      let chainedChoice: PendingNativeChoice | null = null;

      try {
        if (choice.kind === "contact_confirm" && picked.contact) {
          const pickedName = picked.contact.displayName;
          const res = await callNativeContact(pickedName, {
            phoneNumber: picked.contact.phoneNumber,
            simHint: choice.simHint,
          });
          if (res?.needsChoice && res.simOptions && res.simOptions.length >= 2) {
            const simList = res.simOptions.map((s) => s.label).join(" ya ");
            chainedChoice = {
              kind: "sim",
              contactName: pickedName,
              phoneNumber: picked.contact.phoneNumber,
              simOptions: res.simOptions,
              promptText: `Do SIM hain Boss: ${simList} — ${pickedName} ko kis SIM se call karu?`,
            };
            pendingNativeChoiceRef.current = chainedChoice;
            replyText = chainedChoice.promptText;
          } else {
            replyText = `${pickedName} ko call laga rahi hoon, Boss!`;
            spawnedAction = {
              actionType: "call_contact",
              targetName: pickedName,
              contactQuery: pickedName,
            };
          }
        } else if (choice.kind === "sim" && picked.sim) {
          const cName = choice.contactName || "Contact";
          await callNativeContact(cName, {
            simSlot: picked.sim.slotIndex,
            simHint: picked.sim.label,
            phoneNumber: choice.phoneNumber,
          });
          replyText = `${picked.sim.label} se ${cName} ko call laga rahi hoon, Boss!`;
          spawnedAction = {
            actionType: "call_contact",
            targetName: cName,
            contactQuery: cName,
            simSlot: picked.sim.slotIndex,
            simHint: picked.sim.label,
          };
        } else if (choice.kind === "app" && picked.app) {
          await executeDeviceAction({
            actionType: "open_app",
            targetName: picked.app.label,
            appHint: picked.app.label,
            url: choice.fallbackUrl,
            selectedPackage: picked.app.packageName,
            userSerial: picked.app.userSerial,
          });
          replyText = `${picked.app.label} open kar rahi hoon, Boss!`;
          spawnedAction = {
            actionType: "open_app",
            targetName: picked.app.label,
            appHint: picked.app.label,
            selectedPackage: picked.app.packageName,
            userSerial: picked.app.userSerial,
          };
        }
      } catch {
        replyText = `${labelText} execute karte waqt error aa gaya, Boss.`;
      }

      const assistantMsg: ChatMessage = {
        id: createMemoryId(),
        role: "assistant",
        text: replyText || `${labelText} done, Boss!`,
        timestamp: new Date().toISOString(),
        deviceAction: spawnedAction,
        nativeChoice: chainedChoice,
      };

      setMessages((prev) => {
        const updated = [...prev, userMsg, assistantMsg];
        saveChatHistory(updated);
        return updated;
      });
      busyRef.current = false;
      pendingFollowUpInputRef.current = Boolean(chainedChoice);

      if (voiceEnabled && assistantMsg.text) {
        await speakReply(assistantMsg.text);
      } else {
        pendingFollowUpInputRef.current = false;
        setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
      }
    },
    [speakReply, stopWakeListener, voiceEnabled]
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      fromVoice = false,
      attachmentsOverride?: ChatAttachment[],
      audioOverride?: { audioBase64: string; audioMimeType: string }
    ) => {
      const clean = rawText.trim();
      const attachmentsToSend = attachmentsOverride ?? pendingAttachments;
      const hasVoiceAudio = Boolean(audioOverride?.audioBase64);
      if ((!clean && !hasVoiceAudio && attachmentsToSend.length === 0) || busyRef.current) return;

      const safeClean = pg13EnabledRef.current ? sanitizePg13Text(clean) : clean;
      const displayText =
        safeClean ||
        (hasVoiceAudio
          ? "Voice command..."
          : `[Attached ${attachmentsToSend.length} file${attachmentsToSend.length > 1 ? "s" : ""}]`);

      // Intercept replies when waiting on Dual-SIM or Dual-App selection
      const activeChoice = pendingNativeChoiceRef.current;
      if (activeChoice && attachmentsToSend.length === 0 && safeClean) {
        const lower = safeClean.toLowerCase();
        if (
          /\b(cancel|rehne\s*do|mat\s*karo|chhodo|chhod|nahi|nope|na|no)\b/i.test(lower)
        ) {
          pendingNativeChoiceRef.current = null;
          lastInputWasVoiceRef.current = fromVoice;
          const userMsg: ChatMessage = {
            id: createMemoryId(),
            role: "user",
            text: displayText,
            timestamp: new Date().toISOString(),
          };
          const replyMsg: ChatMessage = {
            id: createMemoryId(),
            role: "assistant",
            text: "Theek hai Boss, cancel kar diya.",
            timestamp: new Date().toISOString(),
          };
          setMessages((prev) => {
            const updated = [...prev, userMsg, replyMsg];
            saveChatHistory(updated);
            return updated;
          });
          if (voiceEnabled) {
            await speakReply(replyMsg.text);
          }
          return;
        }

        if (
          activeChoice.kind === "contact_confirm" &&
          activeChoice.contactOptions?.length
        ) {
          let pickedContact: NativeContactOption | undefined;
          if (
            /\b(haan|hanji|ha|yes|yeah|yep|yup|ok|okay|theek\s*hai|kar\s*do|kardo|lagao|laga\s*do|dial|1|first|pehla|pehli|one|ek|yahi|wohi|wahi|same)\b/i.test(
              lower
            )
          ) {
            pickedContact = activeChoice.contactOptions[0];
          } else if (
            activeChoice.contactOptions.length >= 2 &&
            /\b(2|two|do|second|2nd|dusra|dusri|doosra|doosri)\b/i.test(lower)
          ) {
            pickedContact = activeChoice.contactOptions[1];
          } else if (
            activeChoice.contactOptions.length >= 3 &&
            /\b(3|three|teen|third|3rd|tisra|tisri|teesra|teesri)\b/i.test(lower)
          ) {
            pickedContact = activeChoice.contactOptions[2];
          } else {
            pickedContact = activeChoice.contactOptions.find((c) => {
              const nameL = c.displayName.toLowerCase();
              return lower
                .split(/\s+/)
                .some((w) => w.length >= 3 && nameL.includes(w));
            });
          }
          if (pickedContact) {
            lastInputWasVoiceRef.current = fromVoice;
            await handleSelectNativeChoice(
              activeChoice,
              { contact: pickedContact },
              displayText
            );
            return;
          }
        } else if (activeChoice.kind === "sim" && activeChoice.simOptions?.length) {
          let matchedSim: NativeSimOption | undefined;
          if (
            /\b(1|one|ek|first|1st|pehla|pehli|sim\s*1|sim1)\b/i.test(lower)
          ) {
            matchedSim =
              activeChoice.simOptions.find((s) => s.slotIndex === 1) ||
              activeChoice.simOptions[0];
          } else if (
            /\b(2|two|do|second|2nd|dusra|dusri|doosra|doosri|sim\s*2|sim2)\b/i.test(
              lower
            )
          ) {
            matchedSim =
              activeChoice.simOptions.find((s) => s.slotIndex === 2) ||
              activeChoice.simOptions[1];
          } else {
            matchedSim = activeChoice.simOptions.find((s) => {
              const hay = `${s.carrierName || ""} ${s.label}`.toLowerCase();
              return lower
                .split(/\s+/)
                .some((w) => w.length >= 2 && hay.includes(w));
            });
          }
          if (matchedSim) {
            lastInputWasVoiceRef.current = fromVoice;
            await handleSelectNativeChoice(
              activeChoice,
              { sim: matchedSim },
              displayText
            );
            return;
          }
        } else if (
          activeChoice.kind === "app" &&
          activeChoice.appOptions?.length
        ) {
          let matchedApp: NativeAppOption | undefined;
          if (
            /\b(2|two|do|second|2nd|dusra|dusri|doosra|doosri|dual|clone|cloned|parallel|work)\b/i.test(
              lower
            )
          ) {
            matchedApp =
              activeChoice.appOptions.find(
                (a) =>
                  a.isClonedProfile ||
                  /\b(dual|business|lite|clone)\b/i.test(a.label)
              ) || activeChoice.appOptions[1];
          } else if (
            /\b(1|one|ek|first|1st|pehla|pehli|main|original|primary|normal)\b/i.test(
              lower
            )
          ) {
            matchedApp =
              activeChoice.appOptions.find((a) => !a.isClonedProfile) ||
              activeChoice.appOptions[0];
          } else {
            matchedApp = activeChoice.appOptions.find((a) => {
              const lbl = a.label.toLowerCase();
              return lower
                .split(/\s+/)
                .some((w) => w.length >= 3 && lbl.includes(w));
            });
          }
          if (matchedApp) {
            lastInputWasVoiceRef.current = fromVoice;
            await handleSelectNativeChoice(
              activeChoice,
              { app: matchedApp },
              displayText
            );
            return;
          }
        }
        // Clear stale prompt if Boss moved on to another command
        pendingNativeChoiceRef.current = null;
      }

      lastInputWasVoiceRef.current = fromVoice;
      busyRef.current = true;
      setStatusError(null);
      speechInterruptedRef.current = true;
      spokenTextRef.current = "";
      stopSpeaking();
      stopWakeListener();
      setCoreState("thinking");
      setLiveTranscript("");
      if (!attachmentsOverride && attachmentsToSend.length > 0) {
        setPendingAttachments([]);
      }

      const userMsg: ChatMessage = {
        id: createMemoryId(),
        role: "user",
        text: displayText,
        timestamp: new Date().toISOString(),
        attachments:
          attachmentsToSend.length > 0
            ? attachmentsToSend.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                kind: a.kind,
              }))
            : undefined,
      };

      const assistantId = createMemoryId();
      const placeholderAssistant: ChatMessage = {
        id: assistantId,
        role: "assistant",
        text: "...",
        timestamp: new Date().toISOString(),
      };

      const historyWithUser = [...messages, userMsg];
      setMessages([...historyWithUser, placeholderAssistant]);
      saveChatHistory(historyWithUser);

      const netStatus = getNetworkQuality();

      const runOfflineFallback = async (reasonLabel: string): Promise<boolean> => {
        if (attachmentsToSend.length > 0) return false;
        const offlineCmd = tryBuildOfflineDeviceCommand(safeClean);
        if (!offlineCmd) {
          if (netStatus.offline || reasonLabel === "timeout" || reasonLabel === "network") {
            const offMsg: ChatMessage = {
              id: assistantId,
              role: "assistant",
              text: "Network offline/weak hai Boss — Call, Open App, Media (next/pause) aur Riding Mode bina net ke chalenge; baaki sawaal network aate hi poochein.",
              timestamp: new Date().toISOString(),
            };
            const upd = [...historyWithUser, offMsg];
            setMessages(upd);
            saveChatHistory(upd);
            busyRef.current = false;
            if (voiceEnabled) {
              await speakReply(offMsg.text);
            } else {
              setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
            }
            return true;
          }
          return false;
        }

        let finalAction: DeviceActionSpec | null = offlineCmd.action;
        let replyText = offlineCmd.reply;
        let pendingChoice: PendingNativeChoice | null = null;

        if (offlineCmd.action.actionType === "riding_mode") {
          const enable = offlineCmd.action.ridingModeAction !== "deactivate";
          setRidingModeActive(enable);
          ridingModeRef.current = enable;
        }
        if (androidRuntime) {
          const execRes = await executeDeviceAction(offlineCmd.action);
          if (execRes.pendingChoice) {
            pendingChoice = execRes.pendingChoice;
            pendingNativeChoiceRef.current = execRes.pendingChoice;
            replyText = execRes.pendingChoice.promptText;
            finalAction = null;
          }
        }

        const offMsg: ChatMessage = {
          id: assistantId,
          role: "assistant",
          text: replyText,
          timestamp: new Date().toISOString(),
          deviceAction: finalAction,
          nativeChoice: pendingChoice,
        };
        const upd = [...historyWithUser, offMsg];
        setMessages(upd);
        saveChatHistory(upd);
        busyRef.current = false;
        if (voiceEnabled && offMsg.text) {
          await speakReply(offMsg.text);
        } else {
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
        return true;
      };

      // Completely offline -> don't stall on dead TCP socket, run offline device command directly
      if (netStatus.offline) {
        const handled = await runOfflineFallback("offline");
        if (handled) return;
      }

      let requestTimedOut = false;
      let chatTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

      try {
        const currentMemories = loadMemories();
        const relevantMemories = selectRelevantMemories(
          currentMemories,
          displayText,
          32
        );
        const timeZone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

        const chatController = new AbortController();
        chatAbortRef.current = chatController;
        const headerTimeoutMs = netStatus.weak ? 10000 : 28000;
        chatTimeoutTimer = setTimeout(() => {
          requestTimedOut = true;
          chatController.abort();
        }, headerTimeoutMs);

        const isFreshDatasetTurn =
          attachmentsToSend.length > 0 ||
          (clean.length > 380 &&
            !/\b(excel|sheet|csv|uploaded\s*file|pichl[aei]\s*(?:file|leads?|list)|puran[aei]|pehle\s*wal[aei]|merge|combine)\b/i.test(
              clean
            ));

        if (isFreshDatasetTurn) {
          latestFileContextRef.current = "";
          latestDocStyleTemplateRef.current = undefined;
          if (typeof window !== "undefined") {
            window.localStorage.removeItem("ultron_latest_file_context_v1");
            window.localStorage.removeItem("ultron_latest_doc_style_v1");
          }
        }

        let persistedFileCtx: string | undefined = latestFileContextRef.current || undefined;
        if (!persistedFileCtx && !isFreshDatasetTurn && typeof window !== "undefined") {
          const rawStored = window.localStorage.getItem("ultron_latest_file_context_v1");
          if (rawStored) {
            try {
              const parsed = JSON.parse(rawStored) as {
                text?: string;
                savedAtMs?: number;
              };
              if (
                parsed?.text &&
                parsed.savedAtMs &&
                Date.now() - parsed.savedAtMs < 20 * 60 * 1000
              ) {
                persistedFileCtx = parsed.text;
              } else {
                window.localStorage.removeItem("ultron_latest_file_context_v1");
              }
            } catch {
              window.localStorage.removeItem("ultron_latest_file_context_v1");
            }
          }
        }

        let persistedStyleTemplate: DocxStyleTemplate | undefined =
          latestDocStyleTemplateRef.current;
        if (!persistedStyleTemplate && !isFreshDatasetTurn && typeof window !== "undefined") {
          const rawSt = window.localStorage.getItem("ultron_latest_doc_style_v1");
          if (rawSt) {
            try {
              persistedStyleTemplate = JSON.parse(rawSt) as DocxStyleTemplate;
            } catch {
              window.localStorage.removeItem("ultron_latest_doc_style_v1");
            }
          }
        }
        const ragDocsPayload = buildRagPayloadForQuery(displayText);
        const recentUserTexts = new Set(
          historyWithUser
            .slice(-8)
            .filter((m) => m.role === "user")
            .map((m) => m.text.trim().toLowerCase().slice(0, 120))
        );
        const chatRagPayload = isFreshDatasetTurn
          ? []
          : buildChatRagPayloadForQuery(displayText, recentUserTexts);

        const wantsScreenLook =
          !androidRuntime &&
          !isFreshDatasetTurn &&
          pcCtrlStatusRef.current.available &&
          pcCtrlStatusRef.current.mode === "local_agent" &&
          (screenWatchRef.current ||
            !/\b(word\s*file|docx|pdf|ppt|pptx|excel|proposal|outreach|search\s*console|instagram\s*analytics|youtube\s*analytics)\b/i.test(
              clean
            ));
        const pcScreenSnapshot = wantsScreenLook
          ? await capturePcScreenSnapshot()
          : null;
        const wantsAndroidScreenLook =
          androidRuntime &&
          !isFreshDatasetTurn;
        const wantsAndroidImage =
          wantsAndroidScreenLook &&
          /\b(screen|dekh|padh|read|click|dabao|daba|tap|type|likh|likho|send|bhej|bhejo|chat|message|msg|1st|first|2nd|second|3rd|third|pehli|pehla|dusri|dusra|video|reel|comment|like|subscribe|kya\s*likha|kya\s*khula|scroll|swipe|button|chala|play)\b/i.test(
            clean
          );
        const androidScreenSnapshot = wantsAndroidScreenLook
          ? await captureAndroidScreenSnapshot(wantsAndroidImage)
          : null;

        const resp = await fetch("/api/chat?stream=1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: chatController.signal,
          body: JSON.stringify({
            message: clean,
            ...(audioOverride?.audioBase64
              ? {
                  audioBase64: audioOverride.audioBase64,
                  audioMimeType: audioOverride.audioMimeType,
                  wakeWord: wakeWordRef.current,
                }
              : {}),
            attachments: attachmentsToSend.map(
              ({ id, name, mimeType, sizeBytes, kind, dataBase64, textContent }) => ({
                id,
                name,
                mimeType,
                sizeBytes,
                kind,
                dataBase64,
                textContent,
              })
            ),
            history: isFreshDatasetTurn
              ? []
              : historyWithUser.slice(-8).map((m) => ({
                  role: m.role,
                  text: m.text,
                })),
            memories: relevantMemories,
            webSession: isFreshDatasetTurn ? null : activeWebSessionRef.current,
            mediaHistory: loadMediaHistory().slice(0, 12),
            musicTaste: loadMusicTaste(),
            ridingMode: ridingModeRef.current,
            pg13Mode: pg13EnabledRef.current,
            timeZone,
            voiceGender: loadVoiceGender(),
            previousInteractionId: isFreshDatasetTurn ? undefined : interactionId,
            fileContext: persistedFileCtx,
            ...(persistedStyleTemplate
              ? { docStyleTemplate: persistedStyleTemplate }
              : {}),
            ...(ragDocsPayload.length > 0 ? { ragDocs: ragDocsPayload } : {}),
            ...(chatRagPayload.length > 0 ? { chatRag: chatRagPayload } : {}),
            ...(pcScreenSnapshot ? { pcScreen: pcScreenSnapshot } : {}),
            ...(androidScreenSnapshot
              ? { androidScreen: androidScreenSnapshot }
              : {}),
            ...(androidRuntime ? { clientPlatform: "android" as const } : {}),
          }),
        });
        if (chatTimeoutTimer) {
          clearTimeout(chatTimeoutTimer);
          chatTimeoutTimer = null;
        }

        if (!resp.ok || !resp.body) {
          const errJson = (await resp.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(errJson.error || `Request failed (${resp.status})`);
        }

        type StreamDonePayload = {
          reply?: string;
          ttsText?: string;
          interactionId?: string;
          transcript?: string;
          onlyWake?: boolean;
          extractedMemories?: Array<{
            category: MemoryCategory;
            key: string;
            value: string;
          }>;
          calendarAction?: CalendarDraft | null;
          reminderAction?: ReminderItem | null;
          documentAction?: DocumentDraftSpec | null;
          uiDesignAction?: UiDesignSpec | null;
          deviceAction?: DeviceActionSpec | null;
          tasteMutation?: MusicTasteMutation | null;
          webSession?: ActiveWebSession | null;
          extractedFileContext?: string;
          extractedStyleTemplate?: DocxStyleTemplate;
          sources?: GroundingSource[];
        };

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";
        let donePayload: StreamDonePayload | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const eventLine = frame
              .split("\n")
              .find((l) => l.startsWith("event:"));
            const dataLine = frame
              .split("\n")
              .find((l) => l.startsWith("data:"));
            if (!eventLine || !dataLine) continue;

            const eventName = eventLine.slice(6).trim();
            const jsonStr = dataLine.slice(5).trim();
            const payload = JSON.parse(jsonStr) as Record<string, unknown>;

            if (eventName === "delta" && typeof payload.text === "string") {
              streamedText += payload.text;
              const visibleText = pg13EnabledRef.current
                ? sanitizePg13Text(streamedText)
                : streamedText;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, text: visibleText } : m
                )
              );
            } else if (eventName === "done") {
              donePayload = payload as unknown as StreamDonePayload;
            } else if (eventName === "error") {
              throw new Error(
                (payload.error as string) || "Stream interrupted"
              );
            }
          }
        }

        if (donePayload?.interactionId) {
          setInteractionId(donePayload.interactionId);
        }
        if (donePayload?.transcript && hasVoiceAudio) {
          const cleanTr = donePayload.transcript.trim();
          if (cleanTr) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === userMsg.id ? { ...m, text: cleanTr } : m
              )
            );
          }
        }
        if (donePayload?.extractedStyleTemplate) {
          latestDocStyleTemplateRef.current = donePayload.extractedStyleTemplate;
          if (typeof window !== "undefined") {
            try {
              window.localStorage.setItem(
                "ultron_latest_doc_style_v1",
                JSON.stringify(donePayload.extractedStyleTemplate)
              );
            } catch {
              // Ignore quota limit
            }
          }
        }
        if (donePayload?.extractedFileContext) {
          latestFileContextRef.current = donePayload.extractedFileContext;
          if (typeof window !== "undefined") {
            try {
              window.localStorage.setItem(
                "ultron_latest_file_context_v1",
                JSON.stringify({
                  text: donePayload.extractedFileContext,
                  savedAtMs: Date.now(),
                })
              );
            } catch {
              // Ignore quota limit
            }
          }
        }

        let savedCount = 0;
        if (
          donePayload?.extractedMemories &&
          donePayload.extractedMemories.length > 0
        ) {
          const merged = mergeExtractedMemories(
            currentMemories,
            donePayload.extractedMemories,
            "auto"
          );
          savedCount = merged.addedCount;
          if (merged.addedCount > 0) {
            setMemories(merged.updated);
            saveMemories(merged.updated);
          }
        }

        if (donePayload?.reminderAction) {
          upsertReminder(donePayload.reminderAction);
          void syncReminderToCloud(donePayload.reminderAction);
        }

        if (donePayload?.tasteMutation) {
          applyMusicTasteMutation(donePayload.tasteMutation);
        }

        let overridePendingChoice: PendingNativeChoice | null = null;
        let overrideCallNotFoundMsg: string | null = null;
        let overrideCallResolvedName: string | null = null;
        let overridePcResultMsg: string | null = null;
        if (donePayload?.deviceAction) {
          const action = donePayload.deviceAction;
          if (action.actionType === "riding_mode") {
            const enable = action.ridingModeAction !== "deactivate";
            setRidingModeActive(enable);
            ridingModeRef.current = enable;
            if (enable && androidRuntime) {
              setWakeWordEnabled(false);
              setBgListenActive(true);
            }
          }
          const wantsAwaitPc =
            !androidRuntime &&
            (action.actionType === "pc_control" ||
              action.actionType === "open_app" ||
              action.actionType === "media_control");
          if (
            wantsAwaitPc ||
            (androidRuntime &&
              (action.actionType === "call_contact" ||
                action.actionType === "open_app" ||
                action.actionType === "android_control"))
          ) {
            const execRes = await executeDeviceAction(action);
            recordMediaFromDeviceAction(action, execRes.resolvedUrl);
            if (action.actionType === "android_control" && execRes.needPermission) {
              setAndroidAccessGranted(false);
              overridePcResultMsg =
                execRes.pcMessage ||
                "Phone screen control ke liye Accessibility settings mein ULTRON ON karein, Boss!";
            } else if (execRes.pcMessage && action.actionType !== "android_control") {
              const isVisionSequence = Boolean(action.pcSteps?.length);
              if (execRes.needsPcAgent) {
                overridePcResultMsg =
                  "ULTRON Desktop software active nahi hai Boss — 'Download ULTRON-Desktop.exe' par click karke open karein!";
                setPcSetupOpen(true);
                void checkPcControlStatus().then((st) => {
                  pcCtrlStatusRef.current = st;
                  setPcCtrlStatus(st);
                });
              } else if (!isVisionSequence || !execRes.executed) {
                overridePcResultMsg = execRes.pcMessage;
              }
            } else if (execRes.pendingChoice) {
              overridePendingChoice = execRes.pendingChoice;
              pendingNativeChoiceRef.current = execRes.pendingChoice;
            } else if (action.actionType === "call_contact") {
              if (execRes.notFound) {
                overrideCallNotFoundMsg = execRes.needPermission
                  ? "Contacts ya Call Log permission allow nahi hai Boss — Riding Mode Permissions tap karke allow karein."
                  : "Contacts ya recent call list mein koi match nahi mila Boss — kisko call karu?";
                const phoneSess: ActiveWebSession = {
                  site: "phone",
                  awaitingStep: "call_target",
                  updatedAtIso: new Date().toISOString(),
                };
                activeWebSessionRef.current = phoneSess;
                setActiveWebSession(phoneSess);
              } else if (execRes.resolvedDisplayName) {
                overrideCallResolvedName = execRes.resolvedDisplayName;
              }
            }
          } else {
            void executeDeviceAction(action).then((execRes) => {
              recordMediaFromDeviceAction(action, execRes.resolvedUrl);
              if (action.actionType === "riding_mode") {
                void getNativeRidingModeStatus().then((st) => {
                  if (st) {
                    setRidingModeActive(Boolean(st.active));
                    ridingModeRef.current = Boolean(st.active);
                    setRidingPermsReady(st.ridingReady !== false);
                  }
                });
              }
            });
          }
        }

        if (
          !overrideCallNotFoundMsg &&
          donePayload &&
          "webSession" in donePayload
        ) {
          const nextSess = donePayload.webSession ?? null;
          activeWebSessionRef.current = nextSess;
          setActiveWebSession(nextSess);
        }

        const finalText = overridePendingChoice
          ? overridePendingChoice.promptText
          : overrideCallNotFoundMsg
          ? overrideCallNotFoundMsg
          : overridePcResultMsg
          ? overridePcResultMsg
          : overrideCallResolvedName &&
            donePayload?.deviceAction?.contactQuery === "__RECENT_CALL__"
          ? `Recent call — ${overrideCallResolvedName} ko call laga rahi hoon, Boss!`
          : donePayload?.reply || streamedText.trim() || "Systems ready, Boss.";
        const effectiveTtsText =
          overridePendingChoice ||
          overrideCallNotFoundMsg ||
          overridePcResultMsg ||
          overrideCallResolvedName
            ? undefined
            : donePayload?.ttsText;

        const assistantMsg: ChatMessage = {
          id: assistantId,
          role: "assistant",
          text: finalText,
          timestamp: new Date().toISOString(),
          sources: donePayload?.sources || [],
          calendarAction: donePayload?.calendarAction || null,
          reminderAction: donePayload?.reminderAction || null,
          documentAction: donePayload?.documentAction || null,
          uiDesignAction: donePayload?.uiDesignAction || null,
          deviceAction:
            overridePendingChoice || overrideCallNotFoundMsg
              ? null
              : donePayload?.deviceAction
              ? {
                  ...donePayload.deviceAction,
                  ...(overrideCallResolvedName
                    ? { targetName: overrideCallResolvedName }
                    : {}),
                }
              : null,
          nativeChoice: overridePendingChoice,
          savedMemoriesCount: savedCount,
        };

        const finalHistory = [...historyWithUser, assistantMsg];
        setMessages(finalHistory);
        saveChatHistory(finalHistory);

        // Background non-blocking semantic indexing for Chat RAG + newly saved memories
        void embedChatTurnsAndSave(
          [
            {
              userText: displayText,
              assistantText: finalText,
              createdAtIso: assistantMsg.timestamp,
            },
          ],
          (cnt) => setChatRagCount(cnt)
        );
        if (savedCount > 0) {
          void embedMemoriesInBackground((updatedMems) => {
            setMemories(updatedMems);
          });
        }

        busyRef.current = false;
        chatAbortRef.current = null;
        pendingFollowUpInputRef.current = Boolean(
          overridePendingChoice ||
            overrideCallNotFoundMsg ||
            donePayload?.webSession?.awaitingStep ||
            finalText.trim().endsWith("?")
        );
        const suppressSilentTts =
          Boolean(donePayload?.deviceAction?.silentExecution) &&
          !overridePendingChoice &&
          !overrideCallNotFoundMsg &&
          !donePayload?.webSession?.awaitingStep;

        if (voiceEnabled && !suppressSilentTts && assistantMsg.text) {
          await speakReply(assistantMsg.text, effectiveTtsText);
        } else {
          pendingFollowUpInputRef.current = false;
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
      } catch (err) {
        if (chatTimeoutTimer) {
          clearTimeout(chatTimeoutTimer);
          chatTimeoutTimer = null;
        }
        chatAbortRef.current = null;
        if (err instanceof DOMException && err.name === "AbortError" && !requestTimedOut) {
          busyRef.current = false;
          setMessages(historyWithUser);
          saveChatHistory(historyWithUser);
          return;
        }

        // Fall back to local offline commands only when network actually timed out or failed
        const handledOffline = await runOfflineFallback(
          requestTimedOut ? "timeout" : "network"
        );
        if (handledOffline) return;

        busyRef.current = false;
        const errMsg =
          err instanceof Error ? err.message : "Communication link disrupted.";
        setStatusError(errMsg);
        const failMsg: ChatMessage = {
          id: assistantId,
          role: "assistant",
          text: `Boss, neural core hit a snag: ${errMsg}`,
          timestamp: new Date().toISOString(),
        };
        const finalHistory = [...historyWithUser, failMsg];
        setMessages(finalHistory);
        saveChatHistory(finalHistory);
        setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
      }
    },
    [
      androidRuntime,
      handleSelectNativeChoice,
      interactionId,
      messages,
      pendingAttachments,
      speakReply,
      stopWakeListener,
      voiceEnabled,
    ]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const startMediaRecorderVoiceCapture = useCallback(
    async (onFinalCaptured?: (text: string) => void) => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setStatusError("Browser mein microphone capture available nahi hai.");
        if (!busyRef.current) {
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
        return;
      }

      if (audioFallbackStopRef.current) {
        audioFallbackStopRef.current();
        return;
      }

      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        setStatusError("Microphone permission allow karein, Boss.");
        if (!busyRef.current) {
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
        return;
      }

      const chunks: BlobPart[] = [];
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      let stopped = false;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;
      let vadInterval: ReturnType<typeof setInterval> | null = null;
      let audioCtx: AudioContext | null = null;
      const startedAt = Date.now();
      let spokeOnce = false;
      let quietMs = 0;

      const finishCapture = () => {
        if (stopped) return;
        stopped = true;
        audioFallbackStopRef.current = null;
        if (maxTimer) clearTimeout(maxTimer);
        if (vadInterval) clearInterval(vadInterval);
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          // Ignore
        }
        if (audioCtx) {
          void audioCtx.close().catch(() => {});
          audioCtx = null;
        }
      };

      audioFallbackStopRef.current = finishCapture;
      setCoreState("listening");
      setLiveTranscript("Listening (HD Audio)... Boliye Boss (tap Mic to send)");

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          const src = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 1024;
          src.connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          vadInterval = setInterval(() => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            if (rms > 0.032) {
              spokeOnce = true;
              quietMs = 0;
            } else if (spokeOnce && Date.now() - startedAt > 900) {
              quietMs += 120;
              if (quietMs >= 780) {
                finishCapture();
              }
            }
          }, 120);
        }
      } catch {
        // Fallback relies on manual stop or 7s timeout
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size < 800) {
          setLiveTranscript("");
          if (!busyRef.current) {
            setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
          }
          return;
        }
        playHudChime("send");
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          const b64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
          if (!b64) return;
          if (onFinalCaptured) {
            void (async () => {
              const res = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  audioBase64: b64,
                  audioMimeType: blob.type || "audio/webm",
                  wakeProbe: true,
                }),
              }).catch(() => null);
              const json = (await res?.json().catch(() => null)) as {
                command?: string;
              } | null;
              if (json?.command) onFinalCaptured(json.command);
            })();
            return;
          }
          void sendMessageRef.current("", true, undefined, {
            audioBase64: b64,
            audioMimeType: blob.type || "audio/webm",
          });
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(250);
      maxTimer = setTimeout(finishCapture, 7500);
    },
    []
  );

  const startActiveMic = useCallback(
    (onFinalCaptured?: (text: string) => void, isFollowUp = false) => {
      if (audioFallbackStopRef.current) {
        audioFallbackStopRef.current();
        return;
      }
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        void startMediaRecorderVoiceCapture(onFinalCaptured);
        return;
      }

      if (coreState === "listening" && activeRecRef.current) {
        activeRecRef.current.stop();
        return;
      }

      stopSpeaking();
      const hadWake = stopWakeListener();
      if (activeMicCleanupRef.current) {
        activeMicCleanupRef.current();
        activeMicCleanupRef.current = null;
      }
      setStatusError(null);
      setLiveTranscript(
        isFollowUp ? "2-Way active — boliye Boss..." : "Listening, Boss..."
      );

      const mobile = isMobileBrowser();
      const rec = new Ctor();
      activeRecRef.current = rec;
      rec.continuous = !mobile;
      rec.interimResults = true;
      rec.lang = speechLang;
      rec.maxAlternatives = 1;

      const recStartedAt = Date.now();
      let latestText = "";
      let handled = false;
      let usedBoost = false;
      let switchingToAudioFallback = false;
      let silenceTimer: ReturnType<typeof setTimeout> | null = null;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;

      const releaseBoost = () => {
        if (activeMicCleanupRef.current) {
          activeMicCleanupRef.current();
          activeMicCleanupRef.current = null;
        }
      };

      const clearMicTimers = () => {
        if (silenceTimer) {
          clearTimeout(silenceTimer);
          silenceTimer = null;
        }
        if (maxTimer) {
          clearTimeout(maxTimer);
          maxTimer = null;
        }
      };

      const commitSpeech = () => {
        if (handled) return;
        clearMicTimers();
        if (latestText) {
          handled = true;
          playHudChime("send");
          try {
            rec.stop();
          } catch {
            // Ignore stop race
          }
          releaseBoost();
          if (onFinalCaptured) {
            onFinalCaptured(latestText);
          } else {
            void sendMessageRef.current(latestText, true);
          }
        }
      };

      rec.onstart = () => {
        setCoreState("listening");
        maxTimer = setTimeout(() => {
          if (latestText) {
            commitSpeech();
          } else {
            try {
              rec.stop();
            } catch {
              // Ignore
            }
          }
        }, isFollowUp ? 8500 : 45000);
      };

      rec.onresult = (event) => {
        let combined = "";
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i++) {
          combined += `${event.results[i][0].transcript} `;
          if (event.results[i].isFinal) hasFinal = true;
        }
        latestText = combined.trim();
        setLiveTranscript(
          pg13EnabledRef.current ? sanitizePg13Text(latestText) : latestText
        );

        if (silenceTimer) clearTimeout(silenceTimer);
        if (latestText) {
          silenceTimer = setTimeout(commitSpeech, hasFinal ? 1500 : 2200);
        }
      };

      rec.onerror = (ev) => {
        clearMicTimers();
        releaseBoost();
        if (
          usedBoost &&
          !latestText &&
          ev.error !== "aborted" &&
          ev.error !== "no-speech" &&
          ev.error !== "not-allowed" &&
          ev.error !== "service-not-allowed"
        ) {
          markMicBoostUnsupported();
        }
        if (
          !latestText &&
          (ev.error === "network" || ev.error === "service-not-allowed")
        ) {
          switchingToAudioFallback = true;
          activeRecRef.current = null;
          setStatusError(null);
          void startMediaRecorderVoiceCapture(onFinalCaptured);
          return;
        }
        if (
          ev.error === "no-speech" &&
          !latestText &&
          !onFinalCaptured &&
          !isFollowUp
        ) {
          if (Date.now() - recStartedAt < 1400) {
            switchingToAudioFallback = true;
            activeRecRef.current = null;
            setStatusError(null);
            void startMediaRecorderVoiceCapture(onFinalCaptured);
            return;
          }
          setStatusError(
            mobile
              ? "Speech detect nahi hui — Chrome & Google app me Microphone permission allow check karein."
              : "No speech detected — tap Mic and speak clearly."
          );
        } else if (ev.error !== "aborted" && ev.error !== "no-speech") {
          setStatusError(`Mic error: ${ev.error}`);
        }
        activeRecRef.current = null;
        if (!busyRef.current && !switchingToAudioFallback) {
          setLiveTranscript("");
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
          resumeBgIfStuck();
        }
      };

      rec.onend = () => {
        clearMicTimers();
        releaseBoost();
        activeRecRef.current = null;
        if (switchingToAudioFallback) return;
        if (!handled && latestText) {
          handled = true;
          playHudChime("send");
          if (onFinalCaptured) {
            onFinalCaptured(latestText);
          } else {
            void sendMessageRef.current(latestText, true);
          }
        } else if (!busyRef.current && !handled) {
          setLiveTranscript("");
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
          resumeBgIfStuck();
        }
      };

      function resumeBgIfStuck() {
        if (bgPausedForUiRef.current && androidRuntime && !meetingActiveRef.current) {
          bgPausedForUiRef.current = false;
          void resumeNativeBackgroundListen();
        }
      }

      const startDelayMs = hadWake ? (mobile ? 200 : 40) : androidRuntime ? 120 : 0;
      const launchMicAfterPause = async () => {
        if (androidRuntime) {
          bgPausedForUiRef.current = true;
          await pauseNativeBackgroundListen();
        }
        if (startDelayMs > 0) {
          await new Promise((r) => setTimeout(r, startDelayMs));
        }
        if (activeRecRef.current !== rec) {
          if (!activeRecRef.current && !busyRef.current) {
            resumeBgIfStuck();
          }
          return;
        }
        startRecognitionWithBoost(rec, () => activeRecRef.current !== rec)
          .then(({ cleanup, boosted }) => {
            usedBoost = boosted;
            if (activeRecRef.current === rec) {
              activeMicCleanupRef.current = cleanup;
            } else {
              cleanup();
            }
          })
          .catch((err) => {
            releaseBoost();
            activeRecRef.current = null;
            setStatusError(
              err instanceof Error ? err.message : "Unable to access microphone"
            );
            if (!busyRef.current) {
              setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
              resumeBgIfStuck();
            }
          });
      };
      void launchMicAfterPause();
    },
    [androidRuntime, coreState, speechLang, startMediaRecorderVoiceCapture, stopWakeListener]
  );

  useEffect(() => {
    if (!androidRuntime || !bgPausedForUiRef.current) return;
    if (
      !meetingActive &&
      (coreState === "idle" || coreState === "wake_listening")
    ) {
      bgPausedForUiRef.current = false;
      void resumeNativeBackgroundListen();
    }
  }, [androidRuntime, coreState, meetingActive]);

  useEffect(() => {
    startActiveMicRef.current = (onFinalCaptured, isFollowUp) =>
      startActiveMic(onFinalCaptured, isFollowUp);
  }, [startActiveMic]);

  const allowVoiceBargeIn = !isMobileBrowser();
  const wakeShouldRun =
    wakeWordEnabled &&
    !bgListenActive &&
    secureContextOk &&
    !meetingActive &&
    !callModalOpen &&
    (coreState === "idle" ||
      coreState === "wake_listening" ||
      (allowVoiceBargeIn && coreState === "speaking"));

  // Passive "Hey Ultron" wake-phrase listener
  useEffect(() => {
    if (!wakeShouldRun) {
      stopWakeListener();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      return;
    }

    let cancelled = false;
    let pausedForBackground = false;
    let hiddenAuthRetries = 0;
    const mobileOrApk = isMobileBrowser() || androidRuntime;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let interimTriggerTimer: ReturnType<typeof setTimeout> | null = null;
    let staleRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let previewClearTimer: ReturnType<typeof setTimeout> | null = null;
    let wakePendingForCmdLen = -1;
    let upgradedBoostOnce = false;

    const clearTimers = () => {
      if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (interimTriggerTimer) {
        clearTimeout(interimTriggerTimer);
        interimTriggerTimer = null;
      }
      if (staleRefreshTimer) {
        clearTimeout(staleRefreshTimer);
        staleRefreshTimer = null;
      }
      if (previewClearTimer) {
        clearTimeout(previewClearTimer);
        previewClearTimer = null;
      }
    };

    const releaseWakeBoost = () => {
      if (wakeMicCleanupRef.current) {
        wakeMicCleanupRef.current();
        wakeMicCleanupRef.current = null;
      }
    };

    const triggerWake = (command: string, silentStop = false) => {
      if (cancelled) return;
      cancelled = true;
      clearTimers();
      setWakeHeardPreview("");
      if (isSpeakingRef.current) {
        speechInterruptedRef.current = true;
        spokenTextRef.current = "";
        isSpeakingRef.current = false;
        stopSpeaking();
        setAudioLevel(0);
      }
      if (wakeRecRef.current) {
        wakeRecRef.current.onend = null;
        wakeRecRef.current.abort();
        wakeRecRef.current = null;
      }
      releaseWakeBoost();
      if (silentStop) {
        setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        return;
      }
      playHudChime("wake");
      if (command.length > 2) {
        void sendMessageRef.current(command, true);
      } else {
        setCoreState("listening");
        setLiveTranscript("Listening, Boss...");
        setTimeout(() => {
          startActiveMicRef.current();
        }, isMobileBrowser() ? 200 : 40);
      }
    };

    const onFirstGestureUpgradeBoost = () => {
      if (cancelled) return;
      void startBackgroundKeepAlive(() => {
        if (!cancelled && !wakeRecRef.current) {
          pausedForBackground = false;
          spawnWakeRecognizer();
        }
      });
      if (upgradedBoostOnce) return;
      upgradedBoostOnce = true;
      // After a gesture unlocks AudioContext, cycle the recognizer once so it picks up the 2.6x boosted track
      if (wakeRecRef.current) {
        try {
          wakeRecRef.current.stop();
        } catch {
          // Ignore stop race
        }
      }
    };

    window.addEventListener("pointerdown", onFirstGestureUpgradeBoost, {
      passive: true,
    });
    window.addEventListener("keydown", onFirstGestureUpgradeBoost, {
      passive: true,
    });

    const spawnWakeRecognizer = () => {
      if (
        cancelled ||
        pausedForBackground ||
        !wakeActiveRef.current ||
        meetingActiveRef.current ||
        busyRef.current ||
        (mobileOrApk &&
          typeof document !== "undefined" &&
          document.visibilityState === "hidden")
      ) {
        return;
      }

      releaseWakeBoost();
      wakePendingForCmdLen = -1;
      const rec = new Ctor();
      wakeRecRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = speechLang;
      rec.maxAlternatives = 5;

      let usedBoost = false;
      let sawAnyResult = false;

      const scheduleStaleRefresh = () => {
        if (staleRefreshTimer) clearTimeout(staleRefreshTimer);
        staleRefreshTimer = setTimeout(() => {
          if (!cancelled && wakeRecRef.current === rec) {
            try {
              rec.stop();
            } catch {
              // Ignore stop race
            }
          }
        }, 40_000);
      };

      rec.onstart = () => {
        if (!cancelled) {
          hiddenAuthRetries = 0;
          if (!isSpeakingRef.current) {
            setCoreState("wake_listening");
          }
          scheduleStaleRefresh();
          void startBackgroundKeepAlive(() => {
            if (!cancelled && !wakeRecRef.current) {
              pausedForBackground = false;
              spawnWakeRecognizer();
            }
          });
        }
      };

      rec.onresult = (event) => {
        if (cancelled) return;
        sawAnyResult = true;
        scheduleStaleRefresh();

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const primaryCandidate = (result[0]?.transcript || "").trim();
          const prevRaw =
            i > 0 ? event.results[i - 1]?.[0]?.transcript || "" : "";
          const prevText =
            prevRaw && !parseWakePhrase(prevRaw, wakeWordRef.current).detected
              ? prevRaw
              : "";
          let matched: {
            detected: boolean;
            silentOnly?: boolean;
            command: string;
          } = {
            detected: false,
            command: "",
          };

          const speakingNow = isSpeakingRef.current;

          for (let alt = 0; alt < result.length; alt++) {
            const candidate = result[alt]?.transcript || "";
            if (speakingNow) {
              const barge = parseInterruptPhrase(
                candidate,
                spokenTextRef.current,
                wakeWordRef.current
              );
              if (barge.interrupted) {
                matched = {
                  detected: true,
                  silentOnly: barge.silentOnly,
                  command: barge.command,
                };
                break;
              }
              continue;
            }
            const direct = parseWakePhrase(candidate, wakeWordRef.current);
            if (direct.detected) {
              matched = direct;
              break;
            }
            if (prevText) {
              const joined = parseWakePhrase(
                `${prevText} ${candidate}`,
                wakeWordRef.current
              );
              if (joined.detected) {
                matched = joined;
                break;
              }
            }
          }

          if (matched.detected) {
            if (matched.silentOnly) {
              triggerWake("", true);
              return;
            }
            if (result.isFinal) {
              triggerWake(matched.command);
              return;
            }

            const cmdLen = matched.command.length;
            const shouldSchedule =
              wakePendingForCmdLen < 0 ||
              (cmdLen > 2 && cmdLen > wakePendingForCmdLen);

            if (shouldSchedule) {
              if (interimTriggerTimer) clearTimeout(interimTriggerTimer);
              wakePendingForCmdLen = cmdLen;
              const capturedCmd = matched.command;
              interimTriggerTimer = setTimeout(() => {
                triggerWake(capturedCmd);
              }, cmdLen > 2 ? 700 : speakingNow ? 100 : 180);
            }
          } else if (primaryCandidate && !speakingNow) {
            setWakeHeardPreview(primaryCandidate);
            if (previewClearTimer) clearTimeout(previewClearTimer);
            previewClearTimer = setTimeout(() => {
              setWakeHeardPreview("");
            }, 2500);
          }
        }
      };

      rec.onerror = (ev) => {
        if (
          usedBoost &&
          !sawAnyResult &&
          ev.error !== "aborted" &&
          ev.error !== "no-speech" &&
          ev.error !== "not-allowed" &&
          ev.error !== "service-not-allowed"
        ) {
          markMicBoostUnsupported();
        }
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          const isHidden =
            typeof document !== "undefined" &&
            document.visibilityState !== "visible";
          if (isHidden) {
            if (!mobileOrApk && hiddenAuthRetries < 2) {
              hiddenAuthRetries += 1;
              restartTimer = setTimeout(spawnWakeRecognizer, 500);
              return;
            }
            // OS / browser suspended background SpeechRecognition;
            // keep wakeWordEnabled=true so it auto-resumes as soon as user returns!
            pausedForBackground = true;
            releaseWakeBoost();
            return;
          }

          void isMicPermissionDenied().then((explicitlyDenied) => {
            if (cancelled) return;
            if (!explicitlyDenied) {
              pausedForBackground = false;
              restartTimer = setTimeout(spawnWakeRecognizer, 400);
              return;
            }
            cancelled = true;
            clearTimers();
            releaseWakeBoost();
            releaseSharedMicBoost();
            setWakeWordEnabled(false);
            setCoreState("idle");
            setStatusError(
              `Mic permission blocked for 'Hey ${wakeWordRef.current}'. Allow mic access, then tap HEY ${wakeWordRef.current.toUpperCase()}.`
            );
          });
        }
      };

      rec.onend = () => {
        if (staleRefreshTimer) {
          clearTimeout(staleRefreshTimer);
          staleRefreshTimer = null;
        }
        releaseWakeBoost();
        wakeRecRef.current = null;
        if (
          !cancelled &&
          !pausedForBackground &&
          wakeActiveRef.current &&
          !meetingActiveRef.current &&
          !busyRef.current &&
          !activeRecRef.current
        ) {
          restartTimer = setTimeout(
            spawnWakeRecognizer,
            isMobileBrowser() ? 1500 : 25
          );
        }
      };

      void startRecognitionWithBoost(
        rec,
        () => cancelled || wakeRecRef.current !== rec
      )
        .then(({ cleanup, boosted }) => {
          usedBoost = boosted;
          if (boosted) upgradedBoostOnce = true;
          if (!cancelled && wakeRecRef.current === rec) {
            wakeMicCleanupRef.current = cleanup;
          } else {
            cleanup();
          }
        })
        .catch(() => {
          releaseWakeBoost();
          wakeRecRef.current = null;
          if (!cancelled && !pausedForBackground) {
            restartTimer = setTimeout(spawnWakeRecognizer, 120);
          }
        });
    };

    const onVisibilityOrFocus = () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        if (mobileOrApk) {
          // On mobile browsers, pause cleanly so OS doesn't emit mic errors while backgrounded
          pausedForBackground = true;
          if (wakeRecRef.current) {
            try {
              wakeRecRef.current.stop();
            } catch {
              // Ignore
            }
          }
        } else {
          // On Desktop PC, keep wake-word listening active across tab switches
          void startBackgroundKeepAlive(() => {
            if (!cancelled && !wakeRecRef.current) {
              pausedForBackground = false;
              spawnWakeRecognizer();
            }
          });
        }
        return;
      }

      if (
        pausedForBackground ||
        (!wakeRecRef.current &&
          wakeActiveRef.current &&
          !meetingActiveRef.current &&
          !busyRef.current &&
          !activeRecRef.current)
      ) {
        pausedForBackground = false;
        hiddenAuthRetries = 0;
        if (restartTimer) clearTimeout(restartTimer);
        restartTimer = setTimeout(spawnWakeRecognizer, 60);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener("pageshow", onVisibilityOrFocus);

    spawnWakeRecognizer();

    return () => {
      cancelled = true;
      clearTimers();
      setWakeHeardPreview("");
      window.removeEventListener("pointerdown", onFirstGestureUpgradeBoost);
      window.removeEventListener("keydown", onFirstGestureUpgradeBoost);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("pageshow", onVisibilityOrFocus);
      if (wakeRecRef.current) {
        wakeRecRef.current.onend = null;
        wakeRecRef.current.abort();
        wakeRecRef.current = null;
      }
      releaseWakeBoost();
    };
  }, [androidRuntime, speechLang, stopWakeListener, wakeShouldRun]);

  const startMeetingMode = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatusError("Meeting Mode live capture requires Web Speech API.");
      return;
    }

    stopSpeaking();
    stopWakeListener();
    if (androidRuntime && bgListenActive) {
      bgPausedForUiRef.current = true;
    }
    activeRecRef.current?.abort();
    setStatusError(null);
    setLatestMeeting(null);
    setMeetingTranscript("");
    setMeetingInterim("");
    setMeetingSeconds(0);
    setMeetingActive(true);
    setCoreState("meeting");
    playHudChime("wake");

    const spawnMeetingRecognizer = () => {
      if (!meetingActiveRef.current) return;
      const rec = new Ctor();
      meetingRecRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = speechLang;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript || "";
          if (event.results[i].isFinal) {
            finalChunk += `${text.trim()} `;
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk) {
          setMeetingTranscript((prev) => `${prev}${finalChunk}`);
        }
        setMeetingInterim(interimChunk);
      };

      rec.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setMeetingActive(false);
          setCoreState("idle");
          setStatusError("Microphone permission denied for Meeting Mode.");
        }
      };

      rec.onend = () => {
        meetingRecRef.current = null;
        if (meetingActiveRef.current) {
          setTimeout(spawnMeetingRecognizer, 250);
        }
      };

      try {
        rec.start();
      } catch {
        // Ignore restart race
      }
    };

    meetingActiveRef.current = true;
    if (androidRuntime && bgListenActive) {
      void pauseNativeBackgroundListen().then(() => {
        if (meetingActiveRef.current) spawnMeetingRecognizer();
      });
    } else {
      spawnMeetingRecognizer();
    }
  };

  const stopAndSummarizeMeeting = async () => {
    meetingActiveRef.current = false;
    setMeetingActive(false);
    if (meetingRecRef.current) {
      meetingRecRef.current.onend = null;
      meetingRecRef.current.stop();
      meetingRecRef.current = null;
    }

    const fullTranscript = `${meetingTranscript} ${meetingInterim}`.trim();
    setMeetingInterim("");

    if (!fullTranscript) {
      setCoreState(wakeWordEnabled ? "wake_listening" : "idle");
      setStatusError("Meeting capture ended with no speech detected.");
      return;
    }

    setMeetingProcessing(true);
    setCoreState("thinking");

    try {
      const currentMemories = loadMemories();
      const resp = await fetch("/api/meeting/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: fullTranscript,
          titleHint: meetingTitleHint.trim() || undefined,
          memories: currentMemories.slice(0, 12),
        }),
      });

      const data = (await resp.json()) as {
        title?: string;
        summary?: string;
        keyDecisions?: string[];
        actionItems?: Array<{ task: string; owner?: string; due?: string }>;
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(data.error || "Meeting summary failed");
      }

      const meetingRecord: MeetingSummary = {
        id: createMemoryId(),
        title: data.title || meetingTitleHint || "Meeting Summary",
        summary: data.summary || "",
        keyDecisions: data.keyDecisions || [],
        actionItems: data.actionItems || [],
        transcript: fullTranscript,
        createdAt: new Date().toISOString(),
      };

      setLatestMeeting(meetingRecord);
      const existingMeetings = loadMeetings();
      saveMeetings([meetingRecord, ...existingMeetings]);

      // Automatically save meeting summary & action items into Memory
      const memoriesToSave: Array<{
        category: MemoryCategory;
        key: string;
        value: string;
      }> = [
        {
          category: "meeting_notes",
          key: `${meetingRecord.title} (${new Date().toLocaleDateString()})`,
          value: meetingRecord.summary,
        },
        ...meetingRecord.actionItems.map((item, idx) => ({
          category: "tasks" as MemoryCategory,
          key: `Meeting Action: ${meetingRecord.title} #${idx + 1}`,
          value: `${item.task}${item.owner ? ` [Owner: ${item.owner}]` : ""}${
            item.due ? ` [Due: ${item.due}]` : ""
          }`,
        })),
      ];

      const merged = mergeExtractedMemories(
        currentMemories,
        memoriesToSave,
        "meeting"
      );
      setMemories(merged.updated);
      saveMemories(merged.updated);

      const spokenAck = `Meeting logged and saved to memory, Boss. ${meetingRecord.summary}`;
      if (voiceEnabled) {
        await speakReply(spokenAck);
      } else {
        setCoreState(wakeWordEnabled ? "wake_listening" : "idle");
      }
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : "Failed to summarize meeting"
      );
      setCoreState(wakeWordEnabled ? "wake_listening" : "idle");
    } finally {
      setMeetingProcessing(false);
    }
  };

  const handleConfirmCalendarEvent = async (
    msgId: string,
    draft: CalendarDraft
  ) => {
    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
    try {
      const resp = await fetch("/api/google/calendar/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: draft.summary,
          startIso: draft.startIso,
          endIso: draft.endIso,
          description: draft.description,
          timeZone,
        }),
      });

      const data = (await resp.json()) as {
        event?: { htmlLink?: string };
        needsScope?: string;
        error?: string;
      };

      if (resp.status === 401 || resp.status === 403 || data.needsScope) {
        await startGoogleOAuthLogin(
          "/api/auth/google/login?upgrade=calendar&returnTo=/"
        );
        return;
      }

      if (!resp.ok) {
        throw new Error(data.error || "Calendar create failed");
      }

      const updatedMessages = messages.map((m) =>
        m.id === msgId && m.calendarAction
          ? {
              ...m,
              calendarAction: {
                ...m.calendarAction,
                status: "created" as const,
                htmlLink: data.event?.htmlLink,
              },
            }
          : m
      );
      setMessages(updatedMessages);
      saveChatHistory(updatedMessages);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : "Failed to create event"
      );
    }
  };

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const existingBytes = pendingAttachments.reduce(
      (sum, f) => sum + f.sizeBytes,
      0
    );
    let runningBytes = existingBytes;
    const added: ChatAttachment[] = [];

    for (const file of files.slice(0, 4 - pendingAttachments.length)) {
      if (file.size > 3_500_000 || runningBytes + file.size > 3_800_000) {
        setStatusError(
          `File "${file.name}" skipped: keep total attachments under 3.5 MB so uploads stay instant.`
        );
        continue;
      }

      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      const mime =
        file.type ||
        (ext === "pdf"
          ? "application/pdf"
          : ext === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : ext === "xls"
              ? "application/vnd.ms-excel"
              : ext === "docx"
                ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                : ext === "pptx"
                  ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  : ext === "csv"
                    ? "text/csv"
                    : "application/octet-stream");

      let kind: AttachmentKind = "document";
      if (mime.startsWith("image/")) kind = "image";
      else if (mime.startsWith("video/")) kind = "video";
      else if (mime.startsWith("audio/")) kind = "audio";
      else if (
        mime.startsWith("text/") ||
        ["txt", "md", "csv", "json", "ts", "tsx", "js", "py", "html", "css"].includes(
          ext
        )
      ) {
        kind = "text";
      }

      try {
        if (kind === "text") {
          const textContent = await file.text();
          added.push({
            id: createMemoryId(),
            name: file.name,
            mimeType: mime,
            sizeBytes: file.size,
            kind: "text",
            textContent: textContent.slice(0, 24000),
          });
        } else {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("File read failed"));
            reader.readAsDataURL(file);
          });
          added.push({
            id: createMemoryId(),
            name: file.name,
            mimeType: mime,
            sizeBytes: file.size,
            kind,
            dataBase64: dataUrl,
            previewUrl: kind === "image" ? dataUrl : undefined,
          });
        }
        runningBytes += file.size;
      } catch {
        setStatusError(`Could not read "${file.name}".`);
      }
    }

    if (added.length > 0) {
      setPendingAttachments((prev) => [...prev, ...added].slice(0, 4));
    }
  };

  const handleToggleBgListen = async () => {
    setStatusError(null);
    if (bgListenActive) {
      const stillOn = await stopNativeBackgroundListen();
      setBgListenActive(stillOn);
      return;
    }
    const res = await startNativeBackgroundListen(
      loadVoiceGender(),
      speechLang,
      wakeWordRef.current
    );
    if (res.error) {
      setStatusError(res.error);
    }
    const nowOn = Boolean(res.active);
    setBgListenActive(nowOn);
    if (nowOn) {
      // Avoid dual-recognizer mic contention inside WebView while native service owns the ear
      setWakeWordEnabled(false);
    }
  };

  const handleToggleRidingMode = async () => {
    setStatusError(null);
    const next = !ridingModeActive;
    setRidingModeActive(next);
    ridingModeRef.current = next;

    if (androidRuntime) {
      if (next && !ridingPermsReady) {
        await requestNativeRidingPermissions();
      }
      const st = await setNativeRidingMode(
        next,
        loadVoiceGender(),
        speechLang,
        wakeWordRef.current
      );
      if (st) {
        setRidingModeActive(Boolean(st.active));
        ridingModeRef.current = Boolean(st.active);
        setRidingPermsReady(st.ridingReady !== false);
        if (st.active) {
          setWakeWordEnabled(false);
          setBgListenActive(true);
        }
      }
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() && pendingAttachments.length === 0) return;
    const msg = textInput;
    const attached = pendingAttachments;
    setTextInput("");
    setPendingAttachments([]);
    void sendMessage(msg, false, attached);
  };

  const handleSaveAttachmentToRagVault = async (att: ChatAttachment) => {
    if (indexingAttId) return;
    setIndexingAttId(att.id);
    setStatusError(null);
    try {
      const resp = await fetch("/api/rag/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: att.name,
          mimeType: att.mimeType,
          textContent: att.textContent,
          dataBase64: att.dataBase64,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        doc?: import("@/lib/types").RagDocument;
        error?: string;
      };
      if (!resp.ok || !data.doc) {
        throw new Error(data.error || "Could not index file into RAG Vault.");
      }
      const next = upsertRagDocument(data.doc);
      setVaultDocCount(next.length);
      setSavedVaultAttIds((prev) => Array.from(new Set([...prev, att.id])));
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : "Failed to index into RAG Vault."
      );
    } finally {
      setIndexingAttId(null);
    }
  };

  const handleClearChat = () => {
    stopSpeaking();
    // Preserve cleared chat turns inside long-term Chat RAG before clearing screen
    const pairsToArchive: Array<{
      userText: string;
      assistantText: string;
      createdAtIso?: string;
    }> = [];
    for (let i = 0; i < messages.length - 1; i++) {
      if (
        messages[i].role === "user" &&
        messages[i + 1].role === "assistant"
      ) {
        pairsToArchive.push({
          userText: messages[i].text,
          assistantText: messages[i + 1].text,
          createdAtIso: messages[i + 1].timestamp,
        });
      }
    }
    if (pairsToArchive.length > 0) {
      void embedChatTurnsAndSave(pairsToArchive.slice(-20), (cnt) => {
        setChatRagCount(cnt);
      });
    }
    setMessages([]);
    saveChatHistory([]);
    setInteractionId(null);
    latestFileContextRef.current = "";
    latestDocStyleTemplateRef.current = undefined;
    if (typeof window !== "undefined") {
      window.localStorage.removeItem("ultron_latest_file_context_v1");
      window.localStorage.removeItem("ultron_latest_doc_style_v1");
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, "0");
    const s = (sec % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  };

  return (
    <div className="mx-auto max-w-4xl px-3 sm:px-4 pt-3 sm:pt-4 pb-8 flex flex-col items-center gap-4 sm:gap-6">
      {/* Top Quick Status Strip */}
      <div className="w-full flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2 text-[10px] sm:text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              setWakeWordEnabled((prev) => {
                const next = !prev;
                if (next && !androidRuntime && !isMobileBrowser()) {
                  void startBackgroundKeepAlive();
                }
                if (next && bgListenActive) {
                  void stopNativeBackgroundListen().then((stillOn) =>
                    setBgListenActive(stillOn)
                  );
                }
                if (!next && coreState === "wake_listening") {
                  setCoreState("idle");
                }
                return next;
              });
            }}
            disabled={!speechSupported || meetingActive}
            title={
              androidRuntime
                ? "Foreground WebView wake word (keep OFF when BG MIC is ON to avoid mic beep)"
                : `Hands-free 'Hey ${wakeWord}' wake phrase (stays active across desktop tabs)`
            }
            className={`px-3 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1.5 ${
              wakeWordEnabled
                ? "border-[#00e5ff]/60 bg-[#00e5ff]/15 text-cyan-200 shadow-[0_0_12px_rgba(0,229,255,0.25)]"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-[#00e5ff]/35"
            } disabled:opacity-40`}
          >
            <Radio className="w-3.5 h-3.5" />
            HEY {wakeWord.toUpperCase()}: {wakeWordEnabled ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => {
              setWakeDraft(wakeWord);
              setWakeEditorOpen((v) => !v);
            }}
            title="Change custom wake word for Web and Android Background Mic"
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
              wakeEditorOpen
                ? "border-[#00e5ff]/70 bg-[#00e5ff]/15 text-cyan-100"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-[#00e5ff]/40 hover:text-cyan-200"
            }`}
          >
            <Pencil className="w-3 h-3" />
            WAKE: {wakeWord}
          </button>

          <button
            type="button"
            onClick={() => setFollowUpEnabled((v) => !v)}
            title="Two-way voice loop: automatically listen for your reply after ULTRON speaks"
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer ${
              followUpEnabled
                ? "border-cyan-500/50 bg-cyan-500/10 text-cyan-200"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-500"
            }`}
          >
            2-WAY: {followUpEnabled ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => setKeepAwake((v) => !v)}
            title="Keep screen awake so OS never suspends microphone during hands-free listening"
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
              keepAwake
                ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-emerald-500/35"
            }`}
          >
            <Zap className="w-3 h-3" />
            {keepAwake ? "AWAKE: ON" : "KEEP AWAKE"}
          </button>

          {!androidRuntime && (
            <button
              type="button"
              onClick={async () => {
                const st = await checkPcControlStatus();
                pcCtrlStatusRef.current = st;
                setPcCtrlStatus(st);
                setPcSetupOpen((v) => !v);
                if (st.available) setStatusError(null);
              }}
              title={
                pcCtrlStatus.available
                  ? `ULTRON Desktop active (${pcCtrlStatus.mode}${pcCtrlStatus.hostname ? `: ${pcCtrlStatus.hostname}` : ""})`
                  : "Download ULTRON-Desktop.exe (Skydive-style Windows App + Screen Vision + Ctrl+Alt+U HUD)"
              }
              className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
                pcCtrlStatus.available
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.2)]"
                  : "border-cyan-500/45 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20"
              }`}
            >
              {pcCtrlStatus.available ? (
                <Monitor className="w-3 h-3" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              {pcCtrlStatus.available ? "DESKTOP: READY" : "GET DESKTOP APP"}
            </button>
          )}

          {!androidRuntime &&
            pcCtrlStatus.available &&
            pcCtrlStatus.mode === "local_agent" && (
              <button
                type="button"
                onClick={() => {
                  const next = !screenWatchEnabled;
                  screenWatchRef.current = next;
                  setScreenWatchEnabled(next);
                }}
                title="Always share live Windows screen with ULTRON on every turn (Screen Vision + UI Click/Highlight)"
                className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
                  screenWatchEnabled
                    ? "border-[#00e5ff]/70 bg-[#00e5ff]/15 text-cyan-100 shadow-[0_0_10px_rgba(0,229,255,0.25)]"
                    : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-[#00e5ff]/40"
                }`}
              >
                <Eye className="w-3 h-3" />
                VISION: {screenWatchEnabled ? "ON" : "AUTO"}
              </button>
            )}

          {androidRuntime && (
            <button
              type="button"
              onClick={() => void handleToggleBgListen()}
              title="Background Phone Wake-Word Service (keeps listening for 'Hey Ultron' even outside the app)"
              className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
                bgListenActive
                  ? "border-purple-400/70 bg-purple-500/20 text-purple-100 shadow-[0_0_12px_rgba(168,85,247,0.3)]"
                  : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-purple-400/40"
              }`}
            >
              <Mic className="w-3 h-3" />
              BG MIC: {bgListenActive ? "ON" : "OFF"}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleToggleRidingMode()}
            title="Hands-free Riding Mode: announces incoming caller name for voice Accept/Decline, voice contact calls, and direct music playback"
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
              ridingModeActive
                ? "border-amber-400/80 bg-amber-500/20 text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.3)]"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-amber-400/40"
            }`}
          >
            <Navigation className="w-3 h-3" />
            RIDING: {ridingModeActive ? "ON" : "OFF"}
          </button>

          {androidRuntime && !androidAccessGranted && (
            <button
              type="button"
              onClick={() => {
                void openAndroidAccessibilitySettings().then((st) => {
                  if (st && typeof st.accessibility === "boolean") {
                    setAndroidAccessGranted(st.accessibility);
                  }
                });
              }}
              title="Enable ULTRON Screen Control in Android Accessibility Settings (tap, scroll, back/home, screenshot, read screen)"
              className="px-2.5 py-1.5 rounded-full border border-emerald-500/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 transition cursor-pointer"
            >
              ENABLE SCREEN CONTROL
            </button>
          )}

          {androidRuntime && bgListenActive && !bgOverlayGranted && (
            <button
              type="button"
              onClick={() => {
                void openNativeOverlaySettings().then((st) => {
                  if (st && typeof st.overlay === "boolean") {
                    setBgOverlayGranted(st.overlay);
                  }
                });
              }}
              title="Allow Display Over Other Apps so ULTRON can open YouTube ReVanced / apps directly from background"
              className="px-2.5 py-1.5 rounded-full border border-amber-500/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
            >
              ALLOW BG LAUNCH
            </button>
          )}

          <select
            aria-label="Speech recognition language"
            value={speechLang}
            onChange={(e) => setSpeechLang(e.target.value as SpeechLang)}
            className="bg-zinc-950 border border-zinc-800 text-zinc-300 rounded-full px-2.5 py-1.5 text-[11px] focus:outline-none focus:border-[#00e5ff]/50"
          >
            <option value="en-IN">EN + Hinglish (IN)</option>
            <option value="hi-IN">Hindi / Hinglish</option>
            <option value="en-US">English (US)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !pg13Enabled;
              setPg13Enabled(next);
              pg13EnabledRef.current = next;
              savePg13Enabled(next);
            }}
            title="PG-13 Filter: blocks 18+/NSFW queries, enforces YouTube Strict SafeSearch, and masks strong profanity"
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1 ${
              pg13Enabled
                ? "border-emerald-500/55 bg-emerald-500/15 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.2)]"
                : "border-zinc-800 bg-zinc-950 text-zinc-500 hover:border-emerald-500/35"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            PG-13: {pg13Enabled ? "ON" : "OFF"}
          </button>

          <VoiceGenderToggle />

          <button
            type="button"
            onClick={() => {
              if (voiceEnabled) stopSpeaking();
              setVoiceEnabled((v) => !v);
            }}
            className={`px-2.5 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1.5 ${
              voiceEnabled
                ? "border-[#ff3046]/45 bg-[#ff3046]/10 text-red-200"
                : "border-zinc-800 bg-zinc-950 text-zinc-500"
            }`}
          >
            {voiceEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-[#ff3046]" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
            TTS {voiceEnabled ? "ON" : "MUTED"}
          </button>

          <Link
            href="/memory"
            className="px-2.5 py-1.5 rounded-full border border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-[#00e5ff]/40 flex items-center gap-1.5 transition"
          >
            <Brain className="w-3.5 h-3.5 text-[#00e5ff]" />
            {memories.length} MEM
          </Link>
        </div>
      </div>

      {/* WINDOWS PC CONTROL SOFTWARE DOWNLOAD PANEL */}
      {pcSetupOpen && !androidRuntime && (
        <section className="w-full rounded-2xl border border-emerald-500/40 bg-zinc-950/95 p-4 space-y-3 shadow-[0_0_24px_rgba(16,185,129,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
              <Monitor className="w-4 h-4" />
              <span>
                ULTRON DESKTOP SOFTWARE (WINDOWS){" "}
                {pcCtrlStatus.available
                  ? `— CONNECTED (${pcCtrlStatus.hostname || pcCtrlStatus.mode})`
                  : "— STANDALONE APP + SCREEN VISION"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPcSetupOpen(false)}
              aria-label="Close PC software panel"
              className="text-zinc-500 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-zinc-300 leading-relaxed">
            Proper standalone Windows app Boss —{" "}
            <strong className="text-white">ULTRON-Desktop.exe</strong> (52 KB) double-click karte hi khud install hokar{" "}
            <span className="text-emerald-300">Desktop Shortcut</span>, dedicated app window,{" "}
            <span className="text-cyan-300">Ctrl+Alt+U Floating Quick HUD</span>,{" "}
            <span className="text-cyan-300">Live Screen Vision</span>, aur{" "}
            <span className="text-cyan-300">Visual Click/Highlight Overlay</span> chalu kar deta hai!
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/pc-control/download?format=exe"
              download="ULTRON-Desktop.exe"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-mono font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              Download ULTRON-Desktop.exe
            </a>
            <a
              href="/api/pc-control/download?format=cmd"
              download="ULTRON-PC-Agent-Setup.cmd"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700 bg-black hover:border-cyan-500/50 text-zinc-200 text-xs font-mono transition"
            >
              Download .CMD Installer
            </a>
            <button
              type="button"
              onClick={async () => {
                const st = await checkPcControlStatus();
                pcCtrlStatusRef.current = st;
                setPcCtrlStatus(st);
                if (st.available) setStatusError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#00e5ff]/45 bg-[#00e5ff]/10 hover:bg-[#00e5ff]/20 text-cyan-200 text-xs font-mono cursor-pointer transition"
            >
              {pcCtrlStatus.available ? "Desktop App Connected ✓" : "Test Connection"}
            </button>
          </div>

          <div className="text-[11px] font-mono text-zinc-400 pt-1 border-t border-zinc-800/80">
            Skydive commands: &ldquo;Screen dekh ke error batao&rdquo; · &ldquo;Search bar par click karke AI search karo&rdquo; · &ldquo;Highlight karke dikhao kahan click karun&rdquo; · &ldquo;VS Code kholo&rdquo; · Esc to stop anytime
          </div>
        </section>
      )}

      {/* CUSTOM WAKE WORD EDITOR */}
      {wakeEditorOpen && (
        <section className="w-full rounded-2xl border border-[#00e5ff]/35 bg-zinc-950/95 p-3.5 space-y-2.5 shadow-[0_0_20px_rgba(0,229,255,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-200">
              Custom Wake Word (Web + Android Background Mic)
            </span>
            <button
              type="button"
              onClick={() => setWakeEditorOpen(false)}
              className="text-[11px] font-mono text-zinc-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const saved = saveWakeWord(wakeDraft);
              setWakeWord(saved);
              wakeWordRef.current = saved;
              setWakeDraft(saved);
              setWakeEditorOpen(false);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={wakeDraft}
              onChange={(e) => setWakeDraft(e.target.value)}
              placeholder="e.g. Ultron, Jarvis, Friday, Nova..."
              maxLength={28}
              className="flex-1 min-w-[180px] rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#00e5ff]/60 font-mono"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl border border-[#00e5ff]/60 bg-[#00e5ff]/20 text-cyan-100 text-xs font-mono uppercase tracking-wider hover:bg-[#00e5ff]/30 cursor-pointer"
            >
              Save Wake Word
            </button>
          </form>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="text-zinc-500">Presets:</span>
            {["Ultron", "Jarvis", "Friday", "Nova", "Max", "Computer"].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  const saved = saveWakeWord(preset);
                  setWakeWord(saved);
                  wakeWordRef.current = saved;
                  setWakeDraft(saved);
                  setWakeEditorOpen(false);
                }}
                className={`px-2.5 py-1 rounded-full border cursor-pointer transition ${
                  wakeWord.toLowerCase() === preset.toLowerCase()
                    ? "border-[#00e5ff]/70 bg-[#00e5ff]/20 text-cyan-100"
                    : "border-zinc-800 bg-black text-zinc-400 hover:border-[#00e5ff]/40 hover:text-cyan-200"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* RIDING MODE HANDS-FREE HUD */}
      {ridingModeActive && (
        <section className="w-full rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-zinc-950/95 to-black p-4 space-y-3 shadow-[0_0_24px_rgba(245,158,11,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Navigation className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-mono uppercase tracking-widest text-amber-200 font-semibold">
                Riding Mode Active
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleToggleRidingMode()}
              className="px-3 py-1 rounded-lg border border-amber-500/40 bg-black/70 text-[11px] font-mono text-amber-200 hover:bg-amber-500/20 cursor-pointer"
            >
              Turn OFF
            </button>
          </div>

          <p className="text-[11px] font-mono text-zinc-300 leading-relaxed">
            Incoming call aane par ULTRON naam bolkar Accept / Decline puchega. Bol sakte ho: &quot;&lt;name&gt; ko call karo&quot;, &quot;song play karo&quot;, ya &quot;next song&quot;.
            {androidRuntime
              ? " (Note: Doosri call dial ho jayegi, par Android security ki wajah se Merge tap dialer par karna hoga.)"
              : " (Caller announce & direct contact call features Android APK mein active hote hain.)"}
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void sendMessage("song play karo", false)}
              className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-3 py-2.5 text-xs font-mono text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Play Riding Mix
            </button>
            <button
              type="button"
              onClick={() => void sendMessage("next song play karo", false)}
              className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900/90 px-3 py-2.5 text-xs font-mono text-zinc-100 hover:border-cyan-400/50 cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Next Song
            </button>
            {androidRuntime && !ridingPermsReady && (
              <button
                type="button"
                onClick={() => {
                  void requestNativeRidingPermissions().then((st) => {
                    if (st) setRidingPermsReady(st.ridingReady !== false);
                  });
                }}
                className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/70 bg-amber-500/20 px-3 py-2.5 text-xs font-mono text-amber-100 hover:bg-amber-500/35 cursor-pointer"
              >
                <Phone className="w-3.5 h-3.5" />
                Grant Call &amp; Contacts
              </button>
            )}
          </div>
        </section>
      )}

      {/* CENTERPIECE ULTRON CORE */}
      <section className="flex flex-col items-center justify-center py-1 sm:py-2 w-full">
        <UltronCore
          state={coreState}
          audioLevel={audioLevel}
          wakeWord={wakeWord}
          onCoreTap={() => {
            if (coreState === "speaking" || coreState === "thinking") {
              interruptSpeechAndListen(true);
            } else if (!meetingActive) {
              startActiveMic();
            }
          }}
        />

        {(coreState === "speaking" || coreState === "thinking") && (
          <div className="mt-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => interruptSpeechAndListen(true)}
              className="px-3 py-1 rounded-full border border-[#ff3046]/60 bg-[#ff3046]/15 hover:bg-[#ff3046]/25 text-red-200 text-[11px] font-mono uppercase tracking-wider transition cursor-pointer"
            >
              Interrupt &amp; Speak
            </button>
            <button
              type="button"
              onClick={() => interruptSpeechAndListen(false)}
              className="px-3 py-1 rounded-full border border-zinc-700 bg-zinc-900/90 hover:border-zinc-500 text-zinc-300 text-[11px] font-mono uppercase tracking-wider transition cursor-pointer"
            >
              Stop
            </button>
          </div>
        )}

        {/* Live Speech Transcript Preview */}
        {liveTranscript ? (
          <div className="mt-3 max-w-md w-full px-4 py-2 rounded-xl border border-[#00e5ff]/35 bg-[#00e5ff]/5 text-center text-sm text-cyan-100 font-mono">
            &ldquo;{liveTranscript}&rdquo;
          </div>
        ) : (
          coreState === "wake_listening" &&
          wakeHeardPreview && (
            <div className="mt-2 max-w-md w-full px-3 py-1 rounded-lg border border-zinc-800/80 bg-zinc-950/70 text-center text-[11px] text-zinc-500 font-mono truncate">
              Heard: &ldquo;{wakeHeardPreview}&rdquo;
            </div>
          )
        )}

        {/* BIG MIC BUTTON + TACTICAL ACTION ROW */}
        <div className="mt-5 w-full max-w-md grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 sm:gap-4">
          <Link
            href="/brief"
            className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#00e5ff]/30 bg-zinc-950/90 hover:bg-[#00e5ff]/10 text-cyan-200 text-[11px] sm:text-xs font-mono uppercase tracking-wider transition glow-cyan"
          >
            <Sun className="w-4 h-4 text-[#00e5ff] shrink-0" />
            <span className="truncate">Brief</span>
          </Link>

          <button
            type="button"
            onClick={() => {
              if (coreState === "speaking" || coreState === "thinking") {
                interruptSpeechAndListen(true);
                return;
              }
              startActiveMic();
            }}
            disabled={meetingActive}
            aria-label="Talk to Ultron"
            className={`relative flex items-center justify-center w-20 h-20 rounded-full border-2 transition-all cursor-pointer disabled:opacity-50 ${
              coreState === "listening"
                ? "border-white bg-[#ff3046] text-white scale-105 shadow-[0_0_35px_#ff3046]"
                : "border-[#ff3046]/80 bg-gradient-to-b from-[#ff3046]/25 to-black text-[#ff3046] hover:bg-[#ff3046]/30 hover:text-white glow-red"
            }`}
          >
            {coreState === "listening" ? (
              <MicOff className="w-8 h-8 animate-pulse" />
            ) : (
              <Mic className="w-8 h-8" />
            )}
          </button>

          {!meetingActive ? (
            <button
              type="button"
              onClick={startMeetingMode}
              disabled={meetingProcessing}
              className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#ff3046]/35 bg-zinc-950/90 hover:bg-[#ff3046]/15 text-red-200 text-[11px] sm:text-xs font-mono uppercase tracking-wider transition cursor-pointer disabled:opacity-50"
            >
              <Radio className="w-4 h-4 text-[#ff3046] shrink-0" />
              <span className="truncate">Meeting</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopAndSummarizeMeeting}
              className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#ff3046] bg-[#ff3046]/25 text-white text-[11px] sm:text-xs font-mono uppercase tracking-wider transition cursor-pointer animate-pulse"
            >
              <Square className="w-3.5 h-3.5 fill-current shrink-0" />
              <span className="truncate">End ({formatTimer(meetingSeconds)})</span>
            </button>
          )}
        </div>
      </section>

      {/* Non-HTTPS Warning Banner for LAN HTTP Access */}
      {!secureContextOk && (
        <div className="w-full px-4 py-2.5 rounded-xl border border-amber-500/45 bg-amber-500/10 text-amber-200 text-xs font-mono">
          Non-HTTPS origin detected: Browsers block Mic / &ldquo;Hey {wakeWord}&rdquo;
          / PWA on plain <code>http://</code> LAN IPs. Use an{" "}
          <strong>HTTPS</strong> port-forward URL (VS Code Dev Tunnel / ngrok /
          Cloudflare Tunnel) or Vercel for voice. Text chat still works.
        </div>
      )}

      {/* Error Banner */}
      {statusError && (
        <div className="w-full px-4 py-2.5 rounded-xl border border-[#ff3046]/50 bg-[#ff3046]/10 text-red-200 text-xs font-mono flex items-center justify-between gap-3">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="text-red-300 hover:text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* LIVE MEETING MODE PANEL */}
      {(meetingActive || meetingProcessing || latestMeeting) && (
        <section className="w-full rounded-2xl border border-[#ff3046]/40 bg-zinc-950/95 p-4 space-y-3 glow-red">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  meetingActive ? "bg-[#ff3046] animate-ping" : "bg-[#00e5ff]"
                }`}
              />
              <h2 className="font-display text-xs tracking-[0.2em] uppercase text-white">
                {meetingActive
                  ? `MEETING MODE LIVE // ${formatTimer(meetingSeconds)}`
                  : meetingProcessing
                  ? "COMPILING MEETING SUMMARY..."
                  : `MEETING LOGGED // ${latestMeeting?.title}`}
              </h2>
            </div>

            {meetingActive && (
              <button
                type="button"
                onClick={stopAndSummarizeMeeting}
                className="px-3 py-1.5 rounded-lg bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase cursor-pointer"
              >
                Stop &amp; Summarize
              </button>
            )}
          </div>

          {meetingActive && (
            <>
              <input
                type="text"
                value={meetingTitleHint}
                onChange={(e) => setMeetingTitleHint(e.target.value)}
                placeholder="Optional meeting title (e.g. Q4 Product Sync)..."
                className="w-full bg-black/80 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#00e5ff]/50"
              />
              <div className="min-h-24 max-h-48 overflow-y-auto rounded-xl bg-black/80 border border-zinc-800/80 p-3 text-xs font-mono text-zinc-300 leading-relaxed">
                {meetingTranscript || meetingInterim ? (
                  <>
                    <span>{meetingTranscript}</span>
                    <span className="text-[#00e5ff]/75">{meetingInterim}</span>
                  </>
                ) : (
                  <span className="text-zinc-500">
                    Put your call on speaker — Ultron is listening and capturing
                    transcript...
                  </span>
                )}
              </div>
            </>
          )}

          {meetingProcessing && (
            <div className="flex items-center gap-2 text-xs font-mono text-[#00e5ff]">
              <Loader2 className="w-4 h-4 animate-spin" />
              Extracting decisions, action items, and saving to Memory...
            </div>
          )}

          {latestMeeting && !meetingActive && !meetingProcessing && (
            <div className="space-y-2.5 text-xs">
              <p className="text-zinc-200 leading-relaxed">
                {latestMeeting.summary}
              </p>
              {latestMeeting.keyDecisions.length > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#00e5ff] mb-1">
                    Key Decisions
                  </div>
                  <ul className="list-disc list-inside text-zinc-300 space-y-0.5">
                    {latestMeeting.keyDecisions.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}
              {latestMeeting.actionItems.length > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#ff3046] mb-1">
                    Action Items (Saved to Memory)
                  </div>
                  <ul className="space-y-1">
                    {latestMeeting.actionItems.map((item, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2 text-zinc-200 bg-black/60 border border-zinc-800 rounded-lg px-2.5 py-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#00e5ff] shrink-0 mt-0.5" />
                        <span>
                          {item.task}
                          {item.owner ? ` — ${item.owner}` : ""}
                          {item.due ? ` (${item.due})` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TEXT INPUT COMMAND BAR + MULTIMODAL ATTACHMENTS */}
      <div className="w-full space-y-2">
        {activeWebSession?.awaitingStep && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-[11px] font-mono text-cyan-200">
            <span className="truncate">
              {activeWebSession.awaitingStep === "song_name"
                ? `🎵 ${activeWebSession.site.toUpperCase()} ready — song ka naam boliye ya "playlist / history se chalao"`
                : `🌐 ${activeWebSession.site.toUpperCase()} active — boliye kya play ya search karna hai`}
            </span>
            <button
              type="button"
              onClick={() => {
                activeWebSessionRef.current = null;
                setActiveWebSession(null);
              }}
              className="text-zinc-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Clear active web session"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {pendingAttachments.map((att) => {
              const canIndexRag = att.kind === "document" || att.kind === "text";
              const isSavedRag = savedVaultAttIds.includes(att.id);
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[#00e5ff]/35 bg-zinc-950/90 text-[11px] font-mono text-cyan-100 max-w-[320px]"
                >
                  {att.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-6 h-6 rounded object-cover shrink-0 border border-zinc-700"
                    />
                  ) : att.kind === "video" ? (
                    <Film className="w-3.5 h-3.5 text-pink-300 shrink-0" />
                  ) : att.kind === "image" ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[#00e5ff] shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  )}
                  <span className="truncate">{att.name}</span>
                  {canIndexRag && (
                    <button
                      type="button"
                      disabled={isSavedRag || indexingAttId === att.id}
                      onClick={() => void handleSaveAttachmentToRagVault(att)}
                      title="Save document permanently to RAG Knowledge Vault for template mirroring & future chats"
                      className={`px-1.5 py-0.5 rounded-md text-[10px] border shrink-0 cursor-pointer transition ${
                        isSavedRag
                          ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                          : "border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/30"
                      }`}
                    >
                      {indexingAttId === att.id
                        ? "Indexing..."
                        : isSavedRag
                        ? "In Vault ✓"
                        : "+ RAG Vault"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) =>
                        prev.filter((x) => x.id !== att.id)
                      )
                    }
                    aria-label="Remove attachment"
                    className="text-zinc-500 hover:text-[#ff3046] cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {(vaultDocCount > 0 || chatRagCount > 0) && (
          <div className="flex items-center justify-end">
            <Link
              href="/memory#rag-vault"
              className="inline-flex items-center gap-1.5 text-[10px] font-mono text-cyan-300/80 hover:text-cyan-200 transition"
            >
              <Brain className="w-3 h-3" />
              RAG Active ({vaultDocCount} docs · {chatRagCount} chats)
            </Link>
          </div>
        )}

        <form
          onSubmit={handleTextSubmit}
          className="w-full flex items-center gap-2 rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 px-3 py-2 focus-within:border-[#00e5ff]/60 transition"
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/mp4,video/webm,video/quicktime,audio/*,.pdf,.xlsx,.xls,.docx,.pptx,.csv,.txt,.md,.json,.html,.css,.js,.ts,.tsx,.py"
            onChange={(e) => void handleFilesSelected(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={coreState === "thinking" || pendingAttachments.length >= 4}
            title="Attach image, video reel, PDF, Word, PPT, audio or code file"
            aria-label="Attach files or media"
            className="p-2 rounded-xl border border-zinc-800 bg-black/70 hover:border-[#00e5ff]/50 text-zinc-300 hover:text-[#00e5ff] disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder='Command Ultron, ask TechnoWiz growth ideas, design UI, or upload media...'
            className="flex-1 min-w-0 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none px-1"
          />
          <button
            type="submit"
            disabled={
              (!textInput.trim() && pendingAttachments.length === 0) ||
              coreState === "thinking"
            }
            aria-label="Send command"
            className="p-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            {coreState === "thinking" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      </div>

      {/* CHAT HISTORY BELOW */}
      <section className="w-full space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-[11px] tracking-[0.2em] uppercase text-zinc-500">
            COMMAND LOG ({messages.length})
          </h2>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="flex items-center gap-1 text-[11px] font-mono text-zinc-500 hover:text-[#ff3046] transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>

        {messages.length === 0 ? (
          <div className="rounded-2xl border border-zinc-900 bg-zinc-950/60 p-6 text-center space-y-2">
            <p className="text-sm text-zinc-300">
              &ldquo;All systems online, Boss. Tap the mic or say{" "}
              <span className="text-[#00e5ff] font-mono">Hey {wakeWord}</span>{" "}
              — English or Hinglish.&rdquo;
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {[
                "TechnoWiz ke liye client-getting Reel ideas do",
                "Mere client ke liye modern SaaS UI/UX design karo",
                "TechnoWiz agency proposal PDF banao",
                "Aaj thoda mood off hai yaar, baat karo",
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => void sendMessage(sample)}
                  className="text-[11px] font-mono px-3 py-1.5 rounded-full border border-zinc-800 bg-black hover:border-[#00e5ff]/45 text-zinc-400 hover:text-cyan-200 transition cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 sm:max-h-[480px] sm:overflow-y-auto sm:pr-1">
            {[...messages].reverse().map((msg) => (
              <div
                key={msg.id}
                className={`rounded-2xl p-3.5 border transition ${
                  msg.role === "user"
                    ? "border-[#00e5ff]/25 bg-[#00e5ff]/5 ml-6 sm:ml-12"
                    : "border-[#ff3046]/30 bg-zinc-950/90 mr-4 sm:mr-10"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={`font-mono text-[10px] tracking-[0.2em] uppercase ${
                      msg.role === "user" ? "text-[#00e5ff]" : "text-[#ff3046]"
                    }`}
                  >
                    {msg.role === "user" ? "BOSS" : "ULTRON"}
                  </span>
                  <div className="flex items-center gap-2">
                    {msg.savedMemoriesCount ? (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#00e5ff]/10 text-[#00e5ff] border border-[#00e5ff]/30">
                        +{msg.savedMemoriesCount} memory
                      </span>
                    ) : null}
                    {msg.role === "assistant" && (
                      <button
                        type="button"
                        onClick={() => void speakReply(msg.text)}
                        aria-label="Speak reply"
                        className="text-zinc-500 hover:text-[#ff3046] transition cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <span className="font-mono text-[10px] text-zinc-600">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                </div>

                <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">
                  {msg.text}
                </p>

                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {msg.attachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-700 bg-black/80 text-[10px] font-mono text-cyan-200"
                      >
                        <Paperclip className="w-2.5 h-2.5" />
                        {att.name}
                      </span>
                    ))}
                  </div>
                )}

                {msg.documentAction && (
                  <DocumentDownloadCard doc={msg.documentAction} />
                )}

                {msg.uiDesignAction && (
                  <UiDesignPreviewCard design={msg.uiDesignAction} />
                )}

                {msg.reminderAction && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-500/35 bg-amber-500/10 text-[10px] font-mono text-amber-200">
                    <Bell className="w-3 h-3" />
                    Reminder set: {msg.reminderAction.title} (
                    {new Date(msg.reminderAction.dueAtIso).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    )
                  </div>
                )}

                {msg.nativeChoice && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11px] font-mono text-amber-100">
                    {msg.nativeChoice.kind === "contact_confirm" &&
                      msg.nativeChoice.contactOptions?.map((contactOpt, idx) => (
                        <button
                          key={`${contactOpt.displayName}-${contactOpt.phoneNumber}-${idx}`}
                          type="button"
                          onClick={() =>
                            void handleSelectNativeChoice(
                              msg.nativeChoice as PendingNativeChoice,
                              { contact: contactOpt }
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-2.5 py-1 text-[11px] text-emerald-100 hover:bg-emerald-500/35 transition cursor-pointer"
                        >
                          <Phone className="w-3 h-3" />
                          Call {contactOpt.displayName}
                        </button>
                      ))}
                    {msg.nativeChoice.kind === "sim" &&
                      msg.nativeChoice.simOptions?.map((sim) => (
                        <button
                          key={sim.slotIndex}
                          type="button"
                          onClick={() =>
                            void handleSelectNativeChoice(
                              msg.nativeChoice as PendingNativeChoice,
                              { sim }
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-2.5 py-1 text-[11px] text-emerald-100 hover:bg-emerald-500/35 transition cursor-pointer"
                        >
                          <Phone className="w-3 h-3" />
                          {sim.label}
                        </button>
                      ))}
                    {msg.nativeChoice.kind === "app" &&
                      msg.nativeChoice.appOptions?.map((appOpt, idx) => (
                        <button
                          key={`${appOpt.packageName}-${appOpt.userSerial}`}
                          type="button"
                          onClick={() =>
                            void handleSelectNativeChoice(
                              msg.nativeChoice as PendingNativeChoice,
                              { app: appOpt }
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 text-[11px] text-cyan-100 hover:bg-cyan-500/35 transition cursor-pointer"
                        >
                          <Smartphone className="w-3 h-3" />
                          {idx + 1}. {appOpt.label}
                        </button>
                      ))}
                  </div>
                )}

                {msg.deviceAction && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 text-[11px] font-mono text-cyan-100">
                    <div className="flex items-center gap-2 min-w-0">
                      {msg.deviceAction.actionType === "play_music" ? (
                        <Play className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      ) : msg.deviceAction.actionType === "open_app" ? (
                        <Smartphone className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      ) : (
                        <ExternalLink className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      )}
                      <span className="truncate">
                        {msg.deviceAction.actionType === "play_music"
                          ? "Playing"
                          : msg.deviceAction.actionType === "open_app"
                          ? "App Launch"
                          : msg.deviceAction.actionType === "search_web"
                          ? "Web Search"
                          : "Opened"}
                        :{" "}
                        <strong className="text-white">
                          {msg.deviceAction.targetName}
                        </strong>
                        {msg.deviceAction.appHint
                          ? ` (${msg.deviceAction.appHint})`
                          : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {msg.deviceAction.actionType === "play_music" && (
                        <button
                          type="button"
                          onClick={() => {
                            void sendMessageRef.current("next song chalao", false);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-600/70 bg-black/60 px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-200 hover:border-cyan-400/60 hover:text-cyan-100 transition cursor-pointer shrink-0"
                        >
                          <SkipForward className="w-2.5 h-2.5" />
                          Next Mix
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (msg.deviceAction) {
                            void executeDeviceAction(msg.deviceAction);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 text-[10px] uppercase tracking-wider text-cyan-100 hover:bg-cyan-500/35 transition cursor-pointer shrink-0"
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                        {msg.deviceAction.actionType === "play_music"
                          ? "Play / Open"
                          : "Open Now"}
                      </button>
                    </div>
                  </div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {msg.sources.map((src, idx) => (
                      <a
                        key={idx}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-[#00e5ff]/30 bg-black/80 text-[10px] font-mono text-cyan-300 hover:border-[#00e5ff]/70 max-w-full truncate"
                      >
                        <span className="truncate max-w-[220px]">{src.title}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}

                {msg.calendarAction && (
                  <div className="mt-2.5 rounded-xl border border-[#00e5ff]/30 bg-black/80 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#00e5ff]">
                        {msg.calendarAction.status === "created" ? (
                          <CalendarCheck className="w-3.5 h-3.5" />
                        ) : (
                          <CalendarPlus className="w-3.5 h-3.5" />
                        )}
                        {msg.calendarAction.status === "created"
                          ? "CALENDAR EVENT SCHEDULED"
                          : "CALENDAR EVENT READY"}
                      </div>
                      <div className="text-zinc-200 font-medium">
                        {msg.calendarAction.summary}
                      </div>
                      <div className="text-zinc-500 font-mono text-[11px]">
                        {new Date(msg.calendarAction.startIso).toLocaleString()}
                      </div>
                    </div>

                    {msg.calendarAction.status === "created" &&
                    msg.calendarAction.htmlLink ? (
                      <a
                        href={msg.calendarAction.htmlLink}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#00e5ff]/40 text-[#00e5ff] hover:bg-[#00e5ff]/10 font-mono text-[11px]"
                      >
                        Open Event
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : msg.calendarAction.status !== "created" ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleConfirmCalendarEvent(
                            msg.id,
                            msg.calendarAction!
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-cyan-100 font-mono text-[11px] cursor-pointer"
                      >
                        Authorize &amp; Create
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
