import { youtubeApiRequest } from "./client";
import {
  ChannelDescriptor,
  NormalizedYouTubeChannel,
  PlaylistEntry,
  PlaylistFilters,
  YouTubeChannelListResponse,
  YouTubePlaylistItemsResponse,
  YouTubeSearchResponse,
} from "./types";

export function parseChannelDescriptor(input: string): ChannelDescriptor {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Channel input is required");
  }

  if (/^UC[\w-]{20,}$/.test(trimmed)) {
    return { kind: "id", value: trimmed };
  }

  if (trimmed.startsWith("@")) {
    return { kind: "handle", value: trimmed.replace(/^@+/, "") };
  }

  try {
    const url = new URL(trimmed);
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 0) {
      return { kind: "custom", value: trimmed };
    }
    const [first, second] = segments;
    const last = segments[segments.length - 1];

    if (first === "channel" && second) {
      return { kind: "id", value: second };
    }

    if (first === "user" && second) {
      return { kind: "username", value: second };
    }

    if (first === "c" && second) {
      return { kind: "custom", value: second };
    }

    if (first.startsWith("@")) {
      return { kind: "handle", value: first.replace(/^@+/, "") };
    }

    if (last?.startsWith("@")) {
      return { kind: "handle", value: last.replace(/^@+/, "") };
    }
  } catch {
    // ignore URL parsing errors; fall through to treat input as custom identifier
  }

  return { kind: "custom", value: trimmed };
}

export async function resolveChannelId(
  descriptor: ChannelDescriptor,
  apiKey: string,
): Promise<string> {
  if (descriptor.kind === "id") {
    return descriptor.value;
  }

  if (descriptor.kind === "handle") {
    const handle = descriptor.value.startsWith("@") ? descriptor.value : `@${descriptor.value}`;
    try {
      const response = await youtubeApiRequest<YouTubeChannelListResponse>("channels", apiKey, {
        part: "id",
        forHandle: handle,
        maxResults: "1",
      });
      const id = response.items?.[0]?.id;
      if (id) {
        return id;
      }
    } catch (error) {
      console.warn(
        `[youtube-channel] Failed to resolve channel via handle API, falling back to search: ${(error as Error).message}`,
      );
    }
    return resolveChannelIdViaSearch(descriptor.value, apiKey);
  }

  if (descriptor.kind === "username") {
    const response = await youtubeApiRequest<YouTubeChannelListResponse>("channels", apiKey, {
      part: "id",
      forUsername: descriptor.value,
      maxResults: "1",
    });
    const id = response.items?.[0]?.id;
    if (id) {
      return id;
    }
    return resolveChannelIdViaSearch(descriptor.value, apiKey);
  }

  return resolveChannelIdViaSearch(descriptor.value, apiKey);
}

async function resolveChannelIdViaSearch(query: string, apiKey: string): Promise<string> {
  const response = await youtubeApiRequest<YouTubeSearchResponse>("search", apiKey, {
    part: "id",
    q: query,
    type: "channel",
    maxResults: "1",
  });

  const candidate = response.items?.[0]?.id?.channelId;
  if (candidate) {
    return candidate;
  }

  throw new Error(`Unable to resolve channel id for "${query}"`);
}

function parseKeywordString(input: string | undefined): string[] {
  if (!input) return [];
  const matches = input.match(/"[^"]+"|\S+/g);
  if (!matches) return [];
  return matches.map((keyword) => keyword.replace(/^"|"$/g, ""));
}

