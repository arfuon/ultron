"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Brain, Cpu, Download, Globe, Sun } from "lucide-react";
import { loadReminders } from "@/lib/memory";
import { isAndroidApkRuntime } from "@/lib/native-bridge";

const NAV_ITEMS = [
  { href: "/", label: "Core", icon: Cpu },
  { href: "/brief", label: "Brief", icon: Sun },
  { href: "/memory", label: "Memory", icon: Brain },
  { href: "/google", label: "Google", icon: Globe },
];

export function HudNav() {
  const pathname = usePathname();
  const [googleConnected, setGoogleConnected] = useState(false);
  const [canInstall, setCanInstall] = useState(false);
  const [isApk, setIsApk] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>("default");
  const [activeReminderCount, setActiveReminderCount] = useState(0);

  useEffect(() => {
    fetch("/api/auth/google/status")
      .then((r) => r.json())
      .then((d: { connected?: boolean }) => {
        setGoogleConnected(Boolean(d.connected));
      })
      .catch(() => {});

    const refreshReminders = () => {
      const list = loadReminders().filter((r) => !r.completed && !r.notified);
      setActiveReminderCount(list.length);
      if (typeof window !== "undefined" && "Notification" in window) {
        setNotifPerm(Notification.permission);
      }
    };

    queueMicrotask(() => {
      const apk = isAndroidApkRuntime();
      setIsApk(apk);
      if (!apk && typeof window !== "undefined" && window.__ultronInstallPrompt) {
        setCanInstall(true);
      }
      refreshReminders();
    });

    const onInstallable = () => setCanInstall(true);
    window.addEventListener("ultron-installable", onInstallable);
    window.addEventListener("ultron-reminders-updated", refreshReminders);
    return () => {
      window.removeEventListener("ultron-installable", onInstallable);
      window.removeEventListener("ultron-reminders-updated", refreshReminders);
    };
  }, [pathname]);

  const handleInstall = async () => {
    const promptEvent = window.__ultronInstallPrompt;
    if (!promptEvent) return;
    await promptEvent.prompt();
    const result = await promptEvent.userChoice;
    if (result.outcome === "accepted") {
      window.__ultronInstallPrompt = null;
      setCanInstall(false);
    }
  };

  const handleBellClick = async () => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "default"
    ) {
      try {
        const res = await Notification.requestPermission();
        setNotifPerm(res);
      } catch {
        // Ignore
      }
    }
  };

  return (
    <>
      {/* Top HUD Bar */}
      <header className="sticky top-0 z-40 border-b border-[#00e5ff]/20 bg-[#03060c]/88 backdrop-blur-xl pt-[env(safe-area-inset-top)] shadow-[0_4px_24px_rgba(0,0,0,0.65)]">
        <div className="mx-auto max-w-5xl px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2 shrink-0 group">
            <span className="h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full bg-[#ff3046] shadow-[0_0_12px_#ff3046]" />
            <span className="font-display tracking-[0.2em] sm:tracking-[0.24em] text-xs sm:text-sm font-bold text-white">
              ULTRON
            </span>
            <span className="hidden sm:inline font-mono text-[10px] tracking-widest text-[#00e5ff]/70 border border-[#00e5ff]/25 rounded px-1.5 py-0.5">
              MK-IV
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden sm:flex items-center gap-1">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono tracking-wider uppercase transition-all ${
                    active
                      ? "bg-[#ff3046]/15 text-[#ff3046] border border-[#ff3046]/45 shadow-[0_0_12px_rgba(255,48,70,0.2)]"
                      : "text-zinc-400 hover:text-cyan-300 border border-transparent hover:border-[#00e5ff]/20"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </Link>
              );
            })}
          </nav>

          {/* Right Status / Alerts / Install */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              href="/memory#reminders"
              onClick={() => void handleBellClick()}
              title="Reminders & Phone Notifications"
              className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-mono border transition ${
                notifPerm === "granted"
                  ? "border-[#00e5ff]/35 bg-[#00e5ff]/10 text-cyan-200"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-200"
              }`}
            >
              <Bell className="w-3 h-3" />
              <span className="hidden sm:inline">
                {notifPerm === "granted" ? "ALERTS" : "ENABLE ALERTS"}
              </span>
              {activeReminderCount > 0 && (
                <span className="px-1.5 rounded-full bg-[#ff3046] text-white text-[10px]">
                  {activeReminderCount}
                </span>
              )}
            </Link>

            {canInstall && !isApk && (
              <button
                type="button"
                onClick={handleInstall}
                className="flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-mono bg-[#00e5ff]/10 text-[#00e5ff] border border-[#00e5ff]/35 hover:bg-[#00e5ff]/20 transition cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Install
              </button>
            )}
            <Link
              href="/google"
              className={`flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-mono border transition ${
                googleConnected
                  ? "border-[#00e5ff]/40 bg-[#00e5ff]/12 text-cyan-200"
                  : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-[#ff3046]/40"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  googleConnected
                    ? "bg-[#00e5ff] shadow-[0_0_8px_#00e5ff]"
                    : "bg-zinc-600"
                }`}
              />
              {googleConnected ? "LINKED" : "GOOGLE"}
              <span className="hidden sm:inline">
                {googleConnected ? " ACCOUNT" : " LINK"}
              </span>
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Dock */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#00e5ff]/25 bg-[#03070e]/95 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_32px_rgba(0,0,0,0.75)]">
        <div className="grid grid-cols-4 h-16 px-1">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-mono tracking-wider uppercase transition ${
                  active ? "text-[#ff3046]" : "text-zinc-500 hover:text-cyan-300"
                }`}
              >
                {active && (
                  <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#ff3046] shadow-[0_0_10px_#ff3046]" />
                )}
                <span
                  className={`flex items-center justify-center w-9 h-7 rounded-full transition ${
                    active ? "bg-[#ff3046]/12 border border-[#ff3046]/30" : ""
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      active ? "drop-shadow-[0_0_8px_rgba(255,48,70,0.8)]" : ""
                    }`}
                  />
                </span>
                {label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
