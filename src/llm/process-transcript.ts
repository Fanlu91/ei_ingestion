import path from "node:path";

import { parse as parseYaml } from "yaml";

import type { Logger } from "../logger";
import type {
  NormalizedYouTubeChannel,
  NormalizedYouTubeVideo,
  PlaylistEntry,
} from "../youtube/types";
import type { TranscriptDocument } from "../transcript/types";
import { slugify } from "../workflow/utils";
import { executeJsonLlmRequest } from "./client";
import { getTranscriptAnalysisModel } from "./config";
import {
  emitManualLlmInstructions,
  loadManualLlmOutput,
  ManualLlmModeError,
  resolveManualLlmMode,
  type ManualLlmRequestConfig,
} from "./manual-mode";
import { buildTranscriptPromptMessages } from "./prompts";
import {
  buildLlmPayload,
  type EpisodeLlmEvidence,
  type EpisodeLlmInsight,
  type EpisodeLlmInsightSource,
  coerceNumber,
  extractResponseText,
  normalizeJsonResponseText,
  normalizeString,
  normalizeStringArray,
  type EpisodeLlmStructuredData,
  type EpisodeLlmMention,
  type EpisodeLlmQaItem,
  type EpisodeLlmSection,
} from "./shared";

interface ParsedModelShape {
  model?: unknown;
}

export interface TranscriptAnalysisResult {
  model: string;
  document: EpisodeLlmStructuredData & { model?: string | null };
  rawText: string;
}

export interface ProcessTranscriptOptions {
  channel: NormalizedYouTubeChannel;
  playlistEntry: PlaylistEntry;
  video: NormalizedYouTubeVideo;
  transcript: TranscriptDocument;
  transcriptText: string;
  guestNames?: string[];
  guestBios?: string[];
  logger?: Logger;
  manualMode?: ManualLlmRequestConfig;
}

function logLlmEvent(label: string, details: Record<string, unknown>, logger?: Logger): void {
  if (logger) {
    logger.info(label, details);
  } else {
    console.log(`[llm] ${label}`, details);
  }
}

function coerceModelValue(parsed: unknown, fallback: string): string {
  if (parsed && typeof parsed === "object" && "model" in parsed) {
    const value = (parsed as ParsedModelShape).model;
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return fallback;
}

function buildSectionId(rawId: unknown, label: string | null, index: number): string {
  const normalizedRaw =
    typeof rawId === "number" ? normalizeString(String(rawId)) : normalizeString(rawId ?? null);
  if (normalizedRaw) {
    const slug = slugify(normalizedRaw);
    return slug.length > 0 ? slug : normalizedRaw;
  }
  if (label) {
    const slug = slugify(label);
    if (slug.length > 0) {
      return slug;
    }
  }
  return `segment-${index + 1}`;
}

function normalizeQaSources(raw: unknown): EpisodeLlmEvidence[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const evidence: EpisodeLlmEvidence[] = [];
  for (const entry of raw) {
    const at = coerceNumber((entry as { at?: unknown }).at);
    const text = normalizeString(
      (entry as { text?: unknown }).text ?? (entry as { snippet?: unknown }).snippet,
    );
    if (at == null && !text) {
      continue;
    }
    evidence.push({ at, text });
  }
  return evidence;
}

function normalizeInsightSources(raw: unknown): EpisodeLlmInsightSource[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const sources: EpisodeLlmInsightSource[] = [];
  for (const entry of raw) {
    const text = normalizeString((entry as { text?: unknown }).text);
    if (!text) continue;
    sources.push({
      who: normalizeString((entry as { who?: unknown }).who),
      at: coerceNumber((entry as { at?: unknown }).at),
      text,
    });
  }
  return sources;
}

function normalizeMentions(raw: unknown, sectionId: string): EpisodeLlmMention[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((entry) => {
      const name = normalizeString((entry as { name?: unknown }).name);
      const ctx = normalizeString(
        (entry as { ctx?: unknown }).ctx ?? (entry as { context?: unknown }).context,
      );
      const type = normalizeString((entry as { type?: unknown }).type);
      const at = coerceNumber((entry as { at?: unknown }).at);
      if (!name && !ctx && !type && at == null) {
        return null;
      }
      return {
        name,
        type,
        refs: sectionId ? [sectionId] : [],
        at,
        ctx,
        context: ctx,
      };
    })
    .filter((entry): entry is EpisodeLlmMention => Boolean(entry));
}

function normalizeQas(raw: unknown, sectionId: string): EpisodeLlmQaItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((entry) => {
      const question = normalizeString(
        (entry as { q?: unknown }).q ?? (entry as { question?: unknown }).question,
      );
      const answer = normalizeString(
        (entry as { a?: unknown }).a ?? (entry as { answer?: unknown }).answer,
      );
      if (!question || !answer) {
        return null;
      }
      const src = normalizeQaSources(
        (entry as { src?: unknown }).src ?? (entry as { evidence?: unknown }).evidence,
      );
      return {
        q: question,
        a: answer,
        refs: sectionId ? [sectionId] : [],
        src,
      };
    })
    .filter((entry): entry is EpisodeLlmQaItem => Boolean(entry));
}

