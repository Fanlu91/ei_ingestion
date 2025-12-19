import path from "node:path";

import { sql } from "drizzle-orm";
import { collectLexFridmanEpisodes, LEX_FEED_URL } from "../../podcast/lexfridman";
import { collectPlaylistEntries, fetchUploadsPlaylistId } from "../../youtube/channel";
import type { PlaylistFilters, PlaylistEntry } from "../../youtube/types";
import { CHANNEL_STAGE_FILES, ensureDir, getChannelDir } from "../paths";
import { ensureEpisodeEntry, recomputeChannelStats, updateStageStatus } from "../tracker";
import { stageIsCleared, type TrackerChannelEntry } from "../types";
import { nowIso, writeJson } from "../utils";
import {
  buildEpisodeSnapshot,
  summarizeEpisodes,
  type EpisodeListDocument,
} from "../episode-list-document";
import type { StageRunner } from "./base";
import { db } from "../../../src/db";
import { podcast, podcastUploads } from "../../../src/db/schema";
import { recordStageStatusSafe } from "../status-db";

const DEFAULT_PLAYLIST_LIMIT = 50;
const POWERFUL_JRE_SLUG = "powerfuljre";
const POWERFUL_JRE_REQUIRED_PHRASE = "joe rogan experience";
const LEX_FRIDMAN_CHANNEL_IDS = new Set(["UCSHZKyawb77ixDdsGog4iWA"]);

interface FilterInput {
  limit?: number;
  match?: string;
  after?: string;
  before?: string;
}

function buildFilters(options: FilterInput): PlaylistFilters {
  return {
    limit: options.limit,
    match: options.match,
    publishedAfter: options.after ? new Date(options.after) : undefined,
    publishedBefore: options.before ? new Date(options.before) : undefined,
  };
}

function buildDocument(
  channel: TrackerChannelEntry,
  playlistId: string,
  entries: PlaylistEntry[],
  scanned: number,
  options: { limit?: number; match?: string; after?: string; before?: string },
): EpisodeListDocument {
  const decorated = entries.map((entry) =>
    buildEpisodeSnapshot(entry, channel.episodes[entry.videoId]),
  );
  const { stats, pendingQueues } = summarizeEpisodes(decorated);

  return {
    channelId: channel.id,
    channelSlug: channel.slug,
    generatedAt: nowIso(),
    filters: {
      limit: options.limit,
      after: options.after,
      before: options.before,
      match: options.match,
    },
    playlist: {
      uploadsPlaylistId: playlistId,
      scanned,
      selected: entries.length,
    },
    stats,
    episodes: decorated,
    pendingQueues,
  };
}

function requiresJreFiltering(channel: TrackerChannelEntry): boolean {
  return channel.slug?.toLowerCase() === POWERFUL_JRE_SLUG;
}

function containsRequiredJrePhrase(title: string | null | undefined): boolean {
  if (!title) {
    return false;
  }
  return title.toLowerCase().includes(POWERFUL_JRE_REQUIRED_PHRASE);
}

function filterPlaylistEntries(
  entries: PlaylistEntry[],
  channel: TrackerChannelEntry,
): { filtered: PlaylistEntry[]; removed: number } {
  if (!requiresJreFiltering(channel)) {
    return { filtered: entries, removed: 0 };
  }
  const filtered = entries.filter((entry) => containsRequiredJrePhrase(entry.title));
  return {
    filtered,
    removed: entries.length - filtered.length,
  };
}

function selectChannels(
  trackerChannels: Record<string, TrackerChannelEntry>,
  requested: string[],
): TrackerChannelEntry[] {
  if (requested.length > 0) {
    const lowered = requested.map((value) => value.toLowerCase());
    return Object.values(trackerChannels).filter(
      (channel) =>
        lowered.includes(channel.slug.toLowerCase()) ||
        lowered.includes(channel.id.toLowerCase()) ||
        lowered.includes(channel.descriptor.toLowerCase()),
    );
  }
  return Object.values(trackerChannels).filter(
    (channel) => !stageIsCleared(channel.stages.episodeList),
  );
}

function isLexFridmanChannel(channel: TrackerChannelEntry): boolean {
  const slug = channel.slug.toLowerCase();
  const descriptor = channel.descriptor.toLowerCase();
  return (
    LEX_FRIDMAN_CHANNEL_IDS.has(channel.id) ||
    slug === "lex-fridman" ||
    slug === "lexfridman" ||
    descriptor.includes("lexfridman.com/feed/podcast")
  );
}

