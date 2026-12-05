import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import { fetchSearchConsoleDashboard } from "@/lib/google-apis";
import {
  getAuthStatusFromSession,
  getValidGoogleSession,
  setSessionCookie,
} from "@/lib/google-oauth";
import type {
  SearchConsoleDashboard,
  SearchConsoleSeoAdvice,
  VoiceGender,
} from "@/lib/types";

export async function GET(req: NextRequest) {
  const { session, refreshed } = await getValidGoogleSession();
  const status = getAuthStatusFromSession(session);

  if (!session || !status.hasSearchConsoleRead) {
    return NextResponse.json(
      {
        error: "Google Search Console read access is not authorized yet.",
        needsScope: "searchconsole",
      },
      { status: 401 }
    );
  }

  const siteUrl = req.nextUrl.searchParams.get("siteUrl") || undefined;
  const daysParam = Number(req.nextUrl.searchParams.get("days") || "7");
  const days = Number.isFinite(daysParam) ? daysParam : 7;

  try {
    const dashboard = await fetchSearchConsoleDashboard(
      session.access_token,
      siteUrl,
      days
    );
    const res = NextResponse.json({ dashboard });
    if (refreshed) setSessionCookie(res, session);
    return res;
  } catch (err) {
    const raw =
      err instanceof Error ? err.message : "Failed to load Search Console data";
    const friendly = raw.includes("(403)")
      ? "Google Search Console API access denied (403). Make sure 'Google Search Console API' is enabled in Google Cloud Console and your site is verified in Search Console."
      : raw;
    return NextResponse.json(
      { error: friendly },
      { status: raw.includes("(403)") ? 403 : 500 }
    );
  }
}

const SEO_ADVICE_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    trafficSummary: { type: "string" },
    spokenSummary: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          priority: { type: "string", enum: ["HIGH", "MEDIUM"] },
          target: { type: "string" },
          issue: { type: "string" },
          recommendation: { type: "string" },
        },
        required: ["priority", "target", "issue", "recommendation"],
      },
    },
  },
  required: ["headline", "trafficSummary", "spokenSummary", "actions"],
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      dashboard?: SearchConsoleDashboard;
      voiceGender?: VoiceGender;
    };

    const gsc = body.dashboard;
    if (!gsc || !gsc.selectedSiteUrl) {
      return NextResponse.json(
        { error: "Verified Search Console site metrics are required." },
        { status: 400 }
      );
    }

    const voiceGender: VoiceGender =
      body.voiceGender === "female" ? "female" : "male";
    const genderRule =
      voiceGender === "female"
        ? "Speak in feminine Hindi/Hinglish verbs (e.g. 'bata rahi hoon', 'suggest kar rahi hoon', 'increase ho jayega')."
        : "Speak in masculine Hindi/Hinglish verbs (e.g. 'bata raha hoon', 'suggest kar raha hoon', 'increase ho jayega').";

    const prompt = `Analyze Boss's live Google Search Console performance for "${gsc.selectedSiteUrl}" (${gsc.days} days: ${gsc.current.startDate} to ${gsc.current.endDate}) vs previous ${gsc.days} days (${gsc.previous.startDate} to ${gsc.previous.endDate}).

CURRENT PERIOD:
- Clicks: ${gsc.current.clicks} (Delta vs previous: ${gsc.clicksDelta >= 0 ? "+" : ""}${gsc.clicksDelta}${gsc.clicksDeltaPct !== null ? ` / ${gsc.clicksDeltaPct}%` : ""})
- Impressions: ${gsc.current.impressions} (Delta: ${gsc.impressionsDelta >= 0 ? "+" : ""}${gsc.impressionsDelta})
- Avg CTR: ${(gsc.current.ctr * 100).toFixed(2)}%
- Avg Position: ${gsc.current.position.toFixed(1)}

NEW / RISING CLICK QUERIES:
${JSON.stringify(gsc.risingQueries)}

HIGH-IMPRESSION QUICK-WIN QUERIES (Low CTR or Position 5-28):
${JSON.stringify(gsc.quickWinQueries)}

TOP PAGES:
${JSON.stringify(gsc.topPages)}

TOP QUERIES:
${JSON.stringify(gsc.topQueries)}

Provide:
1. "headline": crisp 1-line status of website growth & new clicks.
2. "trafficSummary": concise 2-3 sentence breakdown of clicks, impressions, rising keywords, and CTR in Hinglish.
3. "spokenSummary": natural 4-5 sentence Hinglish voice brief calling user "Boss" covering new clicks, best performing keyword/page, and top 2 concrete website changes to boost traffic. ${genderRule}
4. "actions": 4-5 specific, actionable SEO edits referencing ACTUAL pages & keywords from the data above (e.g. exact Meta Title/Description rewrite ideas for low-CTR queries, H2/FAQ additions for rank 6-20 pages, internal links to rising pages).`;

    const interaction = await createInteractionWithFallback({
      input: prompt,
      system_instruction:
        "You are ULTRON acting as Boss's elite technical & content SEO strategist. Ground every suggestion strictly in the provided Search Console keywords, URLs, impressions, CTR, and rankings.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: SEO_ADVICE_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<SearchConsoleSeoAdvice>(
      interaction.output_text
    );

    if (!parsed) {
      throw new Error("Could not parse SEO analysis response.");
    }

    return NextResponse.json({ advice: parsed });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to analyze Search Console";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
