import type { TranscriptDocument, TranscriptSnippet } from "../transcript/types";

export interface EpisodeGuestSocialHandle {
  platform: string;
  handle: string | null;
  url: string | null;
}

export interface EpisodeGuestLinkResource {
  label: string;
  url: string;
}

export interface EpisodeGuestLinks {
  official_website?: string | null;
  x?: string | null;
  instagram?: string | null;
  youtube?: string | null;
  facebook?: string | null;
  reddit?: string | null;
  telegram?: string | null;
  patreon?: string | null;
  tiktok?: string | null;
  podcast?: string | null;
  newsletter?: string | null;
  wikipedia?: string | null;
  other?: EpisodeGuestLinkResource[];
}

export interface EpisodeGuestIdentityProfile {
  occupations?: string[];
  knownFor?: string[];
  known_for?: string[];
  country?: string | null;
}

export interface EpisodeGuestInsight {
  name: string | null;
  displayTitle?: string | null;
  display_title?: string | null;
  bio?: string | null;
  roleOrTitle?: string | null;
  description?: string | null;
  descriptionSnippet?: string | null;
  category?: string | null;
  wikidataId?: string | null;
  knowledgeGraphId?: string | null;
  websites?: string[] | null;
  socials?: EpisodeGuestSocialHandle[] | null;
  youtubeChannel?: string | null;
  confidence?: number | null;
  notes?: string | null;
  links?: EpisodeGuestLinks | null;
  identity: EpisodeGuestIdentityProfile | null;
  slug?: string;
}

export interface EpisodeLlmEvidence {
  startSec?: number | null;
  snippet?: string | null;
  at?: number | null;
  text?: string | null;
}

export interface EpisodeLlmSectionQuote {
  speaker: string | null;
  at: number | null;
  text: string | null;
}

export interface EpisodeLlmSection {
  id: string | null;
  start: number | null;
  end: number | null;
  label: string | null;
  desc?: string | null;
  description?: string | null;
  tags?: string[];
  keywords?: string[];
  quotes?: EpisodeLlmSectionQuote[];
}

export interface EpisodeLlmQaItem {
  question?: string | null;
  answer?: string | null;
  q?: string | null;
  a?: string | null;
  refs: string[];
  evidence?: EpisodeLlmEvidence[];
  src?: EpisodeLlmEvidence[];
}

export type EpisodeInsightKind =
  | "hot_take"
  | "actionable_advice"
  | "mental_model"
  | "issue"
  | "observation";

export interface EpisodeLlmInsightSource {
  who?: string | null;
  at?: number | null;
  text?: string | null;
}

export interface EpisodeLlmInsight {
  id: string | null;
  kind: EpisodeInsightKind | null;
  title: string | null;
  summary: string | null;
  refs: string[];
  src: EpisodeLlmInsightSource[];
}

export interface EpisodeLlmMention {
  name: string | null;
  type: string | null;
  refs: string[];
  at: number | null;
  context?: string | null;
  ctx?: string | null;
}

export interface EpisodeLlmStructuredData {
  tldr: string | null;
  title_hooks?: string | null;
  sections: EpisodeLlmSection[];
  segments?: EpisodeLlmSection[];
  mentions: EpisodeLlmMention[];
  qas: EpisodeLlmQaItem[];
  insights: EpisodeLlmInsight[];
}

export interface TranscriptPreviewSegment {
  start: number;
  text: string;
}

export function formatSeconds(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600)
    .toString()
    .padStart(2, "0");
  const mins = Math.floor((safe % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const secs = Math.floor(safe % 60)
    .toString()
    .padStart(2, "0");
  return `${hrs}:${mins}:${secs}`;
}

export function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
    const parts = trimmed.split(":").map((part) => Number(part));
    if (parts.every((part) => Number.isFinite(part) && part >= 0)) {
      if (parts.length === 3) {
        return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
      }
      if (parts.length === 2) {
        return parts[0]! * 60 + parts[1]!;
      }
    }
  }
  return null;
}

export function normalizeString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0);
}

export function ensureWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0);
}

