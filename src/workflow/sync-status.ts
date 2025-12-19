import fs from "node:fs/promises";
import path from "node:path";

import { createLogger } from "../logger";
import type { NormalizedYouTubeChannel } from "../youtube/types";
import { CHANNEL_STAGE_FILES, EPISODE_STAGE_FILES, GUEST_STAGE_FILES, getChannelDir, getEpisodeDir, getGuestDir } from "./paths";
import {
  clearStageStatus,
  ensureChannelEntry,
  ensureEpisodeEntry,
  ensureGuestEntry,
  loadTracker,
  recomputeChannelStats,
  saveTracker,
  updateStageStatus,
} from "./tracker";
import { nowIso } from "./utils";
import type { BasicEpisodeInfo, GuestLlmInfoDocument } from "./documents";
import type {
  TrackerChannelEntry,
  TrackerEpisodeEntry,
  TrackerGuestEntry,
  WorkflowStageKey,
  WorkflowTracker,
} from "./types";
import { PROCESSING_ROOT, stageIsCleared } from "./types";

interface SyncOptions {
  channels: string[];
  videos: string[];
  guests: string[];
  stages: WorkflowStageKey[];
  dryRun: boolean;
}

type StagePlan =
  | { targetType: "channel"; channel: TrackerChannelEntry; stage: WorkflowStageKey; files: string[] }
  | {
      targetType: "episode";
      channel: TrackerChannelEntry;
      episode: TrackerEpisodeEntry;
      stage: WorkflowStageKey;
      files: string[];
    }
  | { targetType: "guest"; guest: TrackerGuestEntry; stage: WorkflowStageKey; files: string[] };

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
  "presentation-prep": "presentationPrep",
  "presentation": "presentationPrep",
};

function resolveStageKey(value: string): WorkflowStageKey {
  if (!value) {
    throw new Error("Stage value is required");
  }
  const normalized = value.toLowerCase();
  const alias = STAGE_ALIASES[normalized];
  if (alias) {
    return alias;
  }
  return normalized as WorkflowStageKey;
}

function parseArgs(argv: string[]): SyncOptions {
  const options: SyncOptions = {
    channels: [],
    videos: [],
    guests: [],
    stages: [],
  dryRun: false,
};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) {
      throw new Error(`Unknown argument "${arg}". Use --help for usage.`);
    }

    switch (arg) {
      case "--help":
        printHelp();
        process.exit(0);
      case "--channel": {
        const value = argv[i + 1];
        if (!value) throw new Error("--channel requires a value");
        options.channels.push(value);
        i += 1;
        continue;
      }
      case "--video":
      case "--episode": {
        const value = argv[i + 1];
        if (!value) throw new Error(`${arg} requires a value`);
        options.videos.push(value);
        i += 1;
        continue;
      }
      case "--guest": {
        const value = argv[i + 1];
        if (!value) throw new Error("--guest requires a value");
        options.guests.push(value);
        i += 1;
        continue;
      }
      case "--stage": {
        const value = argv[i + 1];
        if (!value) throw new Error("--stage requires a value");
        options.stages.push(resolveStageKey(value));
        i += 1;
        continue;
      }
      case "--dry-run":
        options.dryRun = true;
        continue;
      default:
        throw new Error(`Unknown flag "${arg}"`);
    }
  }

  return options;
}

function printHelp(): void {
  console.log("Usage: pnpm workflow:sync [options]");
  console.log("Options:");
  console.log("  --channel <slug|id|url>   Restrict sync to matching channels");
  console.log("  --video <youtubeId>       Restrict to specific episodes");
  console.log("  --guest <slug>            Restrict to specific guest entries");
  console.log("  --stage <stage>           Only sync the specified stage(s)");
  console.log("  --dry-run                 Inspect and log changes without writing");
}

const allStages = ["channelSetup", "episodeList", "episodeBootstrap", "guestEnrichment", "episodeEnrichment", "presentationPrep"] as WorkflowStageKey[];
const GUEST_ROOT = path.join(PROCESSING_ROOT, "guest");
const CHANNEL_ROOT = path.join(PROCESSING_ROOT, "channel");

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function buildChannelDescriptor(profile: NormalizedYouTubeChannel): string {
  if (profile.customUrl) {
    const normalized = profile.customUrl.startsWith("@") ? profile.customUrl : `@${profile.customUrl}`;
    return `https://www.youtube.com/${normalized}`;
  }
  return `https://www.youtube.com/channel/${profile.id}`;
}

