import {
  resolveFacebookInstagramAccount,
  type InstagramApiHostMode,
} from "./instagram-oauth";
import type {
  InstagramDashboard,
  InstagramGrowthAudit,
  InstagramMediaItem,
  InstagramProfileStats,
} from "./types";

interface RawIgMedia {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  permalink?: string;
  thumbnail_url?: string;
  media_url?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
}

interface RawIgInsightMetric {
  name?: string;
  values?: Array<{ value?: number }>;
}

interface MediaInsightsValues {
  views?: number;
  reach?: number;
  saved?: number;
  shares?: number;
}

async function fetchMediaInsightsSafe(
  mediaId: string,
  accessToken: string,
  graphHost: string
): Promise<MediaInsightsValues> {
  const tryMetrics = async (metrics: string) => {
    const url = new URL(
      `${graphHost}/${encodeURIComponent(mediaId)}/insights`
    );
    url.searchParams.set("metric", metrics);
    url.searchParams.set("access_token", accessToken);
    const resp = await fetch(url.toString());
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: RawIgInsightMetric[] };
    const map: Record<string, number> = {};
    for (const item of json.data || []) {
      const val = item.values?.[0]?.value;
      if (item.name && typeof val === "number") {
        map[item.name] = val;
      }
    }
    return map;
  };

  let metricsMap = await tryMetrics("views,reach,saved,shares");
  if (!metricsMap) {
    metricsMap = await tryMetrics("plays,reach,saved,shares");
  }
  if (!metricsMap) {
    metricsMap = await tryMetrics("reach,saved,shares");
  }
  if (!metricsMap) return {};

  return {
    views: metricsMap.views ?? metricsMap.plays,
    reach: metricsMap.reach,
    saved: metricsMap.saved,
    shares: metricsMap.shares,
  };
}

function summarizePostLabel(m: InstagramMediaItem): string {
  const cleaned = m.caption.replace(/\s+/g, " ").trim();
  if (cleaned) {
    return cleaned.length > 56 ? `${cleaned.slice(0, 53)}...` : cleaned;
  }
  return `${m.mediaProductType || m.mediaType} (${m.timestamp.slice(0, 10)})`;
}

