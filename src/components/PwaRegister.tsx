"use client";

import { useEffect } from "react";
import { isAndroidApkRuntime } from "@/lib/native-bridge";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __ultronInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function PwaRegister() {
  useEffect(() => {
    if (isAndroidApkRuntime()) {
      return;
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Non-fatal in environments restricting SW
      });
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__ultronInstallPrompt = e as BeforeInstallPromptEvent;
      window.dispatchEvent(new CustomEvent("ultron-installable"));
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  return null;
}
