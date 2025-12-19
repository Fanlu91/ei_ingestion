import process from "node:process";

import { createLogger } from "../logger";
import { configureGlobalProxy } from "../utils/proxy";
import { summarizeTracker, renderSummaryLines } from "./summary";
import { WORKFLOW_STAGE_KEYS, STAGE_DEFINITIONS, WorkflowStageKey } from "./types";
import { loadTracker, saveTracker } from "./tracker";
import { STAGE_RUNNERS } from "./stages";
import type { StageCommandOptions } from "./stages/base";

interface ParsedArgs {
  stage: WorkflowStageKey;
  options: StageCommandOptions;
}

configureGlobalProxy("workflow-runner");

const STAGE_ALIASES: Record<string, WorkflowStageKey> = {
  "0": "channelSetup",
  "stage0": "channelSetup",
  "channel-setup": "channelSetup",
  "setup-channel": "channelSetup",
  "1": "episodeList",
  "stage1": "episodeList",
  "episode-list": "episodeList",
  "list-episodes": "episodeList",
  "2": "episodeBootstrap",
  "stage2": "episodeBootstrap",
  "episode-bootstrap": "episodeBootstrap",
  "bootstrap": "episodeBootstrap",
  "3": "guestEnrichment",
  "stage3": "guestEnrichment",
  "guest-enrichment": "guestEnrichment",
  "guests": "guestEnrichment",
  "4": "episodeEnrichment",
  "stage4": "episodeEnrichment",
  "episode-enrichment": "episodeEnrichment",
  "analysis": "episodeEnrichment",
  "5": "presentationPrep",
  "stage5": "presentationPrep",
  "presentation": "presentationPrep",
  "presentation-prep": "presentationPrep",
};

function resolveStageKey(input?: string): WorkflowStageKey {
  if (!input) {
    throw new Error("Stage argument missing. Provide one of: channel-setup, episode-list, episode-bootstrap, guest-enrichment, episode-enrichment, presentation-prep.");
  }
  const normalized = input.toLowerCase();
  if (STAGE_ALIASES[normalized]) {
    return STAGE_ALIASES[normalized];
  }
  if ((WORKFLOW_STAGE_KEYS as readonly string[]).includes(normalized)) {
    return normalized as WorkflowStageKey;
  }
  throw new Error(`Unknown stage "${input}".`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const options: StageCommandOptions = {
    stage: "channelSetup",
    channels: [],
    videos: [],
    guests: [],
    force: false,
    manualLlm: false,
    listOnly: false,
    filters: {},
  };

  if (argv.length === 0) {
    throw new Error("Stage argument missing.");
  }

  let stageArg: string | undefined;
  const args: string[] = [];
  for (const arg of argv) {
    if (!stageArg && !arg.startsWith("--")) {
      stageArg = arg;
      continue;
    }
    args.push(arg);
  }

  const stageKey = resolveStageKey(stageArg);

  const requireValue = (flag: string, offset: number): string => {
    const value = args[offset];
    if (!value || value.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return value;
  };

  let index = 0;
  while (index < args.length) {
    const arg = args[index]!;
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument "${arg}". Use --help for usage.`);
    }
    switch (arg) {
      case "--help":
        printHelp();
        process.exit(0);
      case "--channel": {
        const value = requireValue("--channel", index + 1);
        options.channels.push(value);
        index += 2;
        continue;
      }
      case "--video":
      case "--episode":
        options.videos.push(requireValue(arg, index + 1));
        index += 2;
        continue;
      case "--guest":
        options.guests.push(requireValue("--guest", index + 1));
        index += 2;
        continue;
      case "--limit": {
        const value = Number(requireValue("--limit", index + 1));
        if (!Number.isFinite(value) || value <= 0) {
          throw new Error("--limit expects a positive number");
        }
        options.limit = value;
        index += 2;
        continue;
      }
      case "--after":
        options.filters.after = requireValue("--after", index + 1);
        index += 2;
        continue;
      case "--before":
        options.filters.before = requireValue("--before", index + 1);
        index += 2;
        continue;
      case "--match":
        options.filters.match = requireValue("--match", index + 1);
        index += 2;
        continue;
      case "--force":
        options.force = true;
        index += 1;
        continue;
      case "--manual-llm":
        options.manualLlm = true;
        index += 1;
        continue;
      case "--list":
        options.listOnly = true;
        index += 1;
        continue;
      default:
        throw new Error(`Unknown flag ${arg}`);
    }
  }

  if (!stageKey) {
    throw new Error("Stage argument missing.");
  }

  if (typeof process.env.LLM_MANUAL_MODE === "string") {
    const normalized = process.env.LLM_MANUAL_MODE.trim();
    if (normalized === "1" || normalized.toLowerCase() === "true") {
      options.manualLlm = true;
    }
  }

  options.stage = stageKey;
  return { stage: stageKey, options };
}

function printHelp(): void {
  console.log("Usage: pnpm workflow:stage<n> [options]");
  console.log("Options:");
  console.log("  --channel <slug|id|url>   Target specific channel(s)");
  console.log("  --video <youtubeId>       Target specific episode(s)");
  console.log("  --guest <slug>            Target guest slugs (stage 3 & 5)");
  console.log("  --limit <n>               Limit number of items processed");
  console.log("  --after <ISO>             Playlist filter (stage 1)");
  console.log("  --before <ISO>            Playlist filter (stage 1)");
  console.log("  --match <text>            Playlist title/description filter (stage 1)");
  console.log("  --force                   Regenerate even if outputs exist");
  console.log("  --manual-llm              Emit manual LLM payloads (stage 4)");
  console.log("  --list                    Only print tracker summary");
}

function summarizeOptions(options: StageCommandOptions): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    channels: options.channels.length > 0 ? options.channels : "(tracker-pending)",
    videos: options.videos.length > 0 ? options.videos : "(stage-pending)",
  };
  if (options.guests.length > 0) {
    summary.guests = options.guests;
  }
  if (typeof options.limit === "number") {
    summary.limit = options.limit;
  }
  const filters: Record<string, string> = {};
  if (options.filters.after) filters.after = options.filters.after;
  if (options.filters.before) filters.before = options.filters.before;
  if (options.filters.match) filters.match = options.filters.match;
  if (Object.keys(filters).length > 0) {
    summary.filters = filters;
  }
  if (options.force) summary.force = true;
  if (options.manualLlm) summary.manualLlm = true;
  if (options.listOnly) summary.listOnly = true;
  return summary;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const tracker = await loadTracker();
  const logger = createLogger(`stage:${parsed.stage}`);
  const stageLabel = STAGE_DEFINITIONS[parsed.stage].label;

  if (parsed.options.listOnly) {
    const summary = summarizeTracker(tracker);
    renderSummaryLines(summary).forEach((line) => console.log(line));
    return;
  }

  const runner = STAGE_RUNNERS[parsed.stage];
  if (!runner) {
    throw new Error(`Stage ${parsed.stage} is not implemented.`);
  }

  logger.step(`Running ${stageLabel}`, { stage: parsed.stage });
  logger.info("Stage options", summarizeOptions(parsed.options));
  const startedAt = Date.now();

  const result = await runner({
    tracker,
    options: parsed.options,
    logger,
  });

  logger.step("Stage finished", {
    processed: result.processed,
    skipped: result.skipped,
    pending: result.pending,
    elapsedMs: Date.now() - startedAt,
  });

  await saveTracker(tracker);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