function coerceCount(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchChannelDetails(
  channelId: string,
  apiKey: string,
): Promise<NormalizedYouTubeChannel> {
  const response = await youtubeApiRequest<YouTubeChannelListResponse>("channels", apiKey, {
    part: "snippet,statistics,brandingSettings,contentDetails",
    id: channelId,
    maxResults: "1",
  });

  const item = response.items?.[0];
  if (!item) {
    throw new Error(`Unable to load channel details for "${channelId}"`);
  }

  const snippet = item.snippet ?? {};
  const statistics = item.statistics ?? {};
  const branding = item.brandingSettings?.channel ?? {};
  const uploadsPlaylistId = item.contentDetails?.relatedPlaylists?.uploads ?? null;

  return {
    fetchedAt: new Date().toISOString(),
    id: item.id,
    title: snippet.title ?? "",
    description: snippet.description ?? "",
    customUrl: snippet.customUrl ?? null,
    publishedAt: snippet.publishedAt ?? null,
    country: snippet.country ?? null,
    uploadsPlaylistId,
    keywords: parseKeywordString(branding.keywords),
    thumbnails: snippet.thumbnails ?? {},
    statistics: {
      subscriberCount: coerceCount(statistics.subscriberCount),
      videoCount: coerceCount(statistics.videoCount),
      viewCount: coerceCount(statistics.viewCount),
    },
    raw: item,
  };
}

export async function fetchUploadsPlaylistId(
  channelId: string,
  apiKey: string,
): Promise<string> {
  const response = await youtubeApiRequest<YouTubeChannelListResponse>("channels", apiKey, {
    part: "contentDetails",
    id: channelId,
    maxResults: "1",
  });

  const uploads = response.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) {
    throw new Error(`Unable to find uploads playlist for channel "${channelId}"`);
  }

  return uploads;
}

async function fetchPlaylistItemsPage(
  playlistId: string,
  apiKey: string,
  pageToken?: string,
): Promise<YouTubePlaylistItemsResponse> {
  return youtubeApiRequest<YouTubePlaylistItemsResponse>("playlistItems", apiKey, {
    part: "contentDetails,snippet",
    playlistId,
    maxResults: "50",
    pageToken,
  });
}

function entryMatchesFilters(entry: PlaylistEntry, filters: PlaylistFilters): boolean {
  const publishedAtDate = entry.publishedAt ? new Date(entry.publishedAt) : null;

  if (filters.publishedAfter) {
    if (!publishedAtDate || publishedAtDate < filters.publishedAfter) {
      return false;
    }
  }

  if (filters.publishedBefore) {
    if (!publishedAtDate || publishedAtDate > filters.publishedBefore) {
      return false;
    }
  }

  if (filters.match) {
    const needle = filters.match.toLowerCase();
    const title = entry.title.toLowerCase();
    const description = entry.description.toLowerCase();
    if (!title.includes(needle) && !description.includes(needle)) {
      return false;
    }
  }

  return true;
}

export async function collectPlaylistEntries(
  playlistId: string,
  apiKey: string,
  filters: PlaylistFilters,
): Promise<{ entries: PlaylistEntry[]; scanned: number }> {
  const results: PlaylistEntry[] = [];
  const limit =
    typeof filters.limit === "number" && Number.isFinite(filters.limit) && filters.limit > 0
      ? filters.limit
      : Number.POSITIVE_INFINITY;
  let scanned = 0;
  let pageToken: string | undefined;

  do {
    const page = await fetchPlaylistItemsPage(playlistId, apiKey, pageToken);
    const items = page.items ?? [];
    scanned += items.length;

    for (const item of items) {
      const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
      if (!videoId) {
        continue;
      }

      const entry: PlaylistEntry = {
        videoId,
        title: item.snippet?.title ?? "",
        description: item.snippet?.description ?? "",
        publishedAt:
          item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt ?? null,
        position: item.snippet?.position ?? null,
        raw: item,
        metadata: {
          source: "youtube_playlist",
          playlistId,
        },
      };

      if (entryMatchesFilters(entry, filters)) {
        results.push(entry);
      }

      if (results.length >= limit) {
        break;
      }
    }

    if (results.length >= limit) {
      break;
    }

    pageToken = page.nextPageToken ?? undefined;
  } while (pageToken);

  return { entries: results, scanned };
}
