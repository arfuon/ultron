import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";

export const metadata: Metadata = {
  title: "Terms & Conditions | ULTRON AI Assistant",
  description:
    "Terms and Conditions governing the use of ULTRON AI Assistant and connected Google integrations.",
};

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#ff3046]" />
            Terms &amp; Conditions
          </h1>
          <p className="text-xs font-mono text-zinc-400 mt-1">
            Effective Date: December 4, 2026 // ULTRON Personal AI Core
          </p>
        </div>
        <Link
          href="/privacy"
          className="px-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-950 text-xs font-mono text-cyan-200 hover:border-[#00e5ff]/50"
        >
          View Privacy Policy
        </Link>
      </div>

      <section className="rounded-2xl border border-[#ff3046]/25 bg-zinc-950/90 p-5 space-y-5 text-sm text-zinc-300 leading-relaxed">
        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            1. Acceptance of Terms
          </h2>
          <p>
            By accessing or using ULTRON AI Assistant (&ldquo;ULTRON&rdquo;),
            you agree to be bound by these Terms &amp; Conditions and our{" "}
            <Link href="/privacy" className="text-cyan-300 underline">
              Privacy Policy
            </Link>
            . If you do not agree, please discontinue use and disconnect any
            linked Google account.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            2. Scope of Service
          </h2>
          <p>
            ULTRON provides voice and text AI assistance, reminder alerts,
            meeting summarization, Morning Brief generation, and optional
            integrations with Google Calendar, YouTube, and Google Search
            Console. Features depend on third-party APIs and network
            availability and may change or experience rate limits without
            notice.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            3. Authorized Google &amp; Website Access
          </h2>
          <p>
            You agree to connect only Google accounts, YouTube channels,
            calendars, and Google Search Console properties that you own or have
            explicit permission to access and manage. Write operations (such as
            creating calendar events or posting YouTube comment replies) are
            initiated under your authorization and remain your responsibility.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            4. AI Output, Market Brief &amp; SEO Disclaimers
          </h2>
          <ul className="list-disc list-inside space-y-1.5 text-zinc-300">
            <li>
              <strong>No Financial Advice:</strong> Market and stock watchlist
              summaries in Morning Brief are strictly informational (&ldquo;
              General info, not investment advice&rdquo;) and do not constitute
              investment, financial, or trading advice.
            </li>
            <li>
              <strong>No Guaranteed SEO Results:</strong> Google Search Console
              insights and SEO growth recommendations are AI-generated analytical
              suggestions and do not guarantee search ranking or traffic
              outcomes.
            </li>
            <li>
              <strong>Reminders &amp; Notifications:</strong> Client-side
              browser and PWA reminder notifications rely on device/OS power
              policies; ULTRON should not be relied upon as a sole safety- or
              mission-critical alarm system.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            5. Acceptable Use
          </h2>
          <p>
            You agree not to misuse ULTRON to violate applicable laws, abuse
            Google APIs or third-party AI endpoints, spam YouTube comments, or
            attempt unauthorized access to services or properties not belonging
            to you.
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-wider text-[#ff3046]">
            6. Limitation of Liability
          </h2>
          <p>
            ULTRON is provided on an &ldquo;as is&rdquo; and &ldquo;as
            available&rdquo; basis without warranties of any kind. To the
            maximum extent permitted by law, the operators are not liable for
            indirect, incidental, or consequential damages arising from AI
            outputs, missed reminders, service downtime, or third-party API
            changes.
          </p>
        </div>
      </section>
    </div>
  );
}
