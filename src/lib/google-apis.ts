import { isExplicitMediaTitle, isExplicitOrAdultQuery } from "./pg13";
import type {
  CalendarEventItem,
  SearchConsoleDailyPoint,
  SearchConsoleDashboard,
  SearchConsolePeriodTotals,
  SearchConsoleRisingQuery,
  SearchConsoleRow,
  SearchConsoleSite,
  YouTubeChannelStats,
  YouTubeCommentItem,
  YouTubeGrowthAudit,
  YouTubeVideoItem,
} from "./types";

function getTimeZoneOffsetString(timeZone: string, date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset",
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
    const match = tzPart.match(/GMT([+-]\d{2}:\d{2})/);
    return match ? match[1] : "+00:00";
  } catch {
    return "+00:00";
  }
}

export function getTodayBoundsInTimeZone(timeZone: string): {
  timeMin: string;
  timeMax: string;
  dateLabel: string;
} {
  const now = new Date();
  let dateLabel = now.toISOString().slice(0, 10);
  try {
    dateLabel = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    // Fallback to UTC dateLabel
  }

  const offset = getTimeZoneOffsetString(timeZone, now);
  return {
    timeMin: `${dateLabel}T00:00:00${offset}`,
    timeMax: `${dateLabel}T23:59:59${offset}`,
    dateLabel,
  };
}

