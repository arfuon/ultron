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
  /\b(news|khabar|headlines?|latest|today|aaj|live|current|recent|trending|trend|trends|research|competitor|market|viral|aajkal|charts?|top\s*songs?|hit\s*songs?|reels?|content\s*ideas?|update|updates|weather|mausam|temperature|barish|rain|forecast|stock|share|nifty|sensex|price|rate|gold|silver|petrol|diesel|bitcoin|crypto|usd|inr|dollar|euro|pound|exchange|ipo|budget|rbi|tax|match|score|cricket|ipl|election|governor|minister|president|ceo|founder|capital|population|website|web|internet|online|search|google|find|lookup|explain|define|meaning|compare|difference|jankari|info|details?|specs?|features?|review|launch|released?|winner|results?|movie|series|singer|album|lyrics|openai|anthropic|claude|gpt|gemini|apple|iphone|samsung|tesla|who\s+is|what\s+is|when\s+did|where\s+is|why\s+is|how\s+to|how\s+many|how\s+much|kaun|kab|kahan|kaise|kitna|kitni|kitne|kya\s+hota|kya\s+hai|batao|bata|bataye|batana|samjhao|who\s+won|kisne\s+jeeta|2024|2025|2026|2027)\b|\?/i;

export function isTrendingIntent(text: string): boolean {
  return /\b(trending|trend|trends|viral|latest|new|naya|nayi|naye|recent|chart|charts|top\s*songs?|hit\s*songs?|aajkal|abhi\s*kya|kya\s*chal\s*raha|popular)\b/i.test(
    text
  );
}

const NON_SEARCH_CHAT_RE =
  /^(?:hi|hello|hey|namaste|kya haal|kaise ho|how are you|good morning|good night|thanks|thank you|shukriya|ok|okay|bye)\b|\b(reminder|remind me|yaad dilana|yaad dila|meeting set|schedule meeting|mera naam|my name is|yaad rakhna)\b/i;

