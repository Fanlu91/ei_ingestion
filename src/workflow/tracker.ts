import fs from "node:fs/promises";
import path from "node:path";

import { db } from "../../src/db";
import { workflowChannel, workflowEpisode, workflowGuest, workflowStatus } from "../../src/db/schema";
import {
  StageStatus,
  StageStatusInput,
  TrackerChannelEntry,
  TrackerEpisodeEntry,
  TrackerGuestEntry,
  TRACKER_VERSION,
  WorkflowStageKey,
  WorkflowTracker,
  stageIsCleared,
} from "./types";
import { getWorkflowDir } from "./paths";
import { nowIso, slugify } from "./utils";

const TRACKER_FILE = path.join(getWorkflowDir(), "tracker.json");
const DEFAULT_TRACKER_TIMESTAMP = () => nowIso();

type WorkflowStatusRow = typeof workflowStatus.$inferSelect;

function createEmptyTracker(): WorkflowTracker {
  return {
    version: TRACKER_VERSION,
    updatedAt: nowIso(),
    channels: {},
    guests: {},
  };
}

export async function loadTracker(): Promise<WorkflowTracker> {
  const dbTracker = await loadTrackerFromDatabase();
  if (dbTracker) {
    return dbTracker;
  }
  // Fallback to filesystem tracker for backwards compatibility
  try {
    const raw = await fs.readFile(TRACKER_FILE, "utf8");
    const tracker = JSON.parse(raw) as WorkflowTracker;
    return tracker;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return createEmptyTracker();
    }
    throw error;
  }
}

export async function saveTracker(tracker: WorkflowTracker): Promise<void> {
  tracker.updatedAt = nowIso();
  await persistTrackerToDatabase(tracker);
}