export async function fetchTodayCalendarEvents(
  accessToken: string,
  timeZone = "Asia/Kolkata"
): Promise<CalendarEventItem[]> {
  const { timeMin, timeMax } = getTodayBoundsInTimeZone(timeZone);
  const url = new URL(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events"
  );
  url.searchParams.set("timeMin", timeMin);
  url.searchParams.set("timeMax", timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", "20");

  const resp = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Calendar API error (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      location?: string;
      htmlLink?: string;
      attendees?: Array<unknown>;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  };

  return (data.items || []).map((item) => ({
    id: item.id,
    summary: item.summary || "(Untitled Event)",
    start: item.start?.dateTime || item.start?.date || "",
    end: item.end?.dateTime || item.end?.date || "",
    location: item.location,
    htmlLink: item.htmlLink,
    attendeesCount: item.attendees?.length,
  }));
}

export async function createCalendarEvent(
  accessToken: string,
  input: {
    summary: string;
    startIso: string;
    endIso: string;
    description?: string;
    timeZone?: string;
  }
): Promise<{ id: string; htmlLink?: string; summary: string }> {
  const tz = input.timeZone || "Asia/Kolkata";
  const resp = await fetch(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: input.summary,
        description: input.description || "Scheduled by Ultron Assistant",
        start: { dateTime: input.startIso, timeZone: tz },
        end: { dateTime: input.endIso, timeZone: tz },
      }),
    }
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Calendar create error (${resp.status}): ${errText}`);
  }

  const created = (await resp.json()) as {
    id: string;
    htmlLink?: string;
    summary?: string;
  };
  return {
    id: created.id,
    htmlLink: created.htmlLink,
    summary: created.summary || input.summary,
  };
}

function parseIsoDurationSeconds(iso?: string): number | undefined {
  if (!iso) return undefined;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return undefined;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const sec = Number(m[3] || 0);
  return h * 3600 + min * 60 + sec;
}

export function computeYouTubeGrowthAudit(
  videos: YouTubeVideoItem[]
): YouTubeGrowthAudit {
  if (videos.length === 0) {
    return {
      analyzedVideos: 0,
      avgViewsRecent: 0,
      avgEngagementPct: 0,
      shortsCount: 0,
      longFormCount: 0,
      shortsAvgViews: 0,
      longAvgViews: 0,
      topVideoTitle: "",
      topVideoViews: 0,
      weakVideoTitle: "",
      weakVideoViews: 0,
    };
  }

  let totalViews = 0;
  let engSum = 0;
  let shortsViews = 0;
  let shortsCount = 0;
  let longViews = 0;
  let longFormCount = 0;
  let top = videos[0];
  let weak = videos[0];

  for (const v of videos) {
    const views = Number(v.viewCount || 0);
    const eng = v.engagementRatePct ?? 0;
    totalViews += views;
    engSum += eng;
    if (v.isShort) {
      shortsCount++;
      shortsViews += views;
    } else {
      longFormCount++;
      longViews += views;
    }
    if (views > Number(top.viewCount || 0)) top = v;
    if (views < Number(weak.viewCount || 0)) weak = v;
  }

  return {
    analyzedVideos: videos.length,
    avgViewsRecent: Math.round(totalViews / videos.length),
    avgEngagementPct: Math.round((engSum / videos.length) * 100) / 100,
    shortsCount,
    longFormCount,
    shortsAvgViews: shortsCount > 0 ? Math.round(shortsViews / shortsCount) : 0,
    longAvgViews: longFormCount > 0 ? Math.round(longViews / longFormCount) : 0,
    topVideoTitle: top.title,
    topVideoViews: Number(top.viewCount || 0),
    weakVideoTitle: weak.title,
    weakVideoViews: Number(weak.viewCount || 0),
  };
}

export async function fetchYouTubeDashboard(accessToken: string): Promise<{
  channel: YouTubeChannelStats | null;
  videos: YouTubeVideoItem[];
  comments: YouTubeCommentItem[];
  audit: YouTubeGrowthAudit;
}> {
  const channelResp = await fetch(
    "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true",
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!channelResp.ok) {
    const errText = await channelResp.text();
    throw new Error(`YouTube channel error (${channelResp.status}): ${errText}`);
  }

  const channelJson = (await channelResp.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
      statistics?: {
        subscriberCount?: string;
        viewCount?: string;
        videoCount?: string;
      };
      contentDetails?: {
        relatedPlaylists?: { uploads?: string };
      };
    }>;
  };

  const ch = channelJson.items?.[0];
  if (!ch) {
    return {
      channel: null,
      videos: [],
      comments: [],
      audit: computeYouTubeGrowthAudit([]),
    };
  }

  const channel: YouTubeChannelStats = {
    channelId: ch.id,
    title: ch.snippet?.title || "My Channel",
    customUrl: ch.snippet?.customUrl,
    thumbnailUrl:
      ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url,
    subscriberCount: ch.statistics?.subscriberCount || "0",
    viewCount: ch.statistics?.viewCount || "0",
    videoCount: ch.statistics?.videoCount || "0",
  };

  const uploadsPlaylistId = ch.contentDetails?.relatedPlaylists?.uploads;
  const videos: YouTubeVideoItem[] = [];

  if (uploadsPlaylistId) {
    const plUrl = new URL(
      "https://www.googleapis.com/youtube/v3/playlistItems"
    );
    plUrl.searchParams.set("part", "snippet,contentDetails");
    plUrl.searchParams.set("playlistId", uploadsPlaylistId);
    plUrl.searchParams.set("maxResults", "15");

    const plResp = await fetch(plUrl.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (plResp.ok) {
      const plData = (await plResp.json()) as {
        items?: Array<{
          contentDetails?: { videoId?: string };
        }>;
      };
      const videoIds = (plData.items || [])
        .map((i) => i.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id));

      if (videoIds.length > 0) {
        const vUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
        vUrl.searchParams.set("part", "snippet,statistics,contentDetails");
        vUrl.searchParams.set("id", videoIds.join(","));

        const vResp = await fetch(vUrl.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (vResp.ok) {
          const vData = (await vResp.json()) as {
            items?: Array<{
              id: string;
              snippet?: {
                title?: string;
                description?: string;
                tags?: string[];
                publishedAt?: string;
                thumbnails?: { medium?: { url?: string } };
              };
              contentDetails?: {
                duration?: string;
              };
              statistics?: {
                viewCount?: string;
                likeCount?: string;
                commentCount?: string;
              };
            }>;
          };

          for (const v of vData.items || []) {
            const title = v.snippet?.title || "Untitled Video";
            const viewsNum = Number(v.statistics?.viewCount || 0);
            const likesNum = Number(v.statistics?.likeCount || 0);
            const commentsNum = Number(v.statistics?.commentCount || 0);
            const durationSec = parseIsoDurationSeconds(
              v.contentDetails?.duration
            );
            const isShort =
              (typeof durationSec === "number" && durationSec <= 62) ||
              /#shorts\b/i.test(title) ||
              /#shorts\b/i.test(v.snippet?.description || "");
            const engagementRatePct =
              viewsNum > 0
                ? Math.round(((likesNum + commentsNum) / viewsNum) * 10000) / 100
                : 0;

            videos.push({
              videoId: v.id,
              title,
              publishedAt: v.snippet?.publishedAt || "",
              thumbnailUrl: v.snippet?.thumbnails?.medium?.url,
              viewCount: v.statistics?.viewCount || "0",
              likeCount: v.statistics?.likeCount || "0",
              commentCount: v.statistics?.commentCount || "0",
              durationSec,
              isShort,
              tags: (v.snippet?.tags || []).slice(0, 10),
              descriptionSnippet: (v.snippet?.description || "").slice(0, 220),
              engagementRatePct,
            });
          }
        }
      }
    }
  }

  const videoTitleById = new Map(videos.map((v) => [v.videoId, v.title]));
  const comments: YouTubeCommentItem[] = [];

  const ctUrl = new URL(
    "https://www.googleapis.com/youtube/v3/commentThreads"
  );
  ctUrl.searchParams.set("part", "snippet");
  ctUrl.searchParams.set("allThreadsRelatedToChannelId", channel.channelId);
  ctUrl.searchParams.set("order", "relevance");
  ctUrl.searchParams.set("maxResults", "10");

  const ctResp = await fetch(ctUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (ctResp.ok) {
    const ctData = (await ctResp.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          videoId?: string;
          topLevelComment?: {
            id: string;
            snippet?: {
              authorDisplayName?: string;
              authorProfileImageUrl?: string;
              textDisplay?: string;
              textOriginal?: string;
              likeCount?: number;
              publishedAt?: string;
            };
          };
        };
      }>;
    };

    for (const thread of ctData.items || []) {
      const top = thread.snippet?.topLevelComment;
      if (!top?.snippet) continue;
      const vid = thread.snippet?.videoId || "";
      comments.push({
        commentId: top.id,
        threadId: thread.id,
        videoId: vid,
        videoTitle: videoTitleById.get(vid),
        authorDisplayName: top.snippet.authorDisplayName || "Viewer",
        authorProfileImageUrl: top.snippet.authorProfileImageUrl,
        textDisplay:
          top.snippet.textOriginal || top.snippet.textDisplay || "",
        likeCount: top.snippet.likeCount || 0,
        publishedAt: top.snippet.publishedAt || "",
      });
    }
  }

  return {
    channel,
    videos,
    comments,
    audit: computeYouTubeGrowthAudit(videos),
  };
}

export async function postYouTubeCommentReply(
  accessToken: string,
  parentId: string,
  textOriginal: string
): Promise<{ id: string; textOriginal: string }> {
  const resp = await fetch(
    "https://www.googleapis.com/youtube/v3/comments?part=snippet",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          parentId,
          textOriginal,
        },
      }),
    }
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`YouTube reply error (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as {
    id: string;
    snippet?: { textOriginal?: string };
  };

  return {
    id: data.id,
    textOriginal: data.snippet?.textOriginal || textOriginal,
  };
}