export function needsLiveWebSearch(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (
    NON_SEARCH_CHAT_RE.test(clean) &&
    !/\b(news|weather|mausam|price|rate|search|google|trending|viral|latest)\b/i.test(
      clean
    )
  ) {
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

export interface GoogleTrendItem {
  title: string;
  traffic?: string;
  newsTitle?: string;
  link?: string;
}

export interface ChartSongItem {
  title: string;
  artistName: string;
  url?: string;
  releaseDate?: string;
}

const TRENDS_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedGoogleTrends: { expiresAt: number; items: GoogleTrendItem[] } | null = null;
let cachedIndiaCharts: { expiresAt: number; items: ChartSongItem[] } | null = null;

/**
 * Fetches live Google Trends Daily RSS for India (geo=IN) with a 10-minute cache.
 */
export async function fetchGoogleTrendsIndia(limit = 12): Promise<GoogleTrendItem[]> {
  if (cachedGoogleTrends && Date.now() < cachedGoogleTrends.expiresAt) {
    return cachedGoogleTrends.items.slice(0, limit);
  }
  try {
    const resp = await fetch("https://trends.google.com/trending/rss?geo=IN", {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; UltronBot/1.0)" },
      signal: AbortSignal.timeout(1800),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const matches = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 16);
    const items: GoogleTrendItem[] = [];
    for (const m of matches) {
      const block = m[1];
      const title = decodeHtmlEntities(
        block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""
      ).trim();
      const traffic = decodeHtmlEntities(
        block.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/)?.[1] || ""
      ).trim();
      const newsTitle = decodeHtmlEntities(
        block.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1] || ""
      ).trim();
      const link = decodeHtmlEntities(
        block.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/)?.[1] ||
          block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ||
          ""
      ).trim();
      if (!title) continue;
      items.push({
        title,
        ...(traffic ? { traffic } : {}),
        ...(newsTitle ? { newsTitle } : {}),
        ...(link ? { link } : {}),
      });
    }
    if (items.length > 0) {
      cachedGoogleTrends = { expiresAt: Date.now() + TRENDS_CACHE_TTL_MS, items };
    }
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Fetches live India Top Most-Played Songs RSS JSON (10-minute cache).
 */
export async function fetchIndiaMusicCharts(limit = 18): Promise<ChartSongItem[]> {
  if (cachedIndiaCharts && Date.now() < cachedIndiaCharts.expiresAt) {
    return cachedIndiaCharts.items.slice(0, limit);
  }
  try {
    const resp = await fetch(
      "https://rss.applemarketingtools.com/api/v2/in/music/most-played/25/songs.json",
      {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; UltronBot/1.0)" },
        signal: AbortSignal.timeout(1800),
      }
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      feed?: {
        results?: Array<{
          name?: string;
          artistName?: string;
          url?: string;
          releaseDate?: string;
        }>;
      };
    };
    const items: ChartSongItem[] = (data.feed?.results || [])
      .filter((r) => Boolean(r.name && r.artistName))
      .map((r) => ({
        title: r.name!.trim(),
        artistName: r.artistName!.trim(),
        ...(r.url ? { url: r.url } : {}),
        ...(r.releaseDate ? { releaseDate: r.releaseDate } : {}),
      }));
    if (items.length > 0) {
      cachedIndiaCharts = { expiresAt: Date.now() + TRENDS_CACHE_TTL_MS, items };
    }
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Searches iTunes India catalog and returns tracks sorted newest-first by releaseDate
 * so "latest/trending song by Artist" finds new releases rather than old all-time hits.
 */
export async function searchItunesRecentTracks(
  query: string,
  limit = 8
): Promise<ChartSongItem[]> {
  const clean = query.trim();
  if (!clean) return [];
  try {
    const url = new URL("https://itunes.apple.com/search");
    url.searchParams.set("term", clean);
    url.searchParams.set("country", "IN");
    url.searchParams.set("media", "music");
    url.searchParams.set("entity", "song");
    url.searchParams.set("limit", "18");

    const resp = await fetch(url.toString(), {
      signal: AbortSignal.timeout(1800),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      results?: Array<{
        trackName?: string;
        artistName?: string;
        trackViewUrl?: string;
        releaseDate?: string;
      }>;
    };
    const rows = (data.results || [])
      .filter((r) => Boolean(r.trackName && r.artistName))
      .map((r) => ({
        title: r.trackName!.trim(),
        artistName: r.artistName!.trim(),
        url: r.trackViewUrl,
        releaseDate: r.releaseDate || "",
      }));

    // Deduplicate by lowercase song title and sort newest release first
    const seen = new Set<string>();
    const unique: ChartSongItem[] = [];
    rows.sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""));
    for (const item of rows) {
      const key = item.title.toLowerCase().replace(/\s*\([^)]*\)/g, "").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(item);
      if (unique.length >= limit) break;
    }
    return unique;
  } catch {
    return [];
  }
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

const WEB_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const webSearchCache = new Map<
  string,
  { expiresAt: number; items: WebSearchResult[] }
>();

function stripHtmlTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

async function searchBingRss(query: string, limit = 5): Promise<WebSearchResult[]> {
  try {
    const url = new URL("https://www.bing.com/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "rss");
    url.searchParams.set("setlang", "en-IN");

    const resp = await fetch(url.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(2000),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const matches = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(
      0,
      limit + 2
    );
    const results: WebSearchResult[] = [];
    for (const m of matches) {
      const block = m[1];
      const title = stripHtmlTags(
        block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""
      );
      const link = decodeHtmlEntities(
        block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || ""
      ).trim();
      const snippet = stripHtmlTags(
        block.match(/<description>([\s\S]*?)<\/description>/)?.[1] || ""
      );
      if (!title || !isSafePublicUrl(link)) continue;
      results.push({ title, url: link, snippet });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function searchDuckDuckGoHtml(
  query: string,
  limit = 5
): Promise<WebSearchResult[]> {
  try {
    const url = new URL("https://html.duckduckgo.com/html/");
    url.searchParams.set("q", query);
    url.searchParams.set("kl", "in-en");

    const resp = await fetch(url.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(2000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const blocks = html.split(/class="result__body"|class="links_main/i).slice(1);
    const results: WebSearchResult[] = [];
    for (const block of blocks) {
      const anchor = block.match(
        /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
      );
      if (!anchor) continue;
      let resolvedUrl = decodeHtmlEntities(anchor[1]).trim();
      if (resolvedUrl.startsWith("//")) {
        resolvedUrl = `https:${resolvedUrl}`;
      }
      if (resolvedUrl.includes("uddg=")) {
        try {
          const parsed = new URL(resolvedUrl, "https://duckduckgo.com");
          const uddg = parsed.searchParams.get("uddg");
          if (uddg) resolvedUrl = uddg;
        } catch {
          // Keep original href
        }
      }
      if (!isSafePublicUrl(resolvedUrl)) continue;
      const title = stripHtmlTags(anchor[2]);
      const snippetMatch = block.match(
        /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i
      );
      const snippet = snippetMatch ? stripHtmlTags(snippetMatch[1]) : "";
      if (!title) continue;
      results.push({ title, url: resolvedUrl, snippet });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Multi-engine real-time web search (Bing Search RSS + DuckDuckGo HTML) with 5-min cache.
 */
export async function searchLiveWeb(
  query: string,
  limit = 6
): Promise<WebSearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];
  const cacheKey = clean.toLowerCase();
  const hit = webSearchCache.get(cacheKey);
  if (hit && Date.now() < hit.expiresAt) {
    return hit.items.slice(0, limit);
  }

  const [bingItems, ddgItems] = await Promise.all([
    searchBingRss(clean, limit),
    searchDuckDuckGoHtml(clean, limit),
  ]);

  const seenUrls = new Set<string>();
  const merged: WebSearchResult[] = [];
  for (const item of [...bingItems, ...ddgItems]) {
    const normUrl = item.url.replace(/#.*$/, "").replace(/\/+$/, "");
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    merged.push(item);
    if (merged.length >= 10) break;
  }

  if (merged.length > 0) {
    if (webSearchCache.size > 80) {
      webSearchCache.clear();
    }
    webSearchCache.set(cacheKey, {
      expiresAt: Date.now() + WEB_SEARCH_CACHE_TTL_MS,
      items: merged,
    });
  }

  return merged.slice(0, limit);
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
  const wantsTrends = isTrendingIntent(userMessage);

  if (urls.length === 0 && !shouldSearch) {
    return { contextText: "", sources: [] };
  }

  const cleanQuery = buildSearchQuery(userMessage);

  const [
    siteResults,
    webResults,
    newsResults,
    ddgResult,
    wikiResult,
    weatherResult,
    forexResult,
    trendsIndia,
    indiaCharts,
  ] = await Promise.all([
    Promise.all(urls.map((u) => fetchWebsiteSnippet(u))),
    shouldSearch ? searchLiveWeb(cleanQuery, 6) : Promise.resolve([]),
    shouldSearch ? fetchGoogleNewsRss(cleanQuery, 5) : Promise.resolve([]),
    shouldSearch ? fetchDuckDuckGoInstant(cleanQuery) : Promise.resolve(null),
    shouldSearch ? fetchWikipediaSummary(cleanQuery) : Promise.resolve(null),
    shouldSearch ? fetchLiveWeather(userMessage) : Promise.resolve(null),
    shouldSearch ? fetchLiveForexRate(userMessage) : Promise.resolve(null),
    wantsTrends ? fetchGoogleTrendsIndia(10) : Promise.resolve([]),
    wantsTrends ? fetchIndiaMusicCharts(12) : Promise.resolve([]),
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

  if (webResults.length > 0) {
    sections.push(
      "LIVE WEB SEARCH RESULTS:\n" +
        webResults
          .map(
            (w, idx) =>
              `${idx + 1}. ${w.title} (${w.url})${w.snippet ? `\n   ${w.snippet}` : ""}`
          )
          .join("\n")
    );
    for (const w of webResults.slice(0, 4)) {
      if (!seenUrls.has(w.url)) {
        seenUrls.add(w.url);
        sources.push({ title: w.title, url: w.url });
      }
    }

    // Read top organic web page excerpt when user explicitly asks for deep details/specs/info
    if (
      urls.length === 0 &&
      webResults[0]?.url &&
      /\b(details?|specs?|features?|review|price|compare|jankari|info|explain|batao|bata)\b/i.test(
        userMessage
      )
    ) {
      const topSnippet = await fetchWebsiteSnippet(webResults[0].url);
      if (topSnippet?.excerpt) {
        sections.push(
          `TOP WEB RESULT PAGE EXCERPT (${topSnippet.title} - ${topSnippet.url}):\n${topSnippet.excerpt.slice(0, 1400)}`
        );
      }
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

  if (trendsIndia.length > 0) {
    sections.push(
      "LIVE GOOGLE TRENDS (INDIA RIGHT NOW):\n" +
        trendsIndia
          .map(
            (t, idx) =>
              `${idx + 1}. ${t.title}${t.traffic ? ` (${t.traffic} searches)` : ""}${
                t.newsTitle ? ` — ${t.newsTitle}` : ""
              }`
          )
          .join("\n")
    );
  }

  if (indiaCharts.length > 0) {
    sections.push(
      "LIVE INDIA TOP TRENDING SONGS (MUSIC CHARTS RIGHT NOW):\n" +
        indiaCharts
          .map(
            (c, idx) =>
              `${idx + 1}. ${c.title} — ${c.artistName}${
                c.releaseDate ? ` (${c.releaseDate.slice(0, 10)})` : ""
              }`
          )
          .join("\n")
    );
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
