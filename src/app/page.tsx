"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Brain,
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  Radio,
  Send,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { UltronCore, type CoreState } from "@/components/UltronCore";
import {
  createMemoryId,
  loadChatHistory,
  loadMeetings,
  loadMemories,
  mergeExtractedMemories,
  saveChatHistory,
  saveMeetings,
  saveMemories,
  selectRelevantMemories,
} from "@/lib/memory";
import type {
  CalendarDraft,
  ChatMessage,
  GroundingSource,
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
} from "@/lib/types";
import {
  getSpeechRecognitionCtor,
  parseWakePhrase,
  playHudChime,
  speakWithElevenLabs,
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
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(true);
  const [speechLang, setSpeechLang] = useState<SpeechLang>("en-IN");
  const [speechSupported, setSpeechSupported] = useState(true);
  const [secureContextOk, setSecureContextOk] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [interactionId, setInteractionId] = useState<string | null>(null);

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
  const meetingActiveRef = useRef(false);
  const wakeActiveRef = useRef(true);
  const busyRef = useRef(false);
  const sendMessageRef = useRef<(text: string) => Promise<void>>(async () => {});
  const startActiveMicRef = useRef<() => void>(() => {});

  useEffect(() => {
    queueMicrotask(() => {
      setMessages(loadChatHistory());
      setMemories(loadMemories());
      const hasSpeech = Boolean(getSpeechRecognitionCtor());
      const isSecure =
        typeof window === "undefined" ? true : Boolean(window.isSecureContext);
      setSpeechSupported(hasSpeech);
      setSecureContextOk(isSecure);
      if (!isSecure) {
        setWakeWordEnabled(false);
      }
    });
    return () => {
      stopSpeaking();
      activeRecRef.current?.abort();
      wakeRecRef.current?.abort();
      meetingRecRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    meetingActiveRef.current = meetingActive;
  }, [meetingActive]);

  useEffect(() => {
    wakeActiveRef.current = wakeWordEnabled;
  }, [wakeWordEnabled]);

  useEffect(() => {
    if (!meetingActive) return;
    const timer = setInterval(() => {
      setMeetingSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [meetingActive]);

  const stopWakeListener = useCallback(() => {
    if (wakeRecRef.current) {
      wakeRecRef.current.onend = null;
      wakeRecRef.current.abort();
      wakeRecRef.current = null;
    }
  }, []);

  const speakReply = useCallback(
    async (text: string) => {
      if (!voiceEnabled) return;
      setCoreState("speaking");
      await speakWithElevenLabs(text, {
        onStart: () => setCoreState("speaking"),
        onLevel: (lvl) => setAudioLevel(lvl),
        onError: (err) => {
          setStatusError(`Voice output note: ${err}`);
        },
        onEnd: () => {
          setAudioLevel(0);
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        },
      });
    },
    [voiceEnabled]
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || busyRef.current) return;

      busyRef.current = true;
      setStatusError(null);
      stopSpeaking();
      stopWakeListener();
      setCoreState("thinking");
      setLiveTranscript("");

      const userMsg: ChatMessage = {
        id: createMemoryId(),
        role: "user",
        text: clean,
        timestamp: new Date().toISOString(),
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      saveChatHistory(nextHistory);

      try {
        const currentMemories = loadMemories();
        const relevantMemories = selectRelevantMemories(currentMemories, clean);
        const timeZone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

        const resp = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: clean,
            history: nextHistory.slice(-8).map((m) => ({
              role: m.role,
              text: m.text,
            })),
            memories: relevantMemories,
            timeZone,
            previousInteractionId: interactionId,
          }),
        });

        const data = (await resp.json()) as {
          reply?: string;
          interactionId?: string;
          extractedMemories?: Array<{
            category: MemoryCategory;
            key: string;
            value: string;
          }>;
          calendarAction?: CalendarDraft | null;
          sources?: GroundingSource[];
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || `Request failed (${resp.status})`);
        }

        if (data.interactionId) {
          setInteractionId(data.interactionId);
        }

        let savedCount = 0;
        if (data.extractedMemories && data.extractedMemories.length > 0) {
          const merged = mergeExtractedMemories(
            currentMemories,
            data.extractedMemories,
            "auto"
          );
          savedCount = merged.addedCount;
          if (merged.addedCount > 0) {
            setMemories(merged.updated);
            saveMemories(merged.updated);
          }
        }

        const assistantMsg: ChatMessage = {
          id: createMemoryId(),
          role: "assistant",
          text: data.reply || "Systems ready, Boss.",
          timestamp: new Date().toISOString(),
          sources: data.sources || [],
          calendarAction: data.calendarAction || null,
          savedMemoriesCount: savedCount,
        };

        const finalHistory = [...nextHistory, assistantMsg];
        setMessages(finalHistory);
        saveChatHistory(finalHistory);

        busyRef.current = false;
        if (voiceEnabled && assistantMsg.text) {
          await speakReply(assistantMsg.text);
        } else {
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : "Communication link disrupted.";
        setStatusError(errMsg);
        const failMsg: ChatMessage = {
          id: createMemoryId(),
          role: "assistant",
          text: `Boss, neural core hit a snag: ${errMsg}`,
          timestamp: new Date().toISOString(),
        };
        const finalHistory = [...nextHistory, failMsg];
        setMessages(finalHistory);
        saveChatHistory(finalHistory);
        busyRef.current = false;
        setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
      }
    },
    [interactionId, messages, speakReply, stopWakeListener, voiceEnabled]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const startActiveMic = useCallback(
    (onFinalCaptured?: (text: string) => void) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setStatusError(
          "Web Speech API is not supported in this browser. Use Chrome/Edge/Android or type below."
        );
        return;
      }

      if (coreState === "listening" && activeRecRef.current) {
        activeRecRef.current.stop();
        return;
      }

      stopSpeaking();
      stopWakeListener();
      setStatusError(null);
      setLiveTranscript("");

      const rec = new Ctor();
      activeRecRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = speechLang;
      rec.maxAlternatives = 1;

      let latestText = "";
      let handled = false;
      let silenceTimer: ReturnType<typeof setTimeout> | null = null;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;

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
          if (onFinalCaptured) {
            onFinalCaptured(latestText);
          } else {
            void sendMessageRef.current(latestText);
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
        }, 45000);
      };

      rec.onresult = (event) => {
        let combined = "";
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i++) {
          combined += `${event.results[i][0].transcript} `;
          if (event.results[i].isFinal) hasFinal = true;
        }
        latestText = combined.trim();
        setLiveTranscript(latestText);

        if (silenceTimer) clearTimeout(silenceTimer);
        if (latestText) {
          silenceTimer = setTimeout(commitSpeech, hasFinal ? 1600 : 2400);
        }
      };

      rec.onerror = (ev) => {
        clearMicTimers();
        if (ev.error !== "aborted" && ev.error !== "no-speech") {
          setStatusError(`Mic error: ${ev.error}`);
        }
        activeRecRef.current = null;
        if (!busyRef.current) {
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
      };

      rec.onend = () => {
        clearMicTimers();
        activeRecRef.current = null;
        if (!handled && latestText) {
          handled = true;
          playHudChime("send");
          if (onFinalCaptured) {
            onFinalCaptured(latestText);
          } else {
            void sendMessageRef.current(latestText);
          }
        } else if (!busyRef.current && !handled) {
          setLiveTranscript("");
          setCoreState(wakeActiveRef.current ? "wake_listening" : "idle");
        }
      };

      try {
        rec.start();
      } catch (err) {
        setStatusError(
          err instanceof Error ? err.message : "Unable to access microphone"
        );
      }
    },
    [coreState, speechLang, stopWakeListener]
  );

  useEffect(() => {
    startActiveMicRef.current = () => startActiveMic();
  }, [startActiveMic]);

  const wakeShouldRun =
    wakeWordEnabled &&
    secureContextOk &&
    !meetingActive &&
    (coreState === "idle" || coreState === "wake_listening");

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
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let interimTriggerTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (interimTriggerTimer) {
        clearTimeout(interimTriggerTimer);
        interimTriggerTimer = null;
      }
    };

    const triggerWake = (command: string) => {
      if (cancelled) return;
      cancelled = true;
      clearTimers();
      if (wakeRecRef.current) {
        wakeRecRef.current.onend = null;
        wakeRecRef.current.abort();
        wakeRecRef.current = null;
      }
      playHudChime("wake");
      if (command.length > 2) {
        void sendMessageRef.current(command);
      } else {
        setCoreState("listening");
        setTimeout(() => {
          startActiveMicRef.current();
        }, 180);
      }
    };

    const spawnWakeRecognizer = () => {
      if (cancelled || !wakeActiveRef.current || meetingActiveRef.current || busyRef.current) {
        return;
      }

      const rec = new Ctor();
      wakeRecRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = speechLang;
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        if (!cancelled) setCoreState("wake_listening");
      };

      rec.onresult = (event) => {
        if (cancelled) return;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          let matched: { detected: boolean; command: string } = {
            detected: false,
            command: "",
          };

          for (let alt = 0; alt < result.length; alt++) {
            const candidate = result[alt]?.transcript || "";
            const parsed = parseWakePhrase(candidate);
            if (parsed.detected) {
              matched = parsed;
              break;
            }
          }

          if (matched.detected) {
            if (result.isFinal) {
              triggerWake(matched.command);
              return;
            }
            if (interimTriggerTimer) clearTimeout(interimTriggerTimer);
            const capturedCmd = matched.command;
            interimTriggerTimer = setTimeout(() => {
              triggerWake(capturedCmd);
            }, capturedCmd.length > 2 ? 1000 : 500);
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          cancelled = true;
          clearTimers();
          setWakeWordEnabled(false);
          setCoreState("idle");
          setStatusError(
            "Mic permission blocked for 'Hey Ultron'. Allow mic access, then tap HEY ULTRON."
          );
        }
      };

      rec.onend = () => {
        wakeRecRef.current = null;
        if (
          !cancelled &&
          wakeActiveRef.current &&
          !meetingActiveRef.current &&
          !busyRef.current &&
          !activeRecRef.current
        ) {
          restartTimer = setTimeout(spawnWakeRecognizer, 250);
        }
      };

      try {
        rec.start();
      } catch {
        restartTimer = setTimeout(spawnWakeRecognizer, 400);
      }
    };

    spawnWakeRecognizer();

    return () => {
      cancelled = true;
      clearTimers();
      if (wakeRecRef.current) {
        wakeRecRef.current.onend = null;
        wakeRecRef.current.abort();
        wakeRecRef.current = null;
      }
    };
  }, [speechLang, stopWakeListener, wakeShouldRun]);

  const startMeetingMode = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatusError("Meeting Mode live capture requires Web Speech API.");
      return;
    }

    stopSpeaking();
    stopWakeListener();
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
    spawnMeetingRecognizer();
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
        window.location.assign(
          `${window.location.origin}/api/auth/google/login?upgrade=calendar&returnTo=/`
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

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    const msg = textInput;
    setTextInput("");
    void sendMessage(msg);
  };

  const handleClearChat = () => {
    stopSpeaking();
    setMessages([]);
    saveChatHistory([]);
    setInteractionId(null);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, "0");
    const s = (sec % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  };

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-10 flex flex-col items-center gap-6">
      {/* Top Quick Status Strip */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setWakeWordEnabled((prev) => {
                const next = !prev;
                if (!next && coreState === "wake_listening") {
                  setCoreState("idle");
                }
                return next;
              });
            }}
            disabled={!speechSupported || meetingActive}
            className={`px-3 py-1.5 rounded-full border transition cursor-pointer flex items-center gap-1.5 ${
              wakeWordEnabled
                ? "border-[#00e5ff]/60 bg-[#00e5ff]/15 text-cyan-200 shadow-[0_0_12px_rgba(0,229,255,0.25)]"
                : "border-zinc-800 bg-zinc-950/90 text-zinc-400 hover:border-[#00e5ff]/35"
            } disabled:opacity-40`}
          >
            <Radio className="w-3.5 h-3.5" />
            HEY ULTRON: {wakeWordEnabled ? "ON" : "OFF"}
          </button>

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

        <div className="flex items-center gap-2">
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

      {/* CENTERPIECE ULTRON CORE */}
      <section className="flex flex-col items-center justify-center py-2 w-full">
        <UltronCore
          state={coreState}
          audioLevel={audioLevel}
          onCoreTap={() => {
            if (coreState === "speaking") {
              stopSpeaking();
              setCoreState(wakeWordEnabled ? "wake_listening" : "idle");
            } else if (!meetingActive) {
              startActiveMic();
            }
          }}
        />

        {/* Live Speech Transcript Preview */}
        {liveTranscript && (
          <div className="mt-3 max-w-md px-4 py-2 rounded-xl border border-[#00e5ff]/35 bg-[#00e5ff]/5 text-center text-sm text-cyan-100 font-mono">
            &ldquo;{liveTranscript}&rdquo;
          </div>
        )}

        {/* BIG MIC BUTTON + TACTICAL ACTION ROW */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
          <Link
            href="/brief"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#00e5ff]/30 bg-zinc-950/90 hover:bg-[#00e5ff]/10 text-cyan-200 text-xs font-mono uppercase tracking-wider transition glow-cyan"
          >
            <Sun className="w-4 h-4 text-[#00e5ff]" />
            Morning Brief
          </Link>

          <button
            type="button"
            onClick={() => {
              if (coreState === "speaking") {
                stopSpeaking();
                setCoreState(wakeWordEnabled ? "wake_listening" : "idle");
              }
              startActiveMic();
            }}
            disabled={meetingActive || coreState === "thinking"}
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
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#ff3046]/35 bg-zinc-950/90 hover:bg-[#ff3046]/15 text-red-200 text-xs font-mono uppercase tracking-wider transition cursor-pointer disabled:opacity-50"
            >
              <Radio className="w-4 h-4 text-[#ff3046]" />
              Meeting Mode
            </button>
          ) : (
            <button
              type="button"
              onClick={stopAndSummarizeMeeting}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#ff3046] bg-[#ff3046]/25 text-white text-xs font-mono uppercase tracking-wider transition cursor-pointer animate-pulse"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              End ({formatTimer(meetingSeconds)})
            </button>
          )}
        </div>
      </section>

      {/* Non-HTTPS Warning Banner for LAN HTTP Access */}
      {!secureContextOk && (
        <div className="w-full px-4 py-2.5 rounded-xl border border-amber-500/45 bg-amber-500/10 text-amber-200 text-xs font-mono">
          Non-HTTPS origin detected: Browsers block Mic / &ldquo;Hey Ultron&rdquo;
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

      {/* TEXT INPUT COMMAND BAR */}
      <form
        onSubmit={handleTextSubmit}
        className="w-full flex items-center gap-2 rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 px-3 py-2 focus-within:border-[#00e5ff]/60 transition"
      >
        <input
          type="text"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder='Command Ultron (e.g. "Meeting kal 4 baje set karo" or "Mera naam Arjun hai")...'
          className="flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none px-1"
        />
        <button
          type="submit"
          disabled={!textInput.trim() || coreState === "thinking"}
          aria-label="Send command"
          className="p-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white disabled:opacity-40 transition cursor-pointer"
        >
          {coreState === "thinking" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
        </button>
      </form>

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
              <span className="text-[#00e5ff] font-mono">Hey Ultron</span>{" "}
              — English or Hinglish.&rdquo;
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {[
                "Aaj kya meetings hain?",
                "Meeting kal 4 baje set karo",
                "Remember my goal is 100k YouTube subs",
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
          <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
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
