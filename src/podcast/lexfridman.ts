import { XMLParser } from "fast-xml-parser";

import { fetchWithTimeout } from "../utils/fetch-with-timeout";
import { EpisodeSourceMetadata, PlaylistEntry } from "../youtube/types";
import { slugify } from "../workflow/utils";

export const LEX_FEED_URL = "https://lexfridman.com/feed/podcast/";
const FEED_FETCH_TIMEOUT_MS = 60_000;
const PAGE_FETCH_TIMEOUT_MS = 20_000;

type LoggerLike = {
  debug?: (message: string, meta?: Record<string, unknown>) => void;
  warn?: (message: string, meta?: Record<string, unknown>) => void;
};

export interface CollectLexFridmanOptions {
  feedUrl?: string;
  limit?: number;
  match?: string;
  publishedAfter?: Date;
  publishedBefore?: Date;
  logger?: LoggerLike | null;
}

const URL_REGEX = /https?:\/\/[^\s"'<>]+/gi;

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : _;
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#038;/g, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function normalizeString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return decodeHtmlEntities(value.trim());
}

function normalizeUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const decoded = decodeHtmlEntities(value).trim();
  return decoded.length > 0 ? decoded : null;
}

function parsePubDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

function extractGuid(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (value && typeof value === "object") {
    const text = (value as { "#text"?: unknown })."#text";
    if (typeof text === "string" && text.trim().length > 0) {
      return text.trim();
    }
  }
  return null;
}

function cleanDescription(html: unknown): { text: string; raw: string } {
  const raw = typeof html === "string" ? decodeHtmlEntities(html) : "";
  const text = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return { text, raw };
}

function collectUrls(source: string): string[] {
  const decoded = decodeHtmlEntities(source);
  const matches = decoded.match(URL_REGEX) ?? [];
  const unique = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[,.;)]+$/, "");
    if (cleaned) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique);
}

function pickTranscriptUrl(urls: string[]): string | null {
  return urls.find((url) => url.toLowerCase().includes("transcript")) ?? null;
}

