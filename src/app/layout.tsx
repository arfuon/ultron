import type { Metadata, Viewport } from "next";
import "./globals.css";
import { HudNav } from "@/components/HudNav";
import { PwaRegister } from "@/components/PwaRegister";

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
        <HudNav />
        <main className="flex-1 pb-24 sm:pb-8">{children}</main>
      </body>
    </html>
  );
}
