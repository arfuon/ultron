import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy | ULTRON AI Assistant",
  description:
    "How ULTRON AI Assistant handles browser data, voice input, and Google OAuth API permissions.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#00e5ff]" />
            Privacy Policy
          </h1>
          <p className="text-xs font-mono text-zinc-400 mt-1">
            Effective Date: December 4, 2026 // ULTRON Personal AI Core
          </p>
        </div>
        <Link
          href="/terms"
          className="px-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-950 text-xs font-mono text-cyan-200 hover:border-[#00e5ff]/50"
        >
          View Terms &amp; Conditions
        </Link>
      </div>

      <section className="rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 p-5 space-y-5 text-sm text-zinc-300 leading-relaxed">
        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            1. Overview
          </h2>
          <p>
            ULTRON AI Assistant (&ldquo;ULTRON&rdquo;) is a personal AI voice
            and productivity web application. We respect your privacy and only
            request the minimum permissions needed for the features you actively
            use.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            2. Google Account &amp; API Data Accessed
          </h2>
          <p>
            If you choose to sign in with Google on{" "}
            <Link href="/google" className="text-cyan-300 underline">
              /google
            </Link>
            , ULTRON requests read-only scopes first and write scopes only when
            you approve an action:
          </p>
          <ul className="list-disc list-inside space-y-1 text-xs font-mono text-zinc-400">
            <li>
              <strong className="text-zinc-200">
                Basic Profile (openid, email, profile):
              </strong>{" "}
              Displays your signed-in account name and email in the app.
            </li>
            <li>
              <strong className="text-zinc-200">
                Google Calendar (calendar.readonly / calendar.events):
              </strong>{" "}
              Reads upcoming daily meetings for chat answers, Morning Briefs,
              and reminders, and creates events only when requested/approved.
            </li>
            <li>
              <strong className="text-zinc-200">
                YouTube (youtube.readonly / youtube.force-ssl):
              </strong>{" "}
              Displays channel statistics, recent videos, and comments, and
              posts replies only when you explicitly approve and submit them.
            </li>
            <li>
              <strong className="text-zinc-200">
                Google Search Console (webmasters.readonly):
              </strong>{" "}
              Reads verified website properties, clicks, impressions, CTR,
              average position, top queries, and top pages to show traffic
              reports and generate SEO improvement suggestions.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            3. Google API Services User Data Policy (Limited Use)
          </h2>
          <p>
            ULTRON&apos;s use and transfer of information received from Google
            APIs to any other app adheres to the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noreferrer"
              className="text-cyan-300 underline"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. We do not sell Google
            user data, and we do not use Google Workspace or Search Console data
            to serve advertisements or train generalized third-party models.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            4. Storage, Cookies &amp; Browser Data
          </h2>
          <ul className="list-disc list-inside space-y-1.5 text-zinc-300">
            <li>
              <strong>Encrypted Session Cookie:</strong> Your Google OAuth
              session tokens are stored in an AES-256-GCM encrypted{" "}
              <code>httpOnly</code> browser cookie (
              <code>ultron_google_session</code>), not in a separate server user
              database.
            </li>
            <li>
              <strong>On-Device Browser Storage:</strong> Chat history, personal
              memories, reminders, meeting transcripts/summaries, stock
              watchlists, and voice gender preferences are stored locally in your
              browser&apos;s <code>localStorage</code> and can be cleared anytime.
            </li>
            <li>
              <strong>AI &amp; Speech Processing:</strong> Prompts, Search
              Console metrics, or text sent for chat replies, SEO advice, or
              speech synthesis are transmitted to configured inference/TTS
              providers (Google Gemini API, Microsoft Edge Neural TTS, or
              ElevenLabs if enabled) strictly to fulfill your active request.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            5. Microphone &amp; Notifications
          </h2>
          <p>
            Microphone access and browser/PWA notifications are optional and
            used solely for voice commands, wake-word detection, Meeting Mode
            transcription, and reminder alerts on your device. You can revoke
            both permissions anytime in your browser or OS settings.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#00e5ff]">
            6. Revoking Access &amp; Deleting Data
          </h2>
          <p>
            You can disconnect Google immediately using the{" "}
            <strong>Disconnect</strong> button on{" "}
            <Link href="/google" className="text-cyan-300 underline">
              /google
            </Link>
            , revoke app access anytime at{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="text-cyan-300 underline"
            >
              myaccount.google.com/permissions
            </a>
            , and clear local memories/chats from{" "}
            <Link href="/memory" className="text-cyan-300 underline">
              /memory
            </Link>{" "}
            or browser site storage.
          </p>
        </div>
      </section>
    </div>
  );
}