export interface YouTubePlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
}

export interface YouTubeLikedTrack {
  videoId: string;
  title: string;
  channelTitle: string;
  isMusic?: boolean;
}

export interface YouTubeSubscriptionSummary {
  channelId: string;
  title: string;
}

export interface YouTubeUserMusicContext {
  playlists: YouTubePlaylistSummary[];
  likedTracks: YouTubeLikedTrack[];
  subscriptions: YouTubeSubscriptionSummary[];
}

export async function fetchYouTubeUserMusicContext(
  accessToken: string,
  pg13 = true
): Promise<YouTubeUserMusicContext> {
  try {
    const plUrl = new URL("https://www.googleapis.com/youtube/v3/playlists");
    plUrl.searchParams.set("part", "snippet,contentDetails");
    plUrl.searchParams.set("mine", "true");
    plUrl.searchParams.set("maxResults", "10");

    const likeUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    likeUrl.searchParams.set("part", "snippet,contentDetails");
    likeUrl.searchParams.set("myRating", "like");
    likeUrl.searchParams.set("maxResults", "25");

    const subUrl = new URL(
      "https://www.googleapis.com/youtube/v3/subscriptions"
    );
    subUrl.searchParams.set("part", "snippet");
    subUrl.searchParams.set("mine", "true");
    subUrl.searchParams.set("order", "relevance");
    subUrl.searchParams.set("maxResults", "10");

    const [plResp, likeResp, subResp] = await Promise.all([
      fetch(plUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetch(likeUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetch(subUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    ]);

    const playlists: YouTubePlaylistSummary[] = [];
    if (plResp.ok) {
      const plData = (await plResp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: { title?: string };
          contentDetails?: { itemCount?: number };
        }>;
      };
      for (const item of plData.items || []) {
        if (item.id && item.snippet?.title) {
          playlists.push({
            id: item.id,
            title: item.snippet.title,
            itemCount: Number(item.contentDetails?.itemCount || 0),
          });
        }
      }
    }

    const parseIsoDurationSec = (iso?: string): number => {
      if (!iso) return 0;
      const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
      if (!m) return 0;
      return (
        Number(m[1] || 0) * 3600 +
        Number(m[2] || 0) * 60 +
        Number(m[3] || 0)
      );
    };

    const likedTracks: YouTubeLikedTrack[] = [];
    if (likeResp.ok) {
      const likeData = (await likeResp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            categoryId?: string;
          };
          contentDetails?: { duration?: string };
        }>;
      };
      for (const item of likeData.items || []) {
        if (item.id && item.snippet?.title) {
          const durationSec = parseIsoDurationSec(item.contentDetails?.duration);
          // Skip YouTube Shorts (< 90s) and require official Music category (10)
          if (durationSec > 0 && durationSec < 90) continue;
          const isMusic = item.snippet.categoryId === "10";
          if (!isMusic) continue;
          if (pg13 && isExplicitMediaTitle(item.snippet.title)) continue;
          likedTracks.push({
            videoId: item.id,
            title: item.snippet.title,
            channelTitle: item.snippet.channelTitle || "YouTube",
            isMusic: true,
          });
        }
      }
    }

    const subscriptions: YouTubeSubscriptionSummary[] = [];
    if (subResp.ok) {
      const subData = (await subResp.json()) as {
        items?: Array<{
          snippet?: {
            title?: string;
            resourceId?: { channelId?: string };
          };
        }>;
      };
      for (const item of subData.items || []) {
        const cid = item.snippet?.resourceId?.channelId;
        const title = item.snippet?.title;
        if (cid && title) {
          subscriptions.push({ channelId: cid, title });
        }
      }
    }

    return { playlists, likedTracks, subscriptions };
  } catch {
    return { playlists: [], likedTracks: [], subscriptions: [] };
  }
}

