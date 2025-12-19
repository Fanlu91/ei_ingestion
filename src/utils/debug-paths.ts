import path from "node:path";

const INVALID_SEGMENT_CHARS = /[\/\\?%*:|"<>]/g;
const PROCESSING_ROOT = path.resolve(process.cwd(), "processing");

function sanitizeSegment(raw: string, fallback: string): string {
  const normalized = raw
    .normalize("NFKC")
    .replace(/\s+/g, "-")
    .replace(INVALID_SEGMENT_CHARS, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  if (normalized.length > 0) {
    return normalized;
  }
  const fallbackNormalized = fallback
    .normalize("NFKC")
    .replace(/\s+/g, "-")
    .replace(INVALID_SEGMENT_CHARS, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return fallbackNormalized.length > 0 ? fallbackNormalized : "unknown";
}

export interface ChannelDebugPath {
  channelId: string;
  channelTitle: string | null;
  channelSlug: string;
  channelDir: string;
}

export interface EpisodeDebugPath extends ChannelDebugPath {
  videoId: string;
  episodeTitle: string | null;
  episodeSlug: string;
  episodeDir: string;
}

export function buildChannelDebugPath(input: {
  channelId: string;
  channelTitle?: string | null;
}): ChannelDebugPath {
  const channelSlug = sanitizeSegment(input.channelTitle ?? "", input.channelId);
  return {
    channelId: input.channelId,
    channelTitle: input.channelTitle ?? null,
    channelSlug,
    channelDir: path.join(PROCESSING_ROOT, "channel", channelSlug),
  };
}

export function buildEpisodeDebugPath(input: {
  channelId: string;
  channelTitle?: string | null;
  episodeTitle?: string | null;
  videoId: string;
}): EpisodeDebugPath {
  const channel = buildChannelDebugPath({
    channelId: input.channelId,
    channelTitle: input.channelTitle,
  });
  const episodeBase = sanitizeSegment(input.episodeTitle ?? "", input.videoId);
  const videoIdSegment = input.videoId.toLowerCase();
  const episodeSlug = episodeBase.includes(videoIdSegment)
    ? episodeBase
    : `${episodeBase}-${videoIdSegment}`;
  return {
    ...channel,
    videoId: input.videoId,
    episodeTitle: input.episodeTitle ?? null,
    episodeSlug,
    episodeDir: path.join(channel.channelDir, episodeSlug),
  };
}

export interface GuestDebugPath {
  guestSlug: string;
  guestDir: string;
}

export function buildGuestDebugPath(nameOrSlug: string): GuestDebugPath {
  const guestSlug = sanitizeSegment(nameOrSlug, nameOrSlug);
  return {
    guestSlug,
    guestDir: path.join(PROCESSING_ROOT, "guest", guestSlug),
  };
}