function extractYoutubeId(url: string): string | null {
  const patterns = [
    /youtu\.be\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/watch\?v=([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/embed\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/live\/([A-Za-z0-9_-]{6,})/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function pickYoutube(urls: string[]): { url: string; id: string } | null {
  for (const url of urls) {
    const id = extractYoutubeId(url);
    if (id) {
      return { url, id };
    }
  }
  return null;
}

async function extractPageMetadata(
  pageUrl: string,
  logger?: LoggerLike | null,
): Promise<{ youtubeUrl: string | null; youtubeId: string | null; transcriptUrl: string | null }> {
  try {
    const response = await fetchWithTimeout(pageUrl, { timeoutMs: PAGE_FETCH_TIMEOUT_MS });
    if (!response.ok) {
      return { youtubeUrl: null, youtubeId: null, transcriptUrl: null };
    }
    const html = await response.text();
    const urls = collectUrls(html);
    const youtube = pickYoutube(urls);
    const transcriptUrl = pickTranscriptUrl(urls);
    return {
      youtubeUrl: youtube?.url ?? null,
      youtubeId: youtube?.id ?? null,
      transcriptUrl: transcriptUrl ?? null,
    };
  } catch (error) {
    logger?.warn?.("Failed to load episode page", {
      pageUrl,
      error: error instanceof Error ? error.message : String(error),
    });
    return { youtubeUrl: null, youtubeId: null, transcriptUrl: null };
  }
}

function extractAudioUrl(enclosure: unknown): string | null {
  if (!enclosure || typeof enclosure !== "object") {
    return null;
  }
  const value =
    (enclosure as { url?: string }).url ??
    (enclosure as { "@_url"?: string })["@_url"] ??
    (enclosure as { href?: string }).href ??
    null;
  return value ? normalizeUrl(value) : null;
}

function extractImageUrl(item: Record<string, unknown>): string | null {
  const imageField = item["itunes:image"];
  if (typeof imageField === "string") {
    return normalizeUrl(imageField);
  }
  if (imageField && typeof imageField === "object") {
    const href = (imageField as { href?: string; "@_href"?: string }).href ?? (imageField as { "@_href"?: string })["@_href"];
    if (href) {
      return normalizeUrl(href);
    }
  }
  return null;
}

function matchesFilters(
  entry: PlaylistEntry,
  filters: Pick<CollectLexFridmanOptions, "match" | "publishedAfter" | "publishedBefore">,
): boolean {
  const publishedAt = entry.publishedAt ? new Date(entry.publishedAt) : null;
  if (filters.publishedAfter && (!publishedAt || publishedAt < filters.publishedAfter)) {
    return false;
  }
  if (filters.publishedBefore && (!publishedAt || publishedAt > filters.publishedBefore)) {
    return false;
  }
  if (filters.match) {
    const needle = filters.match.toLowerCase();
    const haystack = `${entry.title} ${entry.description}`.toLowerCase();
    if (!haystack.includes(needle)) {
      return false;
    }
  }
  return true;
}

function deriveEpisodeSlug(pageUrl: string | null, title: string): string | null {
  if (pageUrl) {
    try {
      const parsed = new URL(pageUrl);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const candidate = parts[parts.length - 1];
      if (candidate) {
        return slugify(candidate);
      }
    } catch {
      // ignore URL parsing issues
    }
  }
  const fallback = slugify(title);
  return fallback.length > 0 ? fallback : null;
}

export async function collectLexFridmanEpisodes(
  options: CollectLexFridmanOptions = {},
): Promise<{ entries: PlaylistEntry[]; scanned: number; feedTitle: string | null; feedUrl: string }> {
  const feedUrl = options.feedUrl ?? LEX_FEED_URL;
  const response = await fetchWithTimeout(feedUrl, { timeoutMs: FEED_FETCH_TIMEOUT_MS });
  if (!response.ok) {
    throw new Error(`Failed to load Lex Fridman RSS feed (${response.status})`);
  }
  const xml = await response.text();
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    trimValues: false,
  });
  const parsed = parser.parse(xml);
  const channel = parsed?.rss?.channel ?? parsed?.channel ?? parsed;
  const itemsRaw = channel?.item ?? [];
  const items: Record<string, unknown>[] = Array.isArray(itemsRaw)
    ? (itemsRaw as Record<string, unknown>[])
    : itemsRaw
      ? [itemsRaw as Record<string, unknown>]
      : [];

  const scanned = items.length;
  const limit =
    typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
      ? options.limit
      : Number.POSITIVE_INFINITY;

  const entries: PlaylistEntry[] = [];

  for (const [index, item] of items.entries()) {
    const title = normalizeString(item.title) || `Episode ${index + 1}`;
    const pubDate = parsePubDate(item.pubDate);
    const pageUrl = normalizeUrl(item.link);
    const descriptionSource = typeof item.description === "string" ? item.description : "";
    const { text: description, raw: descriptionHtml } = cleanDescription(descriptionSource);
    const urls = collectUrls(descriptionSource);

    let transcriptUrl = pickTranscriptUrl(urls);
    let youtube = pickYoutube(urls);

    if ((!youtube || !transcriptUrl) && pageUrl) {
      const pageMeta = await extractPageMetadata(pageUrl, options.logger);
      youtube = youtube ?? (pageMeta.youtubeId ? { url: pageMeta.youtubeUrl ?? pageUrl, id: pageMeta.youtubeId } : null);
      transcriptUrl = transcriptUrl ?? pageMeta.transcriptUrl ?? null;
    }

    const audioUrl = extractAudioUrl(item.enclosure);
    const feedGuid = extractGuid(item.guid);
    const imageUrl = extractImageUrl(item);
    const episodeSlug = deriveEpisodeSlug(pageUrl, title);
    const videoId = youtube?.id ?? feedGuid ?? `rss-${episodeSlug ?? slugify(title)}`;

    const metadata: EpisodeSourceMetadata = {
      source: "rss",
      playlistId: feedUrl,
      episodePageUrl: pageUrl,
      audioUrl,
      transcriptUrl,
      youtubeUrl: youtube?.url ?? null,
      youtubeId: youtube?.id ?? null,
      feedGuid,
      imageUrl,
      rawDescriptionHtml: descriptionHtml || null,
      episodeSlug,
    };

    const entry: PlaylistEntry = {
      videoId,
      title,
      description,
      publishedAt: pubDate,
      position: index,
      raw: item,
      metadata,
    };

    if (!matchesFilters(entry, options)) {
      continue;
    }

    entries.push(entry);
    if (entries.length >= limit) {
      break;
    }
  }

  const feedTitle = normalizeString(channel?.title);
  return {
    entries,
    scanned,
    feedTitle: feedTitle.length > 0 ? feedTitle : null,
    feedUrl,
  };
}