export async function fetchLatestUploadForChannel(
  accessToken: string,
  channelId: string
): Promise<{ videoId: string; title: string } | null> {
  try {
    const chUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
    chUrl.searchParams.set("part", "contentDetails");
    chUrl.searchParams.set("id", channelId);
    const chResp = await fetch(chUrl.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!chResp.ok) return null;
    const chData = (await chResp.json()) as {
      items?: Array<{
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    };
    const uploadsId =
      chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsId) return null;
    return await fetchFirstVideoInPlaylist(accessToken, uploadsId);
  } catch {
    return null;
  }
}

export async function fetchFirstVideoInPlaylist(
  accessToken: string,
  playlistId: string
): Promise<{ videoId: string; title: string } | null> {
  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("playlistId", playlistId);
    url.searchParams.set("maxResults", "5");

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      items?: Array<{
        snippet?: {
          title?: string;
          resourceId?: { videoId?: string };
        };
      }>;
    };
    const firstValid = (data.items || []).find(
      (i) => i.snippet?.resourceId?.videoId
    );
    if (!firstValid?.snippet?.resourceId?.videoId) return null;
    return {
      videoId: firstValid.snippet.resourceId.videoId,
      title: firstValid.snippet.title || "Playlist Track",
    };
  } catch {
    return null;
  }
}