function normalizeInsights(
  raw: unknown,
  sectionId: string,
  sectionIndex: number,
): EpisodeLlmInsight[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((entry, insightIndex) => {
      const title = normalizeString((entry as { title?: unknown }).title);
      const summary = normalizeString((entry as { summary?: unknown }).summary);
      if (!title || !summary) {
        return null;
      }
      const id =
        normalizeString((entry as { id?: unknown }).id) ??
        (sectionId
          ? `${sectionId}-insight-${insightIndex + 1}`
          : `insight-${sectionIndex + 1}-${insightIndex + 1}`);
      const kind = normalizeString((entry as { kind?: unknown }).kind) as
        | EpisodeLlmInsight["kind"]
        | null;
      return {
        id,
        kind,
        title,
        summary,
        refs: sectionId ? [sectionId] : [],
        src: normalizeInsightSources((entry as { src?: unknown }).src),
      };
    })
    .filter((entry): entry is EpisodeLlmInsight => Boolean(entry));
}

function normalizeSegment(
  raw: unknown,
  index: number,
): {
  section: EpisodeLlmSection;
  mentions: EpisodeLlmMention[];
  qas: EpisodeLlmQaItem[];
  insights: EpisodeLlmInsight[];
} {
  const segment = (raw ?? {}) as Record<string, unknown>;
  const label = normalizeString(segment.label ?? segment.title ?? null);
  const sectionId = buildSectionId(segment.id, label, index);
  return {
    section: {
      id: sectionId,
      start: coerceNumber(segment.start),
      end: coerceNumber(segment.end),
      label,
      desc: normalizeString(segment.desc ?? segment.description ?? null),
      tags: normalizeStringArray(segment.tags),
      keywords: normalizeStringArray(segment.keywords),
    },
    mentions: normalizeMentions((segment as { mentions?: unknown }).mentions, sectionId),
    qas: normalizeQas((segment as { qas?: unknown }).qas, sectionId),
    insights: normalizeInsights((segment as { insights?: unknown }).insights, sectionId, index),
  };
}

function toStructuredTranscriptDocument(parsed: unknown): {
  tldr: string | null;
  title_hooks?: string | null;
  sections: EpisodeLlmSection[];
  segments: EpisodeLlmSection[];
  mentions: EpisodeLlmMention[];
  qas: EpisodeLlmQaItem[];
  insights: EpisodeLlmInsight[];
  model?: string | null;
} {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Transcript analysis YAML did not produce an object.");
  }
  const root = parsed as Record<string, unknown>;
  const sections: EpisodeLlmSection[] = [];
  const mentions: EpisodeLlmMention[] = [];
  const qas: EpisodeLlmQaItem[] = [];
  const insights: EpisodeLlmInsight[] = [];

  const segments = Array.isArray(root.segments) ? root.segments : [];
  for (const [index, entry] of segments.entries()) {
    const normalized = normalizeSegment(entry, index);
    sections.push(normalized.section);
    mentions.push(...normalized.mentions);
    qas.push(...normalized.qas);
    insights.push(...normalized.insights);
  }

  const titleHooks = normalizeString(
    (root as { title_hooks?: unknown }).title_hooks ?? (root as { titleHooks?: unknown }).titleHooks,
  );
  return {
    tldr: normalizeString((root as { tldr?: unknown }).tldr) ?? null,
    title_hooks: titleHooks ?? null,
    sections,
    segments: sections,
    mentions,
    qas,
    insights,
  };
}