function toIso(value?: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function mapStatusRow(row: WorkflowStatusRow): StageStatus {
  return {
    state: row.state as StageStatus["state"],
    note: row.note ?? undefined,
    outputPath: row.output as StageStatus["outputPath"],
    updatedAt: row.updated_at ? row.updated_at.toISOString() : nowIso(),
  };
}

function attachStatuses(
  target: { stages: Partial<Record<WorkflowStageKey, StageStatus>> },
  rows: WorkflowStatusRow[],
) {
  for (const row of rows) {
    target.stages[row.stage_key as WorkflowStageKey] = mapStatusRow(row);
  }
}

async function loadTrackerFromDatabase(): Promise<WorkflowTracker | null> {
  const database = db();
  const [channelRows, episodeRows, guestRows, statusRows] = await Promise.all([
    database.select().from(workflowChannel),
    database.select().from(workflowEpisode),
    database.select().from(workflowGuest),
    database.select().from(workflowStatus),
  ]);

  if (channelRows.length === 0 && episodeRows.length === 0 && guestRows.length === 0) {
    return null;
  }

  const tracker = createEmptyTracker();
  tracker.channels = {};
  tracker.guests = {};

  const statusMap = statusRows.reduce<Record<string, WorkflowStatusRow[]>>((acc, row) => {
    const key = `${row.entity_type}:${row.entity_id}`;
    if (!acc[key]) acc[key] = [];
    acc[key]!.push(row);
    return acc;
  }, {});

  const channelSlugById: Record<string, string> = {};

  for (const row of channelRows) {
    const channelEntry: TrackerChannelEntry = {
      id: row.youtube_channel_id ?? row.slug,
      slug: row.slug,
      title: row.title ?? row.slug,
      descriptor: row.descriptor ?? row.slug,
      uploadsPlaylistId: row.uploads_playlist_id ?? null,
      stages: {},
      createdAt: toIso(row.created_at) ?? DEFAULT_TRACKER_TIMESTAMP(),
      lastTouchedAt: toIso(row.updated_at) ?? DEFAULT_TRACKER_TIMESTAMP(),
      stats: createChannelStats(),
      episodes: {},
    };
    const statusKey = `channel:${row.slug}`;
    if (statusMap[statusKey]) {
      attachStatuses(channelEntry, statusMap[statusKey]!);
    }
    tracker.channels[row.slug] = channelEntry;
    channelSlugById[row.id] = row.slug;
  }

  for (const epRow of episodeRows) {
    const channelSlug = epRow.channel_slug ?? channelSlugById[epRow.channel_id];
    if (!channelSlug) continue;
    const channel = tracker.channels[channelSlug];
    if (!channel) continue;
    const episodeEntry: TrackerEpisodeEntry = {
      videoId: epRow.youtube_video_id,
      title: epRow.title ?? epRow.youtube_video_id,
      slug: epRow.slug ?? slugify(epRow.youtube_video_id),
      description: epRow.description ?? null,
      publishedAt: toIso(epRow.published_at),
      playlistPosition: epRow.playlist_position ?? null,
      playlistUpdatedAt: toIso(epRow.playlist_updated_at),
      channelSlug,
      guestSlugs: Array.isArray(epRow.guest_slugs) ? (epRow.guest_slugs as string[]) : [],
      stages: {},
      lastTouchedAt: toIso(epRow.last_touched_at) ?? toIso(epRow.updated_at) ?? DEFAULT_TRACKER_TIMESTAMP(),
    };
    const statusKey = `episode:${episodeEntry.videoId}`;
    if (statusMap[statusKey]) {
      attachStatuses(episodeEntry, statusMap[statusKey]!);
    }
    channel.episodes[episodeEntry.videoId] = episodeEntry;
  }

  for (const guestRow of guestRows) {
    const guestEntry: TrackerGuestEntry = {
      slug: guestRow.slug,
      name: guestRow.name ?? null,
      sourceEpisodeIds: Array.isArray(guestRow.source_episode_ids)
        ? (guestRow.source_episode_ids as string[])
        : [],
      stages: {},
      createdAt: toIso(guestRow.created_at) ?? DEFAULT_TRACKER_TIMESTAMP(),
      lastTouchedAt: toIso(guestRow.updated_at) ?? DEFAULT_TRACKER_TIMESTAMP(),
    };
    const statusKey = `guest:${guestRow.slug}`;
    if (statusMap[statusKey]) {
      attachStatuses(guestEntry, statusMap[statusKey]!);
    }
    tracker.guests[guestEntry.slug] = guestEntry;
  }

  Object.values(tracker.channels).forEach((channel) => recomputeChannelStats(channel));
  tracker.updatedAt = nowIso();
  return tracker;
}

async function persistTrackerToDatabase(tracker: WorkflowTracker): Promise<void> {
  const database = db();
  const channels = Object.values(tracker.channels);
  const guests = Object.values(tracker.guests);

  await database.transaction(async (tx) => {
    const channelIdMap: Record<string, string> = {};
    for (const channel of channels) {
      const [row] = await tx
        .insert(workflowChannel)
        .values({
          slug: channel.slug,
          youtube_channel_id: channel.id,
          title: channel.title,
          descriptor: channel.descriptor,
          uploads_playlist_id: channel.uploadsPlaylistId,
          created_at: channel.createdAt ? new Date(channel.createdAt) : new Date(),
          updated_at: channel.lastTouchedAt ? new Date(channel.lastTouchedAt) : new Date(),
        })
        .onConflictDoUpdate({
          target: workflowChannel.slug,
          set: {
            youtube_channel_id: channel.id,
            title: channel.title,
            descriptor: channel.descriptor,
            uploads_playlist_id: channel.uploadsPlaylistId,
            updated_at: channel.lastTouchedAt ? new Date(channel.lastTouchedAt) : new Date(),
          },
        })
        .returning({ id: workflowChannel.id });
      if (row) {
        channelIdMap[channel.slug] = row.id;
      }
    }

    for (const channel of channels) {
      const channelId = channelIdMap[channel.slug];
      if (!channelId) continue;
      for (const episode of Object.values(channel.episodes)) {
        await tx
          .insert(workflowEpisode)
          .values({
            channel_id: channelId,
            channel_slug: channel.slug,
            youtube_video_id: episode.videoId,
            slug: episode.slug,
            title: episode.title,
            description: episode.description,
            published_at: episode.publishedAt ? new Date(episode.publishedAt) : null,
            playlist_position: episode.playlistPosition ?? null,
            playlist_updated_at: episode.playlistUpdatedAt ? new Date(episode.playlistUpdatedAt) : null,
            guest_slugs: episode.guestSlugs ?? [],
            last_touched_at: episode.lastTouchedAt ? new Date(episode.lastTouchedAt) : new Date(),
          })
          .onConflictDoUpdate({
            target: workflowEpisode.youtube_video_id,
            set: {
              channel_id: channelId,
              channel_slug: channel.slug,
              slug: episode.slug,
              title: episode.title,
              description: episode.description,
              published_at: episode.publishedAt ? new Date(episode.publishedAt) : null,
              playlist_position: episode.playlistPosition ?? null,
              playlist_updated_at: episode.playlistUpdatedAt ? new Date(episode.playlistUpdatedAt) : null,
              guest_slugs: episode.guestSlugs ?? [],
              last_touched_at: episode.lastTouchedAt ? new Date(episode.lastTouchedAt) : new Date(),
              updated_at: new Date(),
            },
          });
      }
    }

    for (const guest of guests) {
      await tx
        .insert(workflowGuest)
        .values({
          slug: guest.slug,
          name: guest.name,
          source_episode_ids: guest.sourceEpisodeIds ?? [],
          created_at: guest.createdAt ? new Date(guest.createdAt) : new Date(),
          updated_at: guest.lastTouchedAt ? new Date(guest.lastTouchedAt) : new Date(),
        })
        .onConflictDoUpdate({
          target: workflowGuest.slug,
          set: {
            name: guest.name,
            source_episode_ids: guest.sourceEpisodeIds ?? [],
            updated_at: guest.lastTouchedAt ? new Date(guest.lastTouchedAt) : new Date(),
          },
        });
    }
  });
}

function createChannelStats() {
  return {
    totalEpisodes: 0,
    stage2Completed: 0,
    stage3Completed: 0,
    stage4Completed: 0,
    stage5Completed: 0,
  };
}

export function ensureChannelEntry(
  tracker: WorkflowTracker,
  input: {
    id: string;
    title: string;
    descriptor: string;
    uploadsPlaylistId: string | null;
    slug?: string;
  },
): TrackerChannelEntry {
  const { id, title, descriptor, uploadsPlaylistId } = input;
  let channelSlug = input.slug ?? slugify(title || id);
  if (!channelSlug) {
    channelSlug = slugify(id);
  }
  const existing = tracker.channels[channelSlug];
  if (existing) {
    existing.id = id;
    existing.title = title;
    existing.descriptor = descriptor;
    existing.uploadsPlaylistId = uploadsPlaylistId;
    existing.lastTouchedAt = nowIso();
    return existing;
  }

  const entry: TrackerChannelEntry = {
    id,
    slug: channelSlug,
    title,
    descriptor,
    uploadsPlaylistId,
    stages: {},
    createdAt: nowIso(),
    lastTouchedAt: nowIso(),
    stats: createChannelStats(),
    episodes: {},
  };
  tracker.channels[channelSlug] = entry;
  return entry;
}

export function ensureEpisodeEntry(
  channel: TrackerChannelEntry,
  input: {
    videoId: string;
    title: string;
    description: string | null;
    publishedAt: string | null;
    playlistPosition: number | null;
    slug?: string;
  },
): TrackerEpisodeEntry {
  const slug = input.slug ?? slugify(`${input.title || "episode"}-${input.videoId}`);
  const existing = channel.episodes[input.videoId];
  if (existing) {
    existing.title = input.title;
    existing.description = input.description;
    existing.publishedAt = input.publishedAt;
    existing.playlistPosition = input.playlistPosition;
    existing.playlistUpdatedAt = nowIso();
    existing.slug = slug;
    existing.lastTouchedAt = nowIso();
    return existing;
  }

  const entry: TrackerEpisodeEntry = {
    videoId: input.videoId,
    title: input.title,
    description: input.description,
    publishedAt: input.publishedAt,
    playlistPosition: input.playlistPosition,
    playlistUpdatedAt: nowIso(),
    slug,
    channelSlug: channel.slug,
    guestSlugs: [],
    stages: {},
    lastTouchedAt: nowIso(),
  };
  channel.episodes[input.videoId] = entry;
  channel.stats.totalEpisodes = Object.keys(channel.episodes).length;
  return entry;
}

export function ensureGuestEntry(
  tracker: WorkflowTracker,
  input: { slug: string; name?: string | null; sourceEpisodeId: string },
): TrackerGuestEntry {
  const slug = input.slug;
  const existing = tracker.guests[slug];
  if (existing) {
    if (input.name && !existing.name) {
      existing.name = input.name;
    }
    if (!existing.sourceEpisodeIds.includes(input.sourceEpisodeId)) {
      existing.sourceEpisodeIds.push(input.sourceEpisodeId);
    }
    existing.lastTouchedAt = nowIso();
    return existing;
  }

  const entry: TrackerGuestEntry = {
    slug,
    name: input.name ?? null,
    sourceEpisodeIds: [input.sourceEpisodeId],
    stages: {},
    createdAt: nowIso(),
    lastTouchedAt: nowIso(),
  };
  tracker.guests[slug] = entry;
  return entry;
}

type StageStatusTarget = {
  stages: Partial<Record<WorkflowStageKey, StageStatus>>;
  lastTouchedAt: string;
};

export function updateStageStatus(
  target: StageStatusTarget,
  stageKey: WorkflowStageKey,
  status: StageStatusInput,
): StageStatus {
  target.stages[stageKey] = {
    ...status,
    updatedAt: status.updatedAt ?? nowIso(),
  };
  target.lastTouchedAt = nowIso();
  return target.stages[stageKey]!;
}

export function getStageStatus(
  target: StageStatusTarget,
  stageKey: WorkflowStageKey,
): StageStatus | undefined {
  return target.stages[stageKey];
}

export function clearStageStatus(target: StageStatusTarget, stageKey: WorkflowStageKey): void {
  if (target.stages[stageKey]) {
    delete target.stages[stageKey];
    target.lastTouchedAt = nowIso();
  }
}

export function recomputeChannelStats(channel: TrackerChannelEntry): void {
  const stats = createChannelStats();
  const episodes = Object.values(channel.episodes);
  stats.totalEpisodes = episodes.length;
  for (const episode of episodes) {
    if (stageIsCleared(episode.stages.episodeBootstrap)) {
      stats.stage2Completed += 1;
    }
    if (stageIsCleared(episode.stages.guestEnrichment)) {
      stats.stage3Completed += 1;
    }
    if (stageIsCleared(episode.stages.episodeEnrichment)) {
      stats.stage4Completed += 1;
    }
    if (stageIsCleared(episode.stages.presentationPrep)) {
      stats.stage5Completed += 1;
    }
  }
  channel.stats = stats;
  channel.lastTouchedAt = nowIso();
}