async function bootstrapEpisodesFromFilesystemForChannel(
  channel: TrackerChannelEntry,
  channelDir: string,
  logger: ReturnType<typeof createLogger>,
): Promise<boolean> {
  let dirents: fs.Dirent[];
  try {
    dirents = await fs.readdir(channelDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }

  let added = 0;

  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const episodeSlug = dirent.name;
    const episodeDir = path.join(channelDir, episodeSlug);
    const basicInfoPath = path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo);
    const basicInfo = await readJsonFile<BasicEpisodeInfo>(basicInfoPath);
    if (!basicInfo) continue;
    if (channel.episodes[basicInfo.videoId]) continue;

    ensureEpisodeEntry(channel, {
      videoId: basicInfo.videoId,
      title: basicInfo.playlistEntry?.title ?? basicInfo.video.title ?? episodeSlug,
      description: basicInfo.video.description ?? basicInfo.playlistEntry?.description ?? null,
      publishedAt: basicInfo.video.publishedAt ?? basicInfo.playlistEntry?.publishedAt ?? null,
      playlistPosition: basicInfo.playlistEntry?.position ?? null,
      slug: basicInfo.episodeSlug ?? episodeSlug,
    });
    added += 1;
  }

  if (added > 0) {
    logger.info("Bootstrapped episodes from filesystem", { channel: channel.slug, added });
    return true;
  }
  return false;
}

async function bootstrapChannelsFromFilesystem(
  tracker: WorkflowTracker,
  logger: ReturnType<typeof createLogger>,
): Promise<boolean> {
  let dirents: fs.Dirent[];
  try {
    dirents = await fs.readdir(CHANNEL_ROOT, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }

  let updated = false;

  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const channelSlug = dirent.name;
    const channelDir = getChannelDir(channelSlug);
    const channelProfilePath = path.join(channelDir, CHANNEL_STAGE_FILES.profile);
    const profile = await readJsonFile<NormalizedYouTubeChannel>(channelProfilePath);
    if (!profile) continue;

    let channelEntry = tracker.channels[channelSlug];
    if (!channelEntry) {
      channelEntry = ensureChannelEntry(tracker, {
        id: profile.id,
        title: profile.title,
        descriptor: buildChannelDescriptor(profile),
        uploadsPlaylistId: profile.uploadsPlaylistId ?? null,
        slug: channelSlug,
      });
      logger.info("Bootstrapped channel from filesystem", { slug: channelSlug, id: profile.id });
      updated = true;
    }

    const episodesUpdated = await bootstrapEpisodesFromFilesystemForChannel(channelEntry, channelDir, logger);
    if (episodesUpdated) {
      updated = true;
    }
  }

  return updated;
}

function findEpisodeByVideoId(
  tracker: WorkflowTracker,
  videoId: string,
): { channel: TrackerChannelEntry; episode: TrackerEpisodeEntry } | null {
  for (const channel of Object.values(tracker.channels)) {
    const episode = channel.episodes[videoId];
    if (episode) {
      return { channel, episode };
    }
  }
  return null;
}

function shouldProcessStage(stage: WorkflowStageKey, options: SyncOptions): boolean {
  if (options.stages.length === 0) {
    return true;
  }
  return options.stages.includes(stage);
}

function matchesFilter(value: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  const normalized = value.toLowerCase();
  return filters.some((filter) => normalized.includes(filter.toLowerCase()));
}

function channelMatches(channel: TrackerChannelEntry, options: SyncOptions): boolean {
  if (options.channels.length === 0) return true;
  const identifiers = [channel.slug, channel.id, channel.descriptor].map((value) => value.toLowerCase());
  return options.channels.some((candidate) => identifiers.some((identifier) => identifier.includes(candidate.toLowerCase())));
}

function episodeMatches(episode: TrackerEpisodeEntry, options: SyncOptions): boolean {
  if (options.videos.length === 0) return true;
  return options.videos.some((needle) => episode.videoId.toLowerCase() === needle.toLowerCase());
}

function guestMatches(guest: TrackerGuestEntry, options: SyncOptions): boolean {
  if (options.guests.length === 0) return true;
  return options.guests.some((needle) => guest.slug.toLowerCase() === needle.toLowerCase());
}

function channelStagePlans(channel: TrackerChannelEntry): StagePlan[] {
  const channelDir = getChannelDir(channel.slug);
  return [
    {
      targetType: "channel",
      channel,
      stage: "channelSetup",
      files: [path.join(channelDir, CHANNEL_STAGE_FILES.profile)],
    },
    {
      targetType: "channel",
      channel,
      stage: "episodeList",
      files: [path.join(channelDir, CHANNEL_STAGE_FILES.episodeList)],
    },
  ];
}