const YT_TRENDING_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedYtTrendingMusic: {
  expiresAt: number;
  items: Array<{ videoId: string; title: string; channelTitle?: string }>;
} | null = null;

/**
 * Fetches live India YouTube Trending Music videos via YouTube Data API v3 (`chart=mostPopular`).
 */
export async function fetchYouTubeTrendingMusicIndia(
  accessToken: string,
  pg13 = true
): Promise<Array<{ videoId: string; title: string; channelTitle?: string }>> {
  if (cachedYtTrendingMusic && Date.now() < cachedYtTrendingMusic.expiresAt) {
    return pg13
      ? cachedYtTrendingMusic.items.filter(
          (i) => !isExplicitMediaTitle(i.title)
        )
      : cachedYtTrendingMusic.items;
  }
  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("chart", "mostPopular");
    url.searchParams.set("regionCode", "IN");
    url.searchParams.set("videoCategoryId", "10");
    url.searchParams.set("maxResults", "18");

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(2200),
    });
    if (!resp.ok) return [];

    const data = (await resp.json()) as {
      items?: Array<{
        id?: string;
        snippet?: { title?: string; channelTitle?: string };
      }>;
    };
    const items = (data.items || [])
      .filter((it) => Boolean(it.id && it.snippet?.title))
      .map((it) => ({
        videoId: it.id!,
        title: it.snippet!.title!.trim(),
        channelTitle: it.snippet?.channelTitle?.trim(),
      }));

    if (items.length > 0) {
      cachedYtTrendingMusic = {
        expiresAt: Date.now() + YT_TRENDING_CACHE_TTL_MS,
        items,
      };
    }

    return pg13
      ? items.filter((i) => !isExplicitMediaTitle(i.title))
      : items;
  } catch {
    return [];
  }
}