export function extractResponseText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const simpleText = (payload as { text?: unknown }).text;
  if (typeof simpleText === "string" && simpleText.trim().length > 0) {
    return simpleText;
  }
  if (typeof (payload as { output_text?: unknown }).output_text === "string") {
    return (payload as { output_text: string }).output_text;
  }
  const outputs = (payload as { output?: unknown }).output;
  if (Array.isArray(outputs) && outputs.length > 0) {
    const first = outputs[0];
    if (first && typeof first === "object") {
      const content = (first as { content?: unknown }).content;
      if (Array.isArray(content) && content.length > 0) {
        const text = content[0];
        if (text && typeof text === "object" && typeof (text as { text?: unknown }).text === "string") {
          return (text as { text: string }).text;
        }
      }
    }
  }
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (Array.isArray(candidates) && candidates.length > 0) {
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== "object") continue;
      const content = (candidate as { content?: unknown }).content;
      if (!content || typeof content !== "object") continue;
      const parts = (content as { parts?: unknown }).parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          const text = (part as { text: string }).text;
          if (text.trim().length > 0) {
            return text;
          }
        }
      }
    }
  }
  const choices = (payload as { choices?: unknown }).choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const message = (choices[0] as { message?: unknown })?.message;
    if (message && typeof message === "object") {
      const content = (message as { content?: unknown }).content;
      if (Array.isArray(content)) {
        for (const segment of content) {
          if (segment && typeof segment === "object" && typeof (segment as { text?: unknown }).text === "string") {
            return (segment as { text: string }).text;
          }
        }
      }
      if (typeof (message as { content?: unknown }).content === "string") {
        return (message as { content: string }).content;
      }
    }
  }
  return null;
}

export function normalizeJsonResponseText(text: string): string {
  if (typeof text !== "string") {
    return "";
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const codeFencePatterns = [
    /```(?:[\w-]+)?\s*([\s\S]*?)\s*```/i,
    /~~~(?:[\w-]+)?\s*([\s\S]*?)\s*~~~/i,
  ];
  for (const pattern of codeFencePatterns) {
    const match = pattern.exec(trimmed);
    if (match?.[1]) {
      const inner = match[1].trim();
      if (inner.length > 0) {
        return inner;
      }
    }
  }
  return trimmed;
}

export function buildTranscriptPreview(
  snippets: TranscriptSnippet[],
  options: { maxSegments?: number; maxChars?: number } = {},
): { text: string; segments: TranscriptPreviewSegment[] } {
  const maxSegments = options.maxSegments ?? 120;
  const maxChars = options.maxChars ?? 12000;

  const segments: TranscriptPreviewSegment[] = [];
  let buffer = "";
  let bufferStart: number | null = null;

  for (const snippet of snippets ?? []) {
    const text = snippet.text?.trim();
    if (!text) continue;
    if (bufferStart === null) {
      bufferStart = snippet.start;
    }
    if (buffer.length + text.length + 1 > 380) {
      if (bufferStart !== null && buffer.length > 0) {
        segments.push({ start: bufferStart, text: buffer });
        if (segments.length >= maxSegments) {
          break;
        }
      }
      buffer = text;
      bufferStart = snippet.start;
      continue;
    }
    buffer = buffer.length === 0 ? text : `${buffer} ${text}`;
    if (snippet.duration > 45 && buffer.length > 0) {
      segments.push({ start: bufferStart ?? snippet.start, text: buffer });
      buffer = "";
      bufferStart = null;
      if (segments.length >= maxSegments) {
        break;
      }
    }
  }

  if (segments.length < maxSegments && buffer.length > 0 && bufferStart !== null) {
    segments.push({ start: bufferStart, text: buffer });
  }

  const limitedSegments = segments.slice(0, maxSegments);
  let combined = limitedSegments
    .map((segment) => `[${formatSeconds(segment.start)}] ${segment.text}`)
    .join("\n");
  if (combined.length > maxChars) {
    combined = combined.slice(0, maxChars);
  }
  return { text: combined, segments: limitedSegments };
}

export function buildLlmPayload({
  channel,
  playlistEntry,
  video,
  transcript,
}: {
  channel: { id: string; title: string; description: string | null };
  playlistEntry: { title: string; description: string; publishedAt: string | null; position: number | null };
  video: {
    id: string;
    title: string;
    description: string;
    publishedAt: string | null;
    durationSeconds: number | null;
    tags: string[];
    channelTitle: string | null;
    url?: string;
  };
  transcript: TranscriptDocument;
}) {
  const preview = buildTranscriptPreview(transcript.snippets ?? []);
  return {
    payload: {
      episode: {
        video_id: video.id,
        title: video.title,
        description: video.description,
        published_at: video.publishedAt,
        duration_seconds: video.durationSeconds,
        tags: video.tags,
        channel_title: video.channelTitle,
      },
      channel: {
        id: channel.id,
        title: channel.title,
        description: channel.description,
      },
      playlist_entry: {
        title: playlistEntry.title,
        description: playlistEntry.description,
        published_at: playlistEntry.publishedAt,
        position: playlistEntry.position,
      },
      transcript: {
        language_code: transcript.language_code,
        language: transcript.language,
        fetched_at: transcript.fetched_at,
        snippet_count: transcript.snippets?.length ?? 0,
        preview: preview.text,
        segments: preview.segments,
      },
    },
    preview,
  };
}

export type EpisodeLlmPromptPayload = ReturnType<typeof buildLlmPayload>["payload"];