function resolveEpisodeGuestSlugs(
  episode: TrackerEpisodeEntry,
  guestEntries: Record<string, TrackerGuestEntry>,
): string[] {
  if (episode.guestSlugs.length > 0) {
    return episode.guestSlugs;
  }
  const derived = Object.values(guestEntries)
    .filter((guest) => guest.sourceEpisodeIds?.includes(episode.videoId))
    .map((guest) => guest.slug);
  if (derived.length === 0) {
    return [];
  }
  return Array.from(new Set(derived));
}

function episodeStagePlans(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  episodeGuestSlugs: string[],
): StagePlan[] {
  const episodeDir = getEpisodeDir(channel.slug, episode.slug);
  const plans: StagePlan[] = [
    {
      targetType: "episode",
      channel,
      episode,
      stage: "episodeBootstrap",
      files: [
        path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo),
        path.join(episodeDir, EPISODE_STAGE_FILES.transcriptRaw),
      ],
    },
    {
      targetType: "episode",
      channel,
      episode,
      stage: "episodeEnrichment",
      files: [
        path.join(episodeDir, EPISODE_STAGE_FILES.transcriptMerged),
        path.join(episodeDir, EPISODE_STAGE_FILES.llmSummary),
      ],
    },
    {
      targetType: "episode",
      channel,
      episode,
      stage: "presentationPrep",
      files: [path.join(episodeDir, EPISODE_STAGE_FILES.episodePage)],
    },
  ];

  if (episodeGuestSlugs.length > 0) {
    const guestFiles: string[] = [];
    for (const slug of episodeGuestSlugs) {
      const guestDir = getGuestDir(slug);
      guestFiles.push(path.join(guestDir, GUEST_STAGE_FILES.llmInfo));
      guestFiles.push(path.join(guestDir, GUEST_STAGE_FILES.webInfo));
    }
    plans.push({
      targetType: "episode",
      channel,
      episode,
      stage: "guestEnrichment",
      files: guestFiles,
    });
  } else {
    plans.push({
      targetType: "episode",
      channel,
      episode,
      stage: "guestEnrichment",
      files: [],
    });
  }

  return plans;
}

function guestStagePlans(guest: TrackerGuestEntry): StagePlan[] {
  const guestDir = getGuestDir(guest.slug);
  return [
    {
      targetType: "guest",
      guest,
      stage: "guestEnrichment",
      files: [
        path.join(guestDir, GUEST_STAGE_FILES.llmInfo),
        path.join(guestDir, GUEST_STAGE_FILES.webInfo),
      ],
    },
    {
      targetType: "guest",
      guest,
      stage: "presentationPrep",
      files: [path.join(guestDir, GUEST_STAGE_FILES.guestPage)],
    },
  ];
}

async function bootstrapGuestsFromFilesystem(
  tracker: WorkflowTracker,
  logger: ReturnType<typeof createLogger>,
): Promise<boolean> {
  let dirents: fs.Dirent[];
  try {
    dirents = await fs.readdir(GUEST_ROOT, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }

  let updated = false;

  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const slug = dirent.name;
    if (tracker.guests[slug]) continue;

    const basicInfoPath = path.join(GUEST_ROOT, slug, GUEST_STAGE_FILES.llmInfo);
    const basicInfo = await readJsonFile<GuestLlmInfoDocument>(basicInfoPath);
    if (!basicInfo) continue;

    const sourceVideoId = basicInfo.source?.videoId;
    if (!sourceVideoId) continue;

    const name = basicInfo.insight?.name ?? basicInfo.slug ?? slug;
    ensureGuestEntry(tracker, {
      slug,
      name,
      sourceEpisodeId: sourceVideoId,
    });

    const episodeRef = findEpisodeByVideoId(tracker, sourceVideoId);
    if (episodeRef && !episodeRef.episode.guestSlugs.includes(slug)) {
      episodeRef.episode.guestSlugs.push(slug);
      episodeRef.episode.lastTouchedAt = nowIso();
    }

    logger.info("Bootstrapped guest from filesystem", { slug, sourceVideoId });
    updated = true;
  }

  return updated;
}