function countHashtags(text: string): number {
  const matches = text.match(/#[A-Za-z0-9_]+/g);
  return matches ? matches.length : 0;
}

export function computeInstagramGrowthAudit(
  media: InstagramMediaItem[],
  followersCount: number
): InstagramGrowthAudit {
  if (media.length === 0) {
    return {
      analyzedPosts: 0,
      avgViews: 0,
      avgReach: 0,
      avgLikes: 0,
      avgComments: 0,
      avgEngagementPct: 0,
      reelsCount: 0,
      carouselCount: 0,
      imageCount: 0,
      reelsAvgViews: 0,
      nonReelsAvgViews: 0,
      topPostLabel: "",
      topPostViews: 0,
      weakPostLabel: "",
      weakPostViews: 0,
      avgHashtagsPerPost: 0,
      bestPostingHoursIst: "Insufficient media history",
    };
  }

  let viewsSum = 0;
  let viewsCount = 0;
  let reachSum = 0;
  let reachCount = 0;
  let likesSum = 0;
  let commentsSum = 0;
  let engSum = 0;
  let hashtagSum = 0;

  let reelsCount = 0;
  let reelsViewsSum = 0;
  let reelsViewsItems = 0;
  let carouselCount = 0;
  let imageCount = 0;
  let nonReelsViewsSum = 0;
  let nonReelsViewsItems = 0;

  const scoreOf = (m: InstagramMediaItem) =>
    m.views ?? m.reach ?? m.likeCount * 10 + m.commentsCount * 20;

  let top = media[0];
  let weak = media[0];

  for (const m of media) {
    const s = scoreOf(m);
    if (s > scoreOf(top)) top = m;
    if (s < scoreOf(weak)) weak = m;

    likesSum += m.likeCount;
    commentsSum += m.commentsCount;
    engSum += m.engagementRatePct;
    hashtagSum += countHashtags(m.caption);

    const isReel =
      m.mediaProductType === "REELS" || m.mediaType === "VIDEO";
    if (typeof m.views === "number") {
      viewsSum += m.views;
      viewsCount++;
    }
    if (typeof m.reach === "number") {
      reachSum += m.reach;
      reachCount++;
    }

    if (isReel) {
      reelsCount++;
      const metric = m.views ?? m.reach;
      if (typeof metric === "number") {
        reelsViewsSum += metric;
        reelsViewsItems++;
      }
    } else {
      if (m.mediaType === "CAROUSEL_ALBUM") carouselCount++;
      else imageCount++;
      const metric = m.views ?? m.reach;
      if (typeof metric === "number") {
        nonReelsViewsSum += metric;
        nonReelsViewsItems++;
      }
    }
  }

  const topHalf = [...media]
    .sort((a, b) => scoreOf(b) - scoreOf(a))
    .slice(0, Math.max(1, Math.ceil(media.length / 2)));

  const hourCounts = new Map<number, number>();
  for (const m of topHalf) {
    if (!m.timestamp) continue;
    try {
      const hourStr = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        hour12: false,
      }).format(new Date(m.timestamp));
      const h = Number(hourStr);
      if (!Number.isNaN(h)) {
        hourCounts.set(h, (hourCounts.get(h) || 0) + 1);
      }
    } catch {
      // Ignore malformed timestamps
    }
  }

  const peakHours = [...hourCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([h]) => {
      const period = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:00 ${period} IST`;
    });

  void followersCount;

  return {
    analyzedPosts: media.length,
    avgViews: viewsCount > 0 ? Math.round(viewsSum / viewsCount) : 0,
    avgReach: reachCount > 0 ? Math.round(reachSum / reachCount) : 0,
    avgLikes: Math.round(likesSum / media.length),
    avgComments: Math.round((commentsSum / media.length) * 10) / 10,
    avgEngagementPct: Math.round((engSum / media.length) * 100) / 100,
    reelsCount,
    carouselCount,
    imageCount,
    reelsAvgViews:
      reelsViewsItems > 0 ? Math.round(reelsViewsSum / reelsViewsItems) : 0,
    nonReelsAvgViews:
      nonReelsViewsItems > 0
        ? Math.round(nonReelsViewsSum / nonReelsViewsItems)
        : 0,
    topPostLabel: summarizePostLabel(top),
    topPostViews: top.views ?? top.reach ?? top.likeCount,
    weakPostLabel: summarizePostLabel(weak),
    weakPostViews: weak.views ?? weak.reach ?? weak.likeCount,
    avgHashtagsPerPost: Math.round((hashtagSum / media.length) * 10) / 10,
    bestPostingHoursIst:
      peakHours.length > 0 ? peakHours.join(" & ") : "6:00 PM IST & 8:00 PM IST",
  };
}

export async function fetchInstagramDashboard(
  accessToken: string,
  options?: { userId?: string; apiMode?: InstagramApiHostMode }
): Promise<InstagramDashboard> {
  const isFacebookGraph =
    options?.apiMode === "facebook_graph" ||
    (!options?.apiMode && !accessToken.startsWith("IGAA"));
  const graphHost = isFacebookGraph
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  let resolvedUserId = options?.userId || "";
  if (isFacebookGraph && !resolvedUserId) {
    const resolved = await resolveFacebookInstagramAccount(accessToken);
    resolvedUserId = resolved.userId;
  }
  const accountNode =
    isFacebookGraph && resolvedUserId
      ? encodeURIComponent(resolvedUserId)
      : "me";

  const meUrl = new URL(`${graphHost}/${accountNode}`);
  meUrl.searchParams.set(
    "fields",
    isFacebookGraph
      ? "id,username,name,biography,profile_picture_url,followers_count,follows_count,media_count"
      : "user_id,id,username,name,account_type,biography,profile_picture_url,followers_count,follows_count,media_count"
  );
  meUrl.searchParams.set("access_token", accessToken);

  const meResp = await fetch(meUrl.toString());
  if (!meResp.ok) {
    const errText = await meResp.text();
    throw new Error(`Instagram profile error (${meResp.status}): ${errText}`);
  }

  const meData = (await meResp.json()) as {
    user_id?: string;
    id?: string;
    username?: string;
    name?: string;
    account_type?: string;
    biography?: string;
    profile_picture_url?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  };

  const profile: InstagramProfileStats = {
    userId: String(meData.user_id || meData.id || options?.userId || ""),
    username: meData.username || "creator",
    name: meData.name,
    accountType: meData.account_type || (isFacebookGraph ? "PROFESSIONAL" : undefined),
    biography: meData.biography,
    profilePictureUrl: meData.profile_picture_url,
    followersCount: Number(meData.followers_count || 0),
    followsCount: Number(meData.follows_count || 0),
    mediaCount: Number(meData.media_count || 0),
  };

  const mediaUrl = new URL(`${graphHost}/${accountNode}/media`);
  mediaUrl.searchParams.set(
    "fields",
    "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count"
  );
  mediaUrl.searchParams.set("limit", "15");
  mediaUrl.searchParams.set("access_token", accessToken);

  const mediaResp = await fetch(mediaUrl.toString());
  if (!mediaResp.ok) {
    const errText = await mediaResp.text();
    throw new Error(`Instagram media error (${mediaResp.status}): ${errText}`);
  }

  const mediaJson = (await mediaResp.json()) as { data?: RawIgMedia[] };
  const rawList = mediaJson.data || [];

  let anyInsightsLoaded = false;
  const media: InstagramMediaItem[] = await Promise.all(
    rawList.slice(0, 15).map(async (item, idx) => {
      const insights: MediaInsightsValues =
        idx < 12
          ? await fetchMediaInsightsSafe(item.id, accessToken, graphHost).catch(
              (): MediaInsightsValues => ({})
            )
          : {};
      if (
        typeof insights.views === "number" ||
        typeof insights.reach === "number"
      ) {
        anyInsightsLoaded = true;
      }

      const likeCount = Number(item.like_count || 0);
      const commentsCount = Number(item.comments_count || 0);
      const interactions =
        likeCount +
        commentsCount +
        Number(insights.saved || 0) +
        Number(insights.shares || 0);
      const denom =
        (insights.reach && insights.reach > 0 ? insights.reach : 0) ||
        (insights.views && insights.views > 0 ? insights.views : 0) ||
        (profile.followersCount > 0 ? profile.followersCount : 0);

      const engagementRatePct =
        denom > 0 ? Math.round((interactions / denom) * 10000) / 100 : 0;

      return {
        id: item.id,
        caption: item.caption || "",
        mediaType: item.media_type || "IMAGE",
        mediaProductType: item.media_product_type,
        permalink: item.permalink,
        thumbnailUrl: item.thumbnail_url || item.media_url,
        timestamp: item.timestamp || "",
        likeCount,
        commentsCount,
        views: insights.views,
        reach: insights.reach,
        saved: insights.saved,
        shares: insights.shares,
        engagementRatePct,
      };
    })
  );

  const audit = computeInstagramGrowthAudit(media, profile.followersCount);

  return {
    profile,
    media,
    audit,
    insightsWarning:
      rawList.length > 0 && !anyInsightsLoaded
        ? "Reach/Views insights require an Instagram Professional (Creator/Business) account with instagram_business_manage_insights permission."
        : undefined,
  };
}
