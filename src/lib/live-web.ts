import type { GroundingSource } from "./types";

const PRIVATE_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

function isSafePublicUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (PRIVATE_HOST_RE.test(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractUrlsFromText(text: string): string[] {
  const found = new Set<string>();
  const explicitMatches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  for (const m of explicitMatches) {
    const cleaned = m.replace(/[.,!?;:]+$/, "");
    if (isSafePublicUrl(cleaned)) found.add(cleaned);
  }

  // Also detect bare domains like "bbc.com" or "moneycontrol.com/news"
  const bareMatches =
    text.match(
      /\b(?:[a-z0-9-]+\.)+(?:com|in|org|io|ai|co|net|dev|app|news)(?:\/[^\s<>"')\]]*)?/gi
    ) || [];
  for (const raw of bareMatches) {
    const cleaned = raw.replace(/[.,!?;:]+$/, "");
    const candidate = `https://${cleaned}`;
    if (
      !Array.from(found).some((u) => u.includes(cleaned)) &&
      isSafePublicUrl(candidate)
    ) {
      found.add(candidate);
    }
  }

  return Array.from(found).slice(0, 2);
}

const LIVE_WEB_INTENT_RE =
  /\b(news|khabar|headlines?|latest|today|aaj|live|current|recent|trending|update|weather|mausam|temperature|stock|share|nifty|sensex|price|rate|bitcoin|crypto|match|score|cricket|ipl|election|website|web|search|batao|kya\s+chal\s+raha|who\s+won|kisne\s+jeeta)\b/i;

export function needsLiveWebSearch(text: string): boolean {
  return LIVE_WEB_INTENT_RE.test(text);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

async function fetchWebsiteSnippet(rawUrl: string): Promise<{
  url: string;
  title: string;
  excerpt: string;
} | null> {
  const parsed = isSafePublicUrl(rawUrl);
  if (!parsed) return null;

  try {
    const resp = await fetch(parsed.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; UltronBot/1.0)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) return null;

    const contentType = resp.headers.get("content-type") || "";
    const raw = await resp.text();
    if (
      !contentType.includes("text/") &&
      !contentType.includes("html") &&
      !contentType.includes("json") &&
      !contentType.includes("xml")
    ) {
      return null;
    }

    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim()
      : parsed.hostname;

    const stripped = decodeHtmlEntities(
      raw
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<[^>]+>/g, " ")
    )
      .replace(/\s+/g, " ")
      .trim();

    if (!stripped) return null;

    return {
      url: parsed.toString(),
      title,
      excerpt: stripped.slice(0, 2200),
    };
  } catch {
    return null;
  }
}

export interface NewsHeadline {
  title: string;
  source: string;
  pubDate: string;
  link: string;
}

export async function fetchGoogleNewsRss(
  query: string,
  limit = 6
): Promise<NewsHeadline[]> {
  try {
    const url = new URL("https://news.google.com/rss/search");
    url.searchParams.set("q", query);
    url.searchParams.set("hl", "en-IN");
    url.searchParams.set("gl", "IN");
    url.searchParams.set("ceid", "IN:en");

    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; UltronBot/1.0)" },
      signal: AbortSignal.timeout(2800),
    });
    if (!resp.ok) return [];

    const xml = await resp.text();
    const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(
      0,
      limit
    );

    const results: NewsHeadline[] = [];
    for (const match of items) {
      const block = match[1];
      const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "";
      const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "";
      const pubDateRaw =
        block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "";
      const sourceRaw =
        block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || "Google News";

      const title = decodeHtmlEntities(titleRaw).trim();
      const link = decodeHtmlEntities(linkRaw).trim();
      if (!title || !link) continue;

      results.push({
        title,
        source: decodeHtmlEntities(sourceRaw).trim(),
        pubDate: pubDateRaw.trim(),
        link,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchDuckDuckGoInstant(query: string): Promise<{
  abstract: string;
  url: string;
  heading: string;
} | null> {
  try {
    const url = new URL("https://api.duckduckgo.com/");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("no_html", "1");
    url.searchParams.set("skip_disambig", "1");

    const resp = await fetch(url.toString(), {
      signal: AbortSignal.timeout(2000),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
    };

    if (!data.AbstractText) return null;
    return {
      heading: data.Heading || query,
      abstract: data.AbstractText.slice(0, 800),
      url: data.AbstractURL || "",
    };
  } catch {
    return null;
  }
}

export async function gatherLiveWebContext(userMessage: string): Promise<{
  contextText: string;
  sources: GroundingSource[];
}> {
  const urls = extractUrlsFromText(userMessage);
  const shouldSearch = needsLiveWebSearch(userMessage);

  if (urls.length === 0 && !shouldSearch) {
    return { contextText: "", sources: [] };
  }

  const cleanQuery = userMessage
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b(ultron|boss|batao|kya|hai|please|tell me|check)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim() || userMessage;

  const [siteResults, newsResults, ddgResult] = await Promise.all([
    Promise.all(urls.map((u) => fetchWebsiteSnippet(u))),
    shouldSearch ? fetchGoogleNewsRss(cleanQuery, 6) : Promise.resolve([]),
    shouldSearch ? fetchDuckDuckGoInstant(cleanQuery) : Promise.resolve(null),
  ]);

  const sections: string[] = [];
  const sources: GroundingSource[] = [];
  const seenUrls = new Set<string>();

  for (const site of siteResults) {
    if (!site) continue;
    sections.push(
      `LIVE WEBSITE CONTENT (${site.title} - ${site.url}):\n${site.excerpt}`
    );
    if (!seenUrls.has(site.url)) {
      seenUrls.add(site.url);
      sources.push({ title: site.title, url: site.url });
    }
  }

  if (ddgResult) {
    sections.push(
      `LIVE WEB SUMMARY (${ddgResult.heading}): ${ddgResult.abstract}`
    );
    if (ddgResult.url && !seenUrls.has(ddgResult.url)) {
      seenUrls.add(ddgResult.url);
      sources.push({ title: ddgResult.heading, url: ddgResult.url });
    }
  }

  if (newsResults.length > 0) {
    sections.push(
      "LIVE NEWS HEADLINES:\n" +
        newsResults
          .map(
            (n, idx) =>
              `${idx + 1}. ${n.title} (${n.source}${
                n.pubDate ? `, ${n.pubDate}` : ""
              })`
          )
          .join("\n")
    );
    for (const n of newsResults.slice(0, 4)) {
      if (!seenUrls.has(n.link)) {
        seenUrls.add(n.link);
        sources.push({ title: `${n.source}: ${n.title}`, url: n.link });
      }
    }
  }

  return {
    contextText: sections.join("\n\n"),
    sources,
  };
}
