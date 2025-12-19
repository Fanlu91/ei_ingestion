import type { Logger } from "../logger";
import type { NormalizedYouTubeVideo } from "../youtube/types";
import { executeJsonLlmRequest } from "./client";
import { getGuestExtractionModel } from "./config";
import { buildGuestPromptMessages } from "./prompts";
import { extractResponseText, normalizeJsonResponseText } from "./shared";

interface ParsedModelShape {
  model?: unknown;
}

export interface GuestLlmResult {
  model: string;
  generatedAt: string;
  document: unknown;
  rawText: string;
}

export interface GuestLlmOptions {
  video: NormalizedYouTubeVideo;
  logger?: Logger;
}

function logLlmEvent(label: string, details: Record<string, unknown>, logger?: Logger): void {
  if (logger) {
    logger.info(label, details);
  } else {
    console.log(`[llm] ${label}`, details);
  }
}

function buildGuestPromptPayload(video: NormalizedYouTubeVideo): Record<string, unknown> {
  return {
    video: {
      id: video.id,
      title: video.title,
      description: video.description,
      publishedAt: video.publishedAt,
      channelTitle: video.channelTitle,
      tags: video.tags ?? [],
      url: video.url,
    },
  };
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

export async function getGuestsWithLlm(options: GuestLlmOptions): Promise<GuestLlmResult> {
  const { video, logger } = options;
  const payload = buildGuestPromptPayload(video);
  const promptMessages = buildGuestPromptMessages({
    episodeMetadataJson: JSON.stringify(payload, null, 2),
  });
  const targetModel = getGuestExtractionModel();

  const response = await executeJsonLlmRequest({
    model: targetModel,
    system: promptMessages.system,
    user: promptMessages.user,
    context: "guest-extraction",
    logger,
  });

  const rawText = extractResponseText(response);
  if (!rawText) {
    throw new Error("LLM guest response did not contain text output");
  }
  const normalizedText = normalizeJsonResponseText(rawText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalizedText) as Record<string, unknown>;
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse guest LLM JSON response: ${details}`);
  }

  const model = coerceModelValue(parsed, targetModel);
  const logPayload: Record<string, unknown> = {
    model,
    rawText: normalizedText,
  };
  if (normalizedText !== rawText) {
    logPayload.originalRawText = rawText;
  }
  logLlmEvent("Guest LLM response", logPayload, logger);

  return {
    model,
    generatedAt: new Date().toISOString(),
    document: parsed,
    rawText: normalizedText,
  };
}