async function verifyStage(
  plan: StagePlan,
  options: SyncOptions,
  logger: ReturnType<typeof createLogger>,
): Promise<boolean> {
  if (!shouldProcessStage(plan.stage, options)) {
    return false;
  }
  if (plan.files.length === 0) {
    return false;
  }

  const stateMap = await Promise.all(
    plan.files.map(async (filePath) => {
      try {
        const stats = await fs.stat(filePath);
        if (!stats.isFile()) {
          return { filePath, exists: false, empty: true };
        }
        return { filePath, exists: true, empty: stats.size === 0 };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return { filePath, exists: false, empty: true };
        }
        throw error;
      }
    }),
  );
  const missing = stateMap.filter((entry) => !entry.exists);
  const emptyFiles = stateMap.filter((entry) => entry.exists && entry.empty);
  const targetLabel =
    plan.targetType === "channel"
      ? `channel:${plan.channel.slug}`
      : plan.targetType === "episode"
        ? `episode:${plan.episode.videoId}`
        : `guest:${plan.guest.slug}`;
  const existingStatus =
    plan.targetType === "channel"
      ? plan.channel.stages[plan.stage]
      : plan.targetType === "episode"
        ? plan.episode.stages[plan.stage]
        : plan.guest.stages[plan.stage];

  if (missing.length === 0 && emptyFiles.length === 0) {
    const relativePaths = plan.files.map((filePath) => path.relative(process.cwd(), filePath));
    if (options.dryRun) {
      if (!stageIsCleared(existingStatus)) {
        logger.info(`[dry-run] would mark ${targetLabel} stage ${plan.stage} completed`, {
          outputs: relativePaths,
        });
        return true;
      }
      return false;
    }
    updateStageStatus(
      plan.targetType === "channel"
        ? plan.channel
        : plan.targetType === "episode"
          ? plan.episode
          : plan.guest,
      plan.stage,
      {
        state: "completed",
        outputPath: relativePaths.length === 1 ? relativePaths[0] : relativePaths,
      },
    );
    logger.info(`Stage synced`, {
      target: targetLabel,
      stage: plan.stage,
      outputs: relativePaths,
    });
    return true;
  }

  const missingPaths = missing.map((entry) => path.relative(process.cwd(), entry.filePath));
  const emptyPaths = emptyFiles.map((entry) => path.relative(process.cwd(), entry.filePath));
  const issueDetails: Record<string, string[]> = {};
  if (missingPaths.length > 0) {
    issueDetails.missing = missingPaths;
  }
  if (emptyPaths.length > 0) {
    issueDetails.empty = emptyPaths;
  }

  if (existingStatus) {
    if (options.dryRun) {
      logger.warn(`[dry-run] would clear ${targetLabel} stage ${plan.stage}`, issueDetails);
      return true;
    }
    clearStageStatus(
      plan.targetType === "channel"
        ? plan.channel
        : plan.targetType === "episode"
          ? plan.episode
          : plan.guest,
      plan.stage,
    );
    logger.warn(`Stage reset`, {
      target: targetLabel,
      stage: plan.stage,
      ...issueDetails,
    });
    return true;
  }
  return false;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const logger = createLogger("workflow-sync");
  const tracker = await loadTracker();
  let changes = 0;
  let trackerDirty = false;

  const bootstrappedChannels = await bootstrapChannelsFromFilesystem(tracker, logger);
  if (bootstrappedChannels) {
    trackerDirty = true;
  }

  const bootstrapped = await bootstrapGuestsFromFilesystem(tracker, logger);
  if (bootstrapped) {
    trackerDirty = true;
  }

  for (const channel of Object.values(tracker.channels)) {
    if (!channelMatches(channel, options)) continue;
    const channelPlans = channelStagePlans(channel);
    for (const plan of channelPlans) {
      const changed = await verifyStage(plan, options, logger);
      if (changed) changes += 1;
    }

    for (const episode of Object.values(channel.episodes)) {
      if (!episodeMatches(episode, options)) continue;
      const derivedSlugs = resolveEpisodeGuestSlugs(episode, tracker.guests);
      if (episode.guestSlugs.length === 0 && derivedSlugs.length > 0) {
        episode.guestSlugs = derivedSlugs;
        episode.lastTouchedAt = nowIso();
        trackerDirty = true;
      }
      const episodePlans = episodeStagePlans(channel, episode, derivedSlugs);
      for (const plan of episodePlans) {
        const changed = await verifyStage(plan, options, logger);
        if (changed) changes += 1;
      }
    }

    if (!options.dryRun) {
      recomputeChannelStats(channel);
    }
  }

  for (const guest of Object.values(tracker.guests)) {
    if (!guestMatches(guest, options)) continue;
    const guestPlans = guestStagePlans(guest);
    for (const plan of guestPlans) {
      const changed = await verifyStage(plan, options, logger);
      if (changed) changes += 1;
    }
  }

  if (!options.dryRun && (changes > 0 || trackerDirty)) {
    await saveTracker(tracker);
    logger.step("Tracker updated", { changes, trackerDirty });
  } else if (options.dryRun) {
    logger.info("Dry run completed", { potentialChanges: changes });
  } else {
    logger.info("No tracker changes required.");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