export async function resolvePublicYouTubeVideoId(
  query: string,
  pg13 = true,
  options?: { preferRecent?: boolean }
): Promise<{ videoId: string; title: string } | null> {
  const fetchOnce = async (
    qText: string,
    extraParam = ""
  ): Promise<{ videoId: string; title: string } | null> => {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
      qText
    )}${extraParam}`;
    const resp = await fetch(searchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "en-IN,en;q=0.9",
      },
      signal: AbortSignal.timeout(1800),
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const matches = Array.from(
      html.matchAll(
        /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,600}?"title":\{"runs":\[\{"text":"([^"\\]{1,120})"/g
      )
    );
    for (const m of matches) {
      const videoId = m[1];
      const title = m[2];
      if (!videoId) continue;
      if (pg13 && isExplicitMediaTitle(title)) continue;
      return { videoId, title: title || qText };
    }
    const fallbackId = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/)?.[1];
    return fallbackId ? { videoId: fallbackId, title: qText } : null;
  };

  try {
    const clean = query.trim();
    if (!clean) return null;
    if (pg13 && isExplicitOrAdultQuery(clean)) return null;

    if (options?.preferRecent) {
      // YouTube filter sp=EgIIBQ%3D%3D ("This year") surfaces current trending/new releases first
      const recentHit = await fetchOnce(clean, "&sp=EgIIBQ%253D%253D");
      if (recentHit) return recentHit;
    }

    return await fetchOnce(clean);
  } catch {
    return null;
  }
}

export async function searchYouTubePlayableTrack(
  accessToken: string,
  query: string,
  pg13 = true,
  options?: { preferRecent?: boolean; recentDays?: number }
): Promise<{ videoId: string; title: string } | null> {
  const runSearch = async (
    qText: string,
    preferRecent: boolean
  ): Promise<{ videoId: string; title: string } | null> => {
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("regionCode", "IN");
    url.searchParams.set("safeSearch", pg13 ? "strict" : "moderate");
    url.searchParams.set("maxResults", pg13 ? "5" : "2");
    url.searchParams.set("q", qText);
    if (preferRecent) {
      const days = options?.recentDays ?? 180;
      const sinceIso = new Date(
        Date.now() - days * 24 * 60 * 60 * 1000
      ).toISOString();
      url.searchParams.set("publishedAfter", sinceIso);
      url.searchParams.set("order", "viewCount");
    }

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(2200),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string };
      }>;
    };
    const candidates = (data.items || []).filter((it) => Boolean(it?.id?.videoId));
    const top = pg13
      ? candidates.find(
          (it) => !isExplicitMediaTitle(it.snippet?.title || "")
        ) || null
      : candidates[0];
    if (!top?.id?.videoId) return null;
    return {
      videoId: top.id.videoId,
      title: top.snippet?.title || qText,
    };
  };

  try {
    const clean = query.trim();
    if (!clean) return null;
    if (pg13 && isExplicitOrAdultQuery(clean)) return null;

    if (options?.preferRecent) {
      const recent = await runSearch(clean, true);
      if (recent) return recent;
    }
    return await runSearch(clean, false);
  } catch {
    return null;
  }
}

interface RawGscRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

function formatGscDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function shiftUtcDays(base: Date, deltaDays: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d;
}

export async function fetchSearchConsoleSites(
  accessToken: string
): Promise<SearchConsoleSite[]> {
  const resp = await fetch(
    "https://searchconsole.googleapis.com/webmasters/v3/sites",
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Search Console sites error (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as {
    siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
  };

  return (data.siteEntry || [])
    .filter(
      (s): s is { siteUrl: string; permissionLevel?: string } =>
        Boolean(s.siteUrl && s.permissionLevel !== "siteUnverifiedUser")
    )
    .map((s) => ({
      siteUrl: s.siteUrl,
      permissionLevel: s.permissionLevel || "siteRestrictedUser",
    }))
    .sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

async function queryGscAnalytics(
  accessToken: string,
  siteUrl: string,
  body: {
    startDate: string;
    endDate: string;
    dimensions: Array<"date" | "query" | "page">;
    rowLimit: number;
  }
): Promise<RawGscRow[]> {
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    siteUrl
  )}/searchAnalytics/query`;

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Search Console query error (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as { rows?: RawGscRow[] };
  return data.rows || [];
}

function summarizeDailyTotals(
  rows: RawGscRow[],
  startDate: string,
  endDate: string
): SearchConsolePeriodTotals {
  let clicks = 0;
  let impressions = 0;
  let weightedPos = 0;

  for (const r of rows) {
    const imp = r.impressions || 0;
    clicks += r.clicks || 0;
    impressions += imp;
    weightedPos += (r.position || 0) * imp;
  }

  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? weightedPos / impressions : 0,
    startDate,
    endDate,
  };
}

function mapGscRows(rows: RawGscRow[]): SearchConsoleRow[] {
  return rows.map((r) => ({
    key: r.keys?.[0] || "(unknown)",
    clicks: r.clicks || 0,
    impressions: r.impressions || 0,
    ctr: r.ctr || 0,
    position: r.position || 0,
  }));
}

