export type YouTubeVideoItem = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    channelTitle?: string;
    tags?: string[];
    thumbnails?: Record<string, { url: string; width?: number; height?: number }>;
  };
  contentDetails?: {
    duration?: string;
    definition?: string;
    caption?: string;
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
};

export type YouTubeApiResponse = {
  items?: YouTubeVideoItem[];
};

export interface EpisodeSourceMetadata {
  source?: "youtube_playlist" | "rss" | string;
  playlistId?: string | null;
  episodePageUrl?: string | null;
  audioUrl?: string | null;
  transcriptUrl?: string | null;
  youtubeUrl?: string | null;
  youtubeId?: string | null;
  feedGuid?: string | null;
  imageUrl?: string | null;
  rawDescriptionHtml?: string | null;
  episodeSlug?: string | null;
}

export interface NormalizedYouTubeVideo {
  fetchedAt: string;
  id: string;
  url: string;
  title: string;
  description: string;
  channelTitle: string | null;
  publishedAt: string | null;
  duration: string | null;
  durationSeconds: number | null;
  thumbnails: Record<string, { url: string; width?: number; height?: number }>;
  tags: string[];
  statistics: {
    viewCount: number | null;
    likeCount: number | null;
    commentCount: number | null;
  };
  raw: YouTubeVideoItem;
}

export type YouTubeChannelItem = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    publishedAt?: string;
    country?: string;
    thumbnails?: Record<string, { url: string; width?: number; height?: number }>;
  };
  statistics?: {
    subscriberCount?: string;
    videoCount?: string;
    viewCount?: string;
  };
  brandingSettings?: {
    channel?: {
      keywords?: string;
    };
  };
  contentDetails?: {
    relatedPlaylists?: {
      uploads?: string;
    };
  };
};

export type YouTubeChannelListResponse = {
  items?: YouTubeChannelItem[];
};

export type YouTubePlaylistItem = {
  contentDetails?: {
    videoId?: string;
    videoPublishedAt?: string;
  };
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    position?: number;
    resourceId?: {
      videoId?: string;
    };
  };
};

export type YouTubePlaylistItemsResponse = {
  items?: YouTubePlaylistItem[];
  nextPageToken?: string;
};

export type YouTubeSearchItem = {
  id?: {
    channelId?: string;
  };
};

export type YouTubeSearchResponse = {
  items?: YouTubeSearchItem[];
};

export interface PlaylistEntry {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string | null;
  position: number | null;
  raw: unknown;
  metadata?: EpisodeSourceMetadata | null;
}

export interface PlaylistFilters {
  limit?: number;
  publishedAfter?: Date;
  publishedBefore?: Date;
  match?: string;
}

export type ChannelDescriptor =
  | { kind: "id"; value: string }
  | { kind: "handle"; value: string }
  | { kind: "username"; value: string }
  | { kind: "custom"; value: string };

export interface NormalizedYouTubeChannel {
  fetchedAt: string;
  id: string;
  title: string;
  description: string;
  customUrl: string | null;
  publishedAt: string | null;
  country: string | null;
  uploadsPlaylistId: string | null;
  keywords: string[];
  thumbnails: Record<string, { url: string; width?: number; height?: number }>;
  statistics: {
    subscriberCount: number | null;
    videoCount: number | null;
    viewCount: number | null;
  };
  raw: YouTubeChannelItem;
}
