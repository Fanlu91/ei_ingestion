import fs from "node:fs/promises";
import path from "node:path";

import type { NormalizedYouTubeChannel } from "../../youtube/types";
import {
  fetchChannelDetails,
  parseChannelDescriptor,
  resolveChannelId,
} from "../../youtube/channel";
import { createLogger } from "../../logger";
import { CHANNEL_STAGE_FILES, ensureDir, getChannelDir } from "../paths";
import { ensureChannelEntry, recomputeChannelStats, updateStageStatus } from "../tracker";
import { stageIsCleared, type TrackerChannelEntry } from "../types";
import { nowIso, writeJson } from "../utils";
import type { StageRunner } from "./base";
import { recordStageStatusSafe } from "../status-db";

interface ChannelTarget {
  descriptor: string;
  existing?: TrackerChannelEntry;
}

function resolveTargets(
  trackerChannels: Record<string, TrackerChannelEntry>,
  requested: string[],
): ChannelTarget[] {
  if (requested.length === 0) {
    const pending = Object.values(trackerChannels).filter(
      (channel) => !stageIsCleared(channel.stages.channelSetup),
    );
    return pending.map((channel) => ({
      descriptor: channel.descriptor,
      existing: channel,
    }));
  }

  const matches: ChannelTarget[] = [];
  for (const raw of requested) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = trimmed.toLowerCase();
    const existing = Object.values(trackerChannels).find(
      (channel) =>
        channel.slug.toLowerCase() === normalized ||
        channel.id.toLowerCase() === normalized ||
        channel.descriptor.toLowerCase() === normalized,
    );
    if (existing) {
      matches.push({ descriptor: existing.descriptor, existing });
      continue;
    }
    matches.push({ descriptor: trimmed });
  }
  return matches;
}

async function persistChannelProfile(
  channel: NormalizedYouTubeChannel,
  channelSlug: string,
): Promise<string> {
  const channelDir = getChannelDir(channelSlug);
  await ensureDir(channelDir);
  const outputPath = path.join(channelDir, CHANNEL_STAGE_FILES.profile);
  await writeJson(outputPath, {
    ...channel,
    savedAt: nowIso(),
  });
  return outputPath;
}

async function loadExistingProfile(channelSlug: string): Promise<NormalizedYouTubeChannel | null> {
  const channelDir = getChannelDir(channelSlug);
  const profilePath = path.join(channelDir, CHANNEL_STAGE_FILES.profile);
  try {
    const raw = await fs.readFile(profilePath, "utf8");
    return JSON.parse(raw) as NormalizedYouTubeChannel;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export const runChannelSetupStage: StageRunner = async ({ tracker, options, logger }) => {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    throw new Error("YOUTUBE_API_KEY is required for channel setup.");
  }

  const targets = resolveTargets(tracker.channels, options.channels);
  if (targets.length === 0) {
    logger.warn(
      "No channel records found in tracker. Provide --channel <url|id|@handle> to bootstrap stage 0.",
    );
    return { processed: 0, skipped: 0, pending: 0 };
  }

  let processed = 0;
  let skipped = 0;

  for (const target of targets) {
    const descriptor = parseChannelDescriptor(target.descriptor);
    const channelLog = logger.child(descriptor.value ?? descriptor.kind);
    try {
      const channelId = target.existing?.id ?? (await resolveChannelId(descriptor, apiKey));
      channelLog.info("Resolved channel id", { channelId });
      const profile = await fetchChannelDetails(channelId, apiKey);
      channelLog.step("Fetched channel profile", {
        title: profile.title,
        uploadsPlaylistId: profile.uploadsPlaylistId,
      });

      const channelEntry = ensureChannelEntry(tracker, {
        id: profile.id,
        title: profile.title,
        descriptor: target.descriptor,
        uploadsPlaylistId: profile.uploadsPlaylistId,
        slug: target.existing?.slug,
      });
      const profilePath = await persistChannelProfile(profile, channelEntry.slug);
      const logNote = profile.uploadsPlaylistId
        ? `Profile cached · uploads playlist ${profile.uploadsPlaylistId}`
        : "Profile cached";
      updateStageStatus(channelEntry, "channelSetup", {
        state: "completed",
        outputPath: path.relative(process.cwd(), profilePath),
        note: logNote,
      });
      await recordStageStatusSafe({
        entityType: "channel",
        entityId: channelEntry.slug,
        stageKey: "channelSetup",
        state: "completed",
        note: logNote,
        outputPath: path.relative(process.cwd(), profilePath),
      });
      recomputeChannelStats(channelEntry);
      processed += 1;
      channelLog.step("Channel setup completed", {
        profilePath,
        trackerSlug: channelEntry.slug,
      });
    } catch (error) {
      skipped += 1;
      const message = error instanceof Error ? error.message : String(error);
      channelLog.error("Channel setup failed", { error: message });
    }
  }

  const pending = Object.values(tracker.channels).filter(
    (channel) => !stageIsCleared(channel.stages.channelSetup),
  ).length;

  return { processed, skipped, pending };
};
