import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { HudNav } from "@/components/HudNav";
import { PwaRegister } from "@/components/PwaRegister";
import { ReminderEngine } from "@/components/ReminderEngine";

export const metadata: Metadata = {
  title: "ULTRON // Personal AI Core",
  description:
    "Futuristic voice-first AI tactical assistant powered by Gemini & ElevenLabs.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "ULTRON",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icons/icon.svg", type: "image/svg+xml" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body className="min-h-full bg-black text-zinc-100 font-sans hud-grid-bg selection:bg-[#ff3046]/40 selection:text-white flex flex-col">
        <PwaRegister />
        <ReminderEngine />
        <HudNav />
        <main className="flex-1 pb-24 sm:pb-6 overflow-x-hidden">{children}</main>
        <footer className="border-t border-zinc-900/90 bg-black/85 px-4 py-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-3 text-center text-[11px] font-mono text-zinc-500">
          <div className="mx-auto max-w-5xl flex flex-wrap items-center justify-center gap-4">
            <span>ULTRON // Personal AI Core</span>
            <span className="text-zinc-700">·</span>
            <Link
              href="/privacy"
              className="text-zinc-400 hover:text-[#00e5ff] transition"
            >
              Privacy Policy
            </Link>
            <span className="text-zinc-700">·</span>
            <Link
              href="/terms"
              className="text-zinc-400 hover:text-[#ff3046] transition"
            >
              Terms &amp; Conditions
            </Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