export async function fetchSearchConsoleDashboard(
  accessToken: string,
  requestedSiteUrl?: string,
  rawDays = 7
): Promise<SearchConsoleDashboard> {
  const days = Math.min(90, Math.max(3, Math.round(rawDays)));
  const sites = await fetchSearchConsoleSites(accessToken);

  const selectedSiteUrl =
    (requestedSiteUrl &&
      sites.find((s) => s.siteUrl === requestedSiteUrl)?.siteUrl) ||
    sites[0]?.siteUrl ||
    "";

  const now = new Date();
  // Include up to today UTC so freshest finalized/recent GSC rows appear
  const currentEnd = formatGscDate(now);
  const currentStart = formatGscDate(shiftUtcDays(now, -days));
  const prevEnd = formatGscDate(shiftUtcDays(now, -days - 1));
  const prevStart = formatGscDate(shiftUtcDays(now, -days * 2 - 1));

  if (!selectedSiteUrl) {
    const emptyCurrent: SearchConsolePeriodTotals = {
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      startDate: currentStart,
      endDate: currentEnd,
    };
    return {
      sites: [],
      selectedSiteUrl: "",
      days,
      current: emptyCurrent,
      previous: { ...emptyCurrent, startDate: prevStart, endDate: prevEnd },
      clicksDelta: 0,
      clicksDeltaPct: null,
      impressionsDelta: 0,
      daily: [],
      topQueries: [],
      topPages: [],
      quickWinQueries: [],
      risingQueries: [],
    };
  }

  const [currDailyRaw, prevDailyRaw, currQueriesRaw, prevQueriesRaw, currPagesRaw] =
    await Promise.all([
      queryGscAnalytics(accessToken, selectedSiteUrl, {
        startDate: currentStart,
        endDate: currentEnd,
        dimensions: ["date"],
        rowLimit: days + 2,
      }),
      queryGscAnalytics(accessToken, selectedSiteUrl, {
        startDate: prevStart,
        endDate: prevEnd,
        dimensions: ["date"],
        rowLimit: days + 2,
      }),
      queryGscAnalytics(accessToken, selectedSiteUrl, {
        startDate: currentStart,
        endDate: currentEnd,
        dimensions: ["query"],
        rowLimit: 50,
      }),
      queryGscAnalytics(accessToken, selectedSiteUrl, {
        startDate: prevStart,
        endDate: prevEnd,
        dimensions: ["query"],
        rowLimit: 100,
      }),
      queryGscAnalytics(accessToken, selectedSiteUrl, {
        startDate: currentStart,
        endDate: currentEnd,
        dimensions: ["page"],
        rowLimit: 25,
      }),
    ]);

  const current = summarizeDailyTotals(currDailyRaw, currentStart, currentEnd);
  const previous = summarizeDailyTotals(prevDailyRaw, prevStart, prevEnd);
  const clicksDelta = current.clicks - previous.clicks;
  const clicksDeltaPct =
    previous.clicks > 0
      ? Math.round((clicksDelta / previous.clicks) * 1000) / 10
      : null;

  const daily: SearchConsoleDailyPoint[] = currDailyRaw
    .map((r) => ({
      date: r.keys?.[0] || "",
      clicks: r.clicks || 0,
      impressions: r.impressions || 0,
      ctr: r.ctr || 0,
      position: r.position || 0,
    }))
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const allQueries = mapGscRows(currQueriesRaw);
  const topQueries = [...allQueries]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 12);

  const topPages = mapGscRows(currPagesRaw)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 10);

  const quickWinQueries = allQueries
    .filter(
      (q) =>
        q.impressions >= 15 &&
        (q.ctr < 0.045 || (q.position >= 5 && q.position <= 28))
    )
    .sort(
      (a, b) =>
        b.impressions * (1 - b.ctr) - a.impressions * (1 - a.ctr)
    )
    .slice(0, 8);

  const prevClicksByQuery = new Map<string, number>(
    prevQueriesRaw.map((r) => [r.keys?.[0] || "", r.clicks || 0])
  );
  const risingQueries: SearchConsoleRisingQuery[] = allQueries
    .map((q) => {
      const prevClicks = prevClicksByQuery.get(q.key) || 0;
      return {
        query: q.key,
        recentClicks: q.clicks,
        prevClicks,
        gain: q.clicks - prevClicks,
        impressions: q.impressions,
        position: q.position,
      };
    })
    .filter((r) => r.recentClicks > 0 && r.gain > 0)
    .sort((a, b) => b.gain - a.gain || b.recentClicks - a.recentClicks)
    .slice(0, 8);

  return {
    sites,
    selectedSiteUrl,
    days,
    current,
    previous,
    clicksDelta,
    clicksDeltaPct,
    impressionsDelta: current.impressions - previous.impressions,
    daily,
    topQueries,
    topPages,
    quickWinQueries,
    risingQueries,
  };
}