export const runEpisodeListStage: StageRunner = async ({ tracker, options, logger }) => {
  const channels = selectChannels(tracker.channels, options.channels);
  const requiresYoutubeApi = channels.some((channel) => !isLexFridmanChannel(channel));
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (requiresYoutubeApi && !apiKey) {
    throw new Error("YOUTUBE_API_KEY is required for stage 1.");
  }

  if (channels.length === 0) {
    logger.info("No channels require an episode list refresh.");
    return { processed: 0, skipped: 0, pending: 0 };
  }

  let processed = 0;
  let skipped = 0;

  for (const channel of channels) {
    const stageLog = logger.child(channel.slug);

    // Special handling for Lex Fridman: use RSS feed to capture transcript/YT links.
    if (isLexFridmanChannel(channel)) {
      const filters = {
        limit: options.limit ?? DEFAULT_PLAYLIST_LIMIT,
        match: options.filters.match,
        after: options.filters.after,
        before: options.filters.before,
      };
      const playlistFilters = buildFilters(filters);
      const feedUrl = process.env.LEX_FEED_URL || LEX_FEED_URL;
      try {
        stageLog.info("Collecting RSS feed entries", {
          feedUrl,
          limit: playlistFilters.limit ?? "all",
          after: playlistFilters.publishedAfter?.toISOString() ?? null,
          before: playlistFilters.publishedBefore?.toISOString() ?? null,
          match: playlistFilters.match ?? null,
        });
        const { entries, scanned } = await collectLexFridmanEpisodes({
          feedUrl,
          limit: playlistFilters.limit,
          match: playlistFilters.match,
          publishedAfter: playlistFilters.publishedAfter,
          publishedBefore: playlistFilters.publishedBefore,
          logger: stageLog,
        });

        stageLog.info("RSS feed collected", {
          feedUrl,
          scanned,
          selected: entries.length,
        });

        for (const entry of entries) {
          ensureEpisodeEntry(channel, {
            videoId: entry.videoId,
            title: entry.title,
            description: entry.description,
            publishedAt: entry.publishedAt,
            playlistPosition: entry.position,
            slug: entry.metadata?.episodeSlug ?? undefined,
          });
        }

        recomputeChannelStats(channel);

        try {
          await upsertPodcastUploads(channel, entries);
          stageLog.step("DB playlist snapshot saved", { count: entries.length });
        } catch (dbError) {
          stageLog.warn("DB playlist snapshot failed", {
            error: dbError instanceof Error ? dbError.message : String(dbError),
          });
        }

        const document = buildDocument(channel, feedUrl, entries, scanned, filters);
        const channelDir = getChannelDir(channel.slug);
        await ensureDir(channelDir);
        const filePath = path.join(channelDir, CHANNEL_STAGE_FILES.episodeList);
        await writeJson(filePath, document);
        updateStageStatus(channel, "episodeList", {
          state: "completed",
          outputPath: path.relative(process.cwd(), filePath),
          note: `Feed ${feedUrl} scanned ${scanned} items · saved ${entries.length}`,
        });
        await recordStageStatusSafe({
          entityType: "channel",
          entityId: channel.slug,
          stageKey: "episodeList",
          state: "completed",
          note: `Feed ${feedUrl} scanned ${scanned} items · saved ${entries.length}`,
          outputPath: path.relative(process.cwd(), filePath),
        });
        processed += 1;
        stageLog.step("Episode list updated", {
          pendingStage2: document.stats.pendingStage2,
          pendingStage3: document.stats.pendingStage3,
          pendingStage4: document.stats.pendingStage4,
          pendingStage5: document.stats.pendingStage5,
        });
      } catch (error) {
        skipped += 1;
        stageLog.error("Episode list refresh failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      continue;
    }

    if (!apiKey) {
      throw new Error("YOUTUBE_API_KEY is required for stage 1.");
    }
    const playlistId =
      channel.uploadsPlaylistId ??
      (await fetchUploadsPlaylistId(channel.id, apiKey).catch((error) => {
        stageLog.error("Failed to resolve uploads playlist", {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }));

    if (!playlistId) {
      skipped += 1;
      continue;
    }

    const filters = {
      limit: options.limit ?? DEFAULT_PLAYLIST_LIMIT,
      match: options.filters.match,
      after: options.filters.after,
      before: options.filters.before,
    };

    try {
      const playlistFilters = buildFilters(filters);
      stageLog.info("Collecting playlist entries", {
        playlistId,
        limit: playlistFilters.limit ?? "all",
        after: playlistFilters.publishedAfter?.toISOString() ?? null,
        before: playlistFilters.publishedBefore?.toISOString() ?? null,
        match: playlistFilters.match ?? null,
      });
      const { entries, scanned } = await collectPlaylistEntries(playlistId, apiKey, playlistFilters);
      stageLog.info("Playlist collected", {
        playlistId,
        scanned,
        selected: entries.length,
      });
      const { filtered: filteredEntries, removed } = filterPlaylistEntries(entries, channel);
      if (removed > 0) {
        stageLog.info("Filtered playlist entries missing required title phrase", {
          channel: channel.slug,
          removed,
          remaining: filteredEntries.length,
          phrase: POWERFUL_JRE_REQUIRED_PHRASE,
        });
      }

      for (const entry of filteredEntries) {
        ensureEpisodeEntry(channel, {
          videoId: entry.videoId,
          title: entry.title,
          description: entry.description,
          publishedAt: entry.publishedAt,
          playlistPosition: entry.position,
        });
      }

      recomputeChannelStats(channel);

      // Upsert podcast + uploads into DB (status tracking)
      try {
        await upsertPodcastUploads(channel, filteredEntries);
        stageLog.step("DB playlist snapshot saved", { count: filteredEntries.length });
      } catch (dbError) {
        stageLog.warn("DB playlist snapshot failed", {
          error: dbError instanceof Error ? dbError.message : String(dbError),
        });
      }

      const document = buildDocument(channel, playlistId, filteredEntries, scanned, filters);
      const channelDir = getChannelDir(channel.slug);
      await ensureDir(channelDir);
      const filePath = path.join(channelDir, CHANNEL_STAGE_FILES.episodeList);
      await writeJson(filePath, document);
      updateStageStatus(channel, "episodeList", {
        state: "completed",
        outputPath: path.relative(process.cwd(), filePath),
        note: `Playlist ${playlistId} scanned ${scanned} videos · saved ${filteredEntries.length}`,
      });
      await recordStageStatusSafe({
        entityType: "channel",
        entityId: channel.slug,
        stageKey: "episodeList",
        state: "completed",
        note: `Playlist ${playlistId} scanned ${scanned} videos · saved ${filteredEntries.length}`,
        outputPath: path.relative(process.cwd(), filePath),
      });
      processed += 1;
      stageLog.step("Episode list updated", {
        pendingStage2: document.stats.pendingStage2,
        pendingStage3: document.stats.pendingStage3,
        pendingStage4: document.stats.pendingStage4,
        pendingStage5: document.stats.pendingStage5,
      });
    } catch (error) {
      skipped += 1;
      stageLog.error("Episode list refresh failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pending = Object.values(tracker.channels).filter(
    (channel) => !stageIsCleared(channel.stages.episodeList),
  ).length;

  return { processed, skipped, pending };
};

async function upsertPodcastUploads(channel: TrackerChannelEntry, entries: PlaylistEntry[]) {
  const database = db();
  const podcastTitle = channel.title || channel.slug;
  const [pod] = await database
    .insert(podcast)
    .values({
      slug: channel.slug,
      title: podcastTitle,
      youtube_channel_id: channel.id,
    })
    .onConflictDoUpdate({
      target: podcast.slug,
      set: {
        title: podcastTitle,
        youtube_channel_id: channel.id,
        updated_at: new Date(),
      },
    })
    .returning();

  if (!pod || entries.length === 0) {
    return;
  }

  const rows = entries.map((entry) => ({
    podcast_id: pod.id,
    youtube_video_id: entry.videoId,
    title: entry.title ?? null,
    published_at: entry.publishedAt ? new Date(entry.publishedAt) : null,
    status: "pending",
    updated_at: new Date(),
  }));

  await database
    .insert(podcastUploads)
    .values(rows)
    .onConflictDoUpdate({
      target: [podcastUploads.podcast_id, podcastUploads.youtube_video_id],
      set: {
        title: sql`excluded.title`,
        published_at: sql`coalesce(excluded.published_at, ${podcastUploads.published_at})`,
        updated_at: new Date(),
        status: sql`coalesce(${podcastUploads.status}, excluded.status)`,
      },
    });
}