export async function processTranscriptWithLlm(
  options: ProcessTranscriptOptions,
): Promise<TranscriptAnalysisResult> {
  const {
    channel,
    playlistEntry,
    video,
    transcript,
    transcriptText,
    guestNames = [],
    guestBios = [],
    logger,
  } = options;
  const { payload } = buildLlmPayload({
    channel: {
      id: channel.id,
      title: channel.title,
      description: channel.description,
    },
    playlistEntry: {
      title: playlistEntry.title,
      description: playlistEntry.description,
      publishedAt: playlistEntry.publishedAt,
      position: playlistEntry.position,
    },
    video: {
      id: video.id,
      title: video.title,
      description: video.description,
      publishedAt: video.publishedAt,
      durationSeconds: video.durationSeconds,
      tags: video.tags ?? [],
      channelTitle: video.channelTitle,
      url: video.url,
    },
    transcript,
  });
  const promptMessages = buildTranscriptPromptMessages({
    payload,
    transcriptText,
    guestNames,
    guestBios,
  });
  const manualModeEnabled = resolveManualLlmMode(options.manualMode?.enabled);
  const targetModel = getTranscriptAnalysisModel();
  const manualOutputPath = options.manualMode?.outputPath ?? null;
  const manualOutputText = manualOutputPath ? await loadManualLlmOutput(manualOutputPath) : null;

  if (manualOutputText) {
    const normalizedText = normalizeJsonResponseText(manualOutputText);
    let parsed: unknown;
    try {
      parsed = parseYaml(normalizedText);
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to parse manual transcript YAML response: ${details}`);
    }
    const model = coerceModelValue(parsed, targetModel);
    const document = toStructuredTranscriptDocument(parsed);
    document.model = model;
    logLlmEvent(
      "Transcript manual output loaded",
      {
        model,
        sections: document.sections.length,
        qas: document.qas.length,
        insights: document.insights.length,
        source: path.relative(process.cwd(), manualOutputPath),
      },
      logger,
    );
    return { model, document, rawText: normalizedText };
  }

  if (manualModeEnabled) {
    emitManualLlmInstructions({
      operation: "transcript-analysis",
      model: targetModel,
      prompt: promptMessages,
      promptPath: options.manualMode?.promptPath,
      outputPath: options.manualMode?.outputPath,
      logger,
    });
    throw new ManualLlmModeError("transcript-analysis");
  }

  const response = await executeJsonLlmRequest({
    model: targetModel,
    system: promptMessages.system,
    user: promptMessages.user,
    context: "transcript-analysis",
    responseFormat: "text",
    logger,
  });

  const rawText = extractResponseText(response);
  if (!rawText) {
    throw new Error("LLM response did not contain text output");
  }
  const normalizedText = normalizeJsonResponseText(rawText);

  let parsed: unknown;
  try {
    parsed = parseYaml(normalizedText);
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse transcript LLM YAML response: ${details}`);
  }

  const model = coerceModelValue(parsed, targetModel);
  const document = toStructuredTranscriptDocument(parsed);
  document.model = model;
  const logPayload: Record<string, unknown> = {
    model,
    sections: document.sections.length,
    qas: document.qas.length,
    insights: document.insights.length,
    rawText: normalizedText,
  };
  if (normalizedText !== rawText) {
    logPayload.originalRawText = rawText;
  }
  logLlmEvent("Transcript LLM response", logPayload, logger);

  return {
    model,
    document,
    rawText: normalizedText,
  };
}
