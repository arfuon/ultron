import { isExplicitOrAdultQuery } from "./pg13";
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
  /\b(news|khabar|headlines?|latest|today|aaj|live|current|recent|trending|trend|trends|research|competitor|market|viral|update|weather|mausam|temperature|barish|rain|forecast|stock|share|nifty|sensex|price|rate|bitcoin|crypto|usd|inr|dollar|euro|pound|exchange|match|score|cricket|ipl|election|governor|minister|president|ceo|founder|capital|population|website|web|search|google|find|lookup|explain|define|meaning|compare|difference|who\s+is|what\s+is|when\s+did|where\s+is|why\s+is|how\s+to|how\s+many|how\s+much|kaun|kab|kahan|kaise|kitna|kitni|kitne|kya\s+hota|kya\s+hai|batao|bataye|samjhao|who\s+won|kisne\s+jeeta|2025|2026|2027)\b|\?/i;

const NON_SEARCH_CHAT_RE =
  /^(?:hi|hello|hey|namaste|kya haal|kaise ho|how are you|good morning|good night|thanks|thank you|shukriya|ok|okay|bye)\b|\b(reminder|remind me|yaad dilana|yaad dila|meeting set|schedule meeting|mera naam|my name is|yaad rakhna)\b/i;

export function needsLiveWebSearch(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (NON_SEARCH_CHAT_RE.test(clean) && !/\b(news|weather|mausam|price|search|google)\b/i.test(clean)) {
    return false;
  }
  return LIVE_WEB_INTENT_RE.test(clean);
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

export async function fetchWebsiteSnippet(rawUrl: string): Promise<{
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
      signal: AbortSignal.timeout(2200),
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
      signal: AbortSignal.timeout(2000),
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
      signal: AbortSignal.timeout(1200),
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

async function fetchWikipediaSummary(query: string): Promise<{
  title: string;
  extract: string;
  url: string;
} | null> {
  try {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrsearch", query);
    url.searchParams.set("gsrlimit", "2");
    url.searchParams.set("prop", "extracts");
    url.searchParams.set("exintro", "1");
    url.searchParams.set("explaintext", "1");
    url.searchParams.set("exsentences", "4");
    url.searchParams.set("format", "json");

    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "UltronAssistant/1.0" },
      signal: AbortSignal.timeout(1800),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; extract?: string; index?: number }
        >;
      };
    };

    const pages = Object.values(data.query?.pages || {})
      .filter((p) => p.title && p.extract && p.extract.trim().length > 40)
      .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

    if (pages.length === 0) return null;
    const top = pages[0];
    return {
      title: top.title!,
      extract: top.extract!.trim().slice(0, 1000),
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(
        top.title!.replace(/\s+/g, "_")
      )}`,
    };
  } catch {
    return null;
  }
}

const WMO_CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  80: "Rain showers",
  95: "Thunderstorm",
};

async function fetchLiveWeather(query: string): Promise<string | null> {
  if (!/\b(weather|mausam|temperature|temp|barish|rain|forecast|garmi|sardi)\b/i.test(query)) {
    return null;
  }
  try {
    const preMatch = query.match(
      /\b([a-zA-Z]{3,})\s+(?:ka|ki|ke|mein|me)\s+(?:weather|mausam|temperature|temp|barish|rain|forecast)\b/i
    )?.[1];
    const postMatch = query.match(
      /\b(?:in|at|of)\s+([a-zA-Z]{3,}(?:\s+[a-zA-Z]{3,})?)/i
    )?.[1];
    const cityMatch = preMatch || postMatch || "";
    const city =
      cityMatch &&
      !/^(today|aaj|kal|tomorrow|now|abhi|weather|mausam|kya|hai)$/i.test(
        cityMatch
      )
        ? cityMatch
        : "New Delhi";

    const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
    geoUrl.searchParams.set("name", city);
    geoUrl.searchParams.set("count", "1");
    geoUrl.searchParams.set("language", "en");
    geoUrl.searchParams.set("format", "json");

    const geoResp = await fetch(geoUrl.toString(), {
      signal: AbortSignal.timeout(1400),
    });
    if (!geoResp.ok) return null;
    const geoJson = (await geoResp.json()) as {
      results?: Array<{
        name: string;
        country?: string;
        latitude: number;
        longitude: number;
      }>;
    };
    const loc = geoJson.results?.[0];
    if (!loc) return null;

    const wxUrl = new URL("https://api.open-meteo.com/v1/forecast");
    wxUrl.searchParams.set("latitude", String(loc.latitude));
    wxUrl.searchParams.set("longitude", String(loc.longitude));
    wxUrl.searchParams.set(
      "current",
      "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m"
    );

    const wxResp = await fetch(wxUrl.toString(), {
      signal: AbortSignal.timeout(1400),
    });
    if (!wxResp.ok) return null;
    const wx = (await wxResp.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
    };
    if (!wx.current) return null;
    const desc = WMO_CODES[wx.current.weather_code ?? 0] || "Current conditions";
    return `LIVE WEATHER (${loc.name}${loc.country ? `, ${loc.country}` : ""}): ${wx.current.temperature_2m}°C, ${desc}, Humidity ${wx.current.relative_humidity_2m}%, Wind ${wx.current.wind_speed_10m} km/h.`;
  } catch {
    return null;
  }
}

async function fetchLiveForexRate(query: string): Promise<string | null> {
  if (!/\b(usd|eur|gbp|jpy|aud|cad|inr|dollar|euro|pound|rupee|exchange rate|forex|currency)\b/i.test(query)) {
    return null;
  }
  try {
    const resp = await fetch(
      "https://api.frankfurter.app/latest?from=USD&to=INR,EUR,GBP,JPY",
      { signal: AbortSignal.timeout(1200) }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      date?: string;
      rates?: Record<string, number>;
    };
    if (!data.rates) return null;
    return `LIVE FOREX RATES (${data.date || "latest"}, Base 1 USD): INR ${data.rates.INR}, EUR ${data.rates.EUR}, GBP ${data.rates.GBP}, JPY ${data.rates.JPY}.`;
  } catch {
    return null;
  }
}

const QUERY_STOPWORDS_RE =
  /\b(ultron|boss|please|tell|me|check|search|google|find|lookup|explain|define|short|brief|detail|details|about|what|who|when|where|why|how|which|is|are|was|were|the|in|on|at|of|for|to|batao|bataiye|bata|samjhao|mujhe|aap|tum|yaar|bhai|zara|kya|kaun|kab|kahan|kaise|kitna|kitni|kitne|hota|hoti|hote|hain|hai|ho|tha|thi|the|me|mein|ko|ka|ki|ke|se|par|pe|aaj|abhi|ab|karo|hindi|hinglish)\b/gi;

export function buildSearchQuery(raw: string): string {
  const cleaned = raw
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(QUERY_STOPWORDS_RE, " ")
    .replace(/[?!.,;:'"()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 2 ? cleaned : raw.trim();
}

export async function gatherLiveWebContext(
  userMessage: string,
  pg13 = true
): Promise<{
  contextText: string;
  sources: GroundingSource[];
}> {
  if (pg13 && isExplicitOrAdultQuery(userMessage)) {
    return { contextText: "", sources: [] };
  }
  const urls = extractUrlsFromText(userMessage);
  const shouldSearch = needsLiveWebSearch(userMessage);

  if (urls.length === 0 && !shouldSearch) {
    return { contextText: "", sources: [] };
  }

  const cleanQuery = buildSearchQuery(userMessage);

  const [siteResults, newsResults, ddgResult, wikiResult, weatherResult, forexResult] =
    await Promise.all([
      Promise.all(urls.map((u) => fetchWebsiteSnippet(u))),
      shouldSearch ? fetchGoogleNewsRss(cleanQuery, 5) : Promise.resolve([]),
      shouldSearch ? fetchDuckDuckGoInstant(cleanQuery) : Promise.resolve(null),
      shouldSearch ? fetchWikipediaSummary(cleanQuery) : Promise.resolve(null),
      shouldSearch ? fetchLiveWeather(userMessage) : Promise.resolve(null),
      shouldSearch ? fetchLiveForexRate(userMessage) : Promise.resolve(null),
    ]);

  const sections: string[] = [];
  const sources: GroundingSource[] = [];
  const seenUrls = new Set<string>();

  if (weatherResult) {
    sections.push(weatherResult);
  }
  if (forexResult) {
    sections.push(forexResult);
  }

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

  if (wikiResult) {
    sections.push(
      `WIKIPEDIA SUMMARY (${wikiResult.title}): ${wikiResult.extract}`
    );
    if (!seenUrls.has(wikiResult.url)) {
      seenUrls.add(wikiResult.url);
      sources.push({ title: `Wikipedia: ${wikiResult.title}`, url: wikiResult.url });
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
