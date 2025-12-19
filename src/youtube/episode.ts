import { youtubeApiRequest } from "./client";
import {
  NormalizedYouTubeVideo,
  YouTubeApiResponse,
  YouTubeVideoItem,
} from "./types";

function parseISODuration(value: string | undefined): number | null {
  if (!value) return null;

  const isoDurationRegex =
    /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;
  const match = value.match(isoDurationRegex);
  if (!match) {
    return null;
  }

  const [, years, months, weeks, days, hours, minutes, seconds] = match;
  const totalSeconds =
    Number(years ?? 0) * 31536000 +
    Number(months ?? 0) * 2592000 +
    Number(weeks ?? 0) * 604800 +
    Number(days ?? 0) * 86400 +
    Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0);

  return Number.isFinite(totalSeconds) ? totalSeconds : null;
}

export function normalizeVideo(item: YouTubeVideoItem): NormalizedYouTubeVideo {
  const duration = item.contentDetails?.duration ?? null;
  const durationSeconds = parseISODuration(duration ?? undefined);

  const statistics = {
    viewCount: item.statistics?.viewCount ? Number(item.statistics.viewCount) : null,
    likeCount: item.statistics?.likeCount ? Number(item.statistics.likeCount) : null,
    commentCount: item.statistics?.commentCount ? Number(item.statistics.commentCount) : null,
  };

  return {
    fetchedAt: new Date().toISOString(),
    id: item.id,
    url: `https://www.youtube.com/watch?v=${item.id}`,
    title: item.snippet?.title ?? "",
    description: item.snippet?.description ?? "",
    channelTitle: item.snippet?.channelTitle ?? null,
    publishedAt: item.snippet?.publishedAt ?? null,
    duration,
    durationSeconds,
    thumbnails: item.snippet?.thumbnails ?? {},
    tags: item.snippet?.tags ?? [],
    statistics,
    raw: item,
  };
}

export async function fetchYouTubeVideo(
  youtubeId: string,
  apiKey: string,
): Promise<YouTubeVideoItem> {
  const data = await youtubeApiRequest<YouTubeApiResponse>("videos", apiKey, {
    part: "snippet,contentDetails,statistics",
    id: youtubeId,
    maxResults: "1",
  });
  const item = data.items?.[0];

  if (!item) {
    throw new Error(`No video found for YouTube ID "${youtubeId}"`);
  }

  return item;
}