export interface SearchConsoleChatSiteOverview {
  siteUrl: string;
  clicks: number;
  impressions: number;
  latestDate: string | null;
  latestClicks: number;
  latestImpressions: number;
}

export interface SearchConsoleChatSummary {
  sitesCount: number;
  overviews: SearchConsoleChatSiteOverview[];
  primaryDashboard: SearchConsoleDashboard;
}

function normalizeSiteMatchToken(siteUrl: string): string {
  return siteUrl
    .toLowerCase()
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");
}

export async function fetchSearchConsoleChatSummary(
  accessToken: string,
  userMessage: string,
  rawDays = 7
): Promise<SearchConsoleChatSummary> {
  const days = Math.min(90, Math.max(3, Math.round(rawDays)));
  const sites = await fetchSearchConsoleSites(accessToken);
  if (sites.length === 0) {
    const empty = await fetchSearchConsoleDashboard(accessToken, undefined, days);
    return {
      sitesCount: 0,
      overviews: [],
      primaryDashboard: empty,
    };
  }

  const now = new Date();
  const startDate = formatGscDate(shiftUtcDays(now, -days));
  const endDate = formatGscDate(now);

  const inspectedSites = sites.slice(0, 6);
  const overviews = await Promise.all(
    inspectedSites.map(async (site): Promise<SearchConsoleChatSiteOverview> => {
      try {
        const dailyRows = await queryGscAnalytics(accessToken, site.siteUrl, {
          startDate,
          endDate,
          dimensions: ["date"],
          rowLimit: days + 3,
        });
        const sorted = [...dailyRows].sort((a, b) =>
          (b.keys?.[0] || "").localeCompare(a.keys?.[0] || "")
        );
        const latest = sorted[0];
        let clicks = 0;
        let impressions = 0;
        for (const r of dailyRows) {
          clicks += r.clicks || 0;
          impressions += r.impressions || 0;
        }
        return {
          siteUrl: site.siteUrl,
          clicks,
          impressions,
          latestDate: latest?.keys?.[0] || null,
          latestClicks: latest?.clicks || 0,
          latestImpressions: latest?.impressions || 0,
        };
      } catch {
        return {
          siteUrl: site.siteUrl,
          clicks: 0,
          impressions: 0,
          latestDate: null,
          latestClicks: 0,
          latestImpressions: 0,
        };
      }
    })
  );

  const msgLower = userMessage.toLowerCase();
  const explicitlyNamed = inspectedSites.find((s) => {
    const tok = normalizeSiteMatchToken(s.siteUrl);
    return tok.length >= 3 && msgLower.includes(tok);
  });

  const bestByTraffic = [...overviews].sort(
    (a, b) => b.clicks - a.clicks || b.impressions - a.impressions
  )[0];

  const chosenSiteUrl =
    explicitlyNamed?.siteUrl || bestByTraffic?.siteUrl || sites[0].siteUrl;

  const primaryDashboard = await fetchSearchConsoleDashboard(
    accessToken,
    chosenSiteUrl,
    days
  );

  return {
    sitesCount: sites.length,
    overviews,
    primaryDashboard,
  };
}
