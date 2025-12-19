import { readFileSync } from "node:fs";
import path from "node:path";

import type { EpisodeLlmPromptPayload } from "./shared";

export interface PromptTemplate {
  system: string;
  user: string;
}

export interface PromptMessages {
  system: string;
  user: string;
}

type PromptVariables = Record<string, string>;

const PROMPT_DIR = path.join(process.cwd(), "scripts/llm/prompt");
const DEFAULT_SYSTEM_MESSAGE =
  "Follow the provided instructions exactly and return the response in the requested format.";
const TRANSCRIPT_SYSTEM_MESSAGE =
  "Follow the transcript analysis instructions and return exactly one fenced YAML code block.";

function loadPromptFile(fileName: string): string {
  const filePath = path.join(PROMPT_DIR, fileName);
  return readFileSync(filePath, "utf8");
}

function renderTemplate(text: string, variables: PromptVariables): string {
  return text.replace(/{{\s*([\w.-]+)\s*}}/g, (match, key) => {
    const value = variables[key];
    return typeof value === "string" ? value : match;
  });
}

function buildPromptMessages(template: PromptTemplate, variables: PromptVariables): PromptMessages {
  return {
    system: renderTemplate(template.system, variables).trim(),
    user: renderTemplate(template.user, variables).trim(),
  };
}

const guestPromptTemplate: PromptTemplate = {
  system: DEFAULT_SYSTEM_MESSAGE,
  user: loadPromptFile("guest_entity_extractor.md"),
};

export function buildGuestPromptMessages(options: { episodeMetadataJson: string }): PromptMessages {
  return buildPromptMessages(guestPromptTemplate, {
    EPISODE_METADATA_JSON: options.episodeMetadataJson,
  });
}

const transcriptPromptTemplate: PromptTemplate = {
  system: TRANSCRIPT_SYSTEM_MESSAGE,
  user: loadPromptFile("transcript_analysis_prompt.md").trim(),
};

function toDisplayValue(value: string | null | undefined, fallback = "unknown"): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

export function buildTranscriptPromptMessages(options: {
  payload: EpisodeLlmPromptPayload;
  transcriptText: string;
  guestNames?: string[];
  guestBios?: string[];
}): PromptMessages {
  const { payload, transcriptText, guestNames = [], guestBios = [] } = options;
  const durationSeconds =
    typeof payload.episode.duration_seconds === "number" && payload.episode.duration_seconds > 0
      ? String(payload.episode.duration_seconds)
      : "unknown";
  const hostsDisplay = toDisplayValue(payload.channel.title, "unknown host");
  const guestsDisplay = guestNames.length > 0 ? guestNames.join(", ") : "unknown";
  const guestBiosDisplay = guestBios.length > 0 ? guestBios.join(" | ") : "unknown";

  return buildPromptMessages(transcriptPromptTemplate, {
    episode_title: toDisplayValue(payload.episode.title, "Untitled episode"),
    publish_date: toDisplayValue(payload.episode.published_at, "unknown"),
    duration: durationSeconds,
    hosts: hostsDisplay,
    guests: guestsDisplay,
    guest_bios: guestBiosDisplay,
    transcript: transcriptText,
  });
}
