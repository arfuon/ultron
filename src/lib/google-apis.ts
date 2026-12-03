import type {
  CalendarEventItem,
  YouTubeChannelStats,
  YouTubeCommentItem,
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

export async function fetchYouTubeDashboard(accessToken: string): Promise<{
  channel: YouTubeChannelStats | null;
  videos: YouTubeVideoItem[];
  comments: YouTubeCommentItem[];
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
    return { channel: null, videos: [], comments: [] };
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
    plUrl.searchParams.set("maxResults", "6");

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
        vUrl.searchParams.set("part", "snippet,statistics");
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
                publishedAt?: string;
                thumbnails?: { medium?: { url?: string } };
              };
              statistics?: {
                viewCount?: string;
                likeCount?: string;
                commentCount?: string;
              };
            }>;
          };

          for (const v of vData.items || []) {
            videos.push({
              videoId: v.id,
              title: v.snippet?.title || "Untitled Video",
              publishedAt: v.snippet?.publishedAt || "",
              thumbnailUrl: v.snippet?.thumbnails?.medium?.url,
              viewCount: v.statistics?.viewCount || "0",
              likeCount: v.statistics?.likeCount || "0",
              commentCount: v.statistics?.commentCount || "0",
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

  return { channel, videos, comments };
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
