import path from "node:path";

import { fetchVideoWithCache } from "../../youtube/cache";
import type { PlaylistEntry } from "../../youtube/types";
import { fetchTranscriptWithCache } from "../../transcript/fetch";
import { CHANNEL_STAGE_FILES, EPISODE_STAGE_FILES, ensureDir, getChannelDir, getEpisodeDir } from "../paths";
import { refreshEpisodeListStatuses } from "../episode-list-document";
import { BasicEpisodeInfo } from "../documents";
import { getEpisodesForStage } from "../selectors";
import { recomputeChannelStats, updateStageStatus } from "../tracker";
import {
  stageIsCleared,
  type StageState,
  type TrackerChannelEntry,
  type TrackerEpisodeEntry,
} from "../types";
import { fileExists, nowIso, writeJson } from "../utils";
import type { StageRunner } from "./base";
import { recordStageStatusSafe } from "../status-db";
import { db } from "../../../src/db";
import { episode as episodeTable, podcast, podcastUploads } from "../../../src/db/schema";

const VIDEO_FILE_NAME = "youtube-video.json";

const TRANSCRIPT_SKIP_PATTERNS: RegExp[] = [
  /blocked in your country/i,
  /blocked it in your country/i,
  /copyright/i,
  /unplayable/i,
  /not available in your country/i,
  /video is (?:not|no longer) available/i,
  /video is private/i,
  /members[- ]only/i,
  /premium content/i,
  /owner has restricted/i,
  /This live stream recording is not available/i,
];

function classifyTranscriptFailure(error: unknown): { decision: "skip" | "retry"; note: string } {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();
  if (TRANSCRIPT_SKIP_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return {
      decision: "skip",
      note: message.replace(/\s+/g, " ").slice(0, 400),
    };
  }
  return {
    decision: "retry",
    note: message.replace(/\s+/g, " ").slice(0, 400),
  };
}

function buildPlaylistEntry(episode: TrackerEpisodeEntry): PlaylistEntry | null {
  if (!episode.title && !episode.description) {
    return null;
  }
  return {
    videoId: episode.videoId,
    title: episode.title,
    description: episode.description ?? "",
    publishedAt: episode.publishedAt,
    position: episode.playlistPosition,
    raw: {},
  };
}

async function saveBasicEpisodeInfo(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  videoMetadataPath: string,
  playlistEntry: PlaylistEntry | null,
  videoData: Awaited<ReturnType<typeof fetchVideoWithCache>>["data"],
): Promise<{ filePath: string; document: BasicEpisodeInfo }> {
  const episodeDir = getEpisodeDir(channel.slug, episode.slug);
  const channelProfilePath = path.join(getChannelDir(channel.slug), CHANNEL_STAGE_FILES.profile);
  const episodeListPath = path.join(getChannelDir(channel.slug), CHANNEL_STAGE_FILES.episodeList);
  const basicInfo: BasicEpisodeInfo = {
    videoId: episode.videoId,
    episodeSlug: episode.slug,
    capturedAt: nowIso(),
    channel: {
      id: channel.id,
      title: channel.title,
      slug: channel.slug,
    },
    playlistEntry,
    video: videoData,
    paths: {
      videoMetadata: path.relative(process.cwd(), videoMetadataPath),
      channelProfile: (await fileExists(channelProfilePath))
        ? path.relative(process.cwd(), channelProfilePath)
        : null,
      playlistSource: (await fileExists(episodeListPath))
        ? path.relative(process.cwd(), episodeListPath)
        : null,
    },
  };
  const filePath = path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo);
  await writeJson(filePath, basicInfo);
  return { filePath, document: basicInfo };
}

function pickThumbnail(thumbnails: BasicEpisodeInfo["video"]["thumbnails"]): string | null {
  const priority = ["maxres", "standard", "high", "medium", "default"] as const;
  for (const key of priority) {
    const entry = thumbnails?.[key];
    if (entry?.url) {
      return entry.url;
    }
  }
  const fallback = Object.values(thumbnails ?? {}).find((candidate) => candidate?.url);
  return fallback?.url ?? null;
}

async function upsertEpisodeShell(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  basicInfo: BasicEpisodeInfo,
): Promise<string | null> {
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

  if (!pod) return null;

  const video = basicInfo.video;
  const youtubeUrl = video.url ?? `https://www.youtube.com/watch?v=${episode.videoId}`;
  const thumbnailUrl = pickThumbnail(video.thumbnails);

  await database
    .insert(episodeTable)
    .values({
      podcast_id: pod.id,
      slug: episode.slug,
      youtube_video_id: episode.videoId,
      youtube_url: youtubeUrl,
      title: video.title ?? episode.title,
      description: video.description ?? episode.description ?? "",
      thumbnail_url: thumbnailUrl ?? null,
      published_at: video.publishedAt ? new Date(video.publishedAt) : null,
      duration_seconds: video.durationSeconds ?? null,
      channel_title: video.channelTitle ?? channel.title,
      tags: video.tags ?? [],
    })
    .onConflictDoUpdate({
      target: episodeTable.youtube_video_id,
      set: {
        podcast_id: pod.id,
        slug: episode.slug,
        youtube_url: youtubeUrl,
        title: video.title ?? episode.title,
        description: video.description ?? episode.description ?? "",
        thumbnail_url: thumbnailUrl ?? episodeTable.thumbnail_url,
        published_at: video.publishedAt ? new Date(video.publishedAt) : episodeTable.published_at,
        duration_seconds: video.durationSeconds ?? episodeTable.duration_seconds,
        channel_title: video.channelTitle ?? channel.title,
        tags: video.tags ?? episodeTable.tags,
        updated_at: new Date(),
      },
    });

  return pod.id;
}

async function markUploadStage2(podcastId: string, youtubeVideoId: string, publishedAt: string | null) {
  const database = db();
  await database
    .insert(podcastUploads)
    .values({
      podcast_id: podcastId,
      youtube_video_id: youtubeVideoId,
      published_at: publishedAt ? new Date(publishedAt) : null,
      status: "processing",
      stage2_at: new Date(),
    })
    .onConflictDoUpdate({
      target: [podcastUploads.podcast_id, podcastUploads.youtube_video_id],
      set: {
        published_at: publishedAt ? new Date(publishedAt) : podcastUploads.published_at,
        status: "processing",
        stage2_at: new Date(),
        updated_at: new Date(),
      },
    });
}

export const runEpisodeBootstrapStage: StageRunner = async ({ tracker, options, logger }) => {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    throw new Error("YOUTUBE_API_KEY is required for stage 2.");
  }

  const targets = getEpisodesForStage(tracker, "episodeBootstrap", {
    channelInputs: options.channels,
    videoIds: options.videos,
    limit: options.limit,
    force: options.force,
  });

  if (targets.length === 0) {
    logger.info("No episodes need bootstrap work.");
    return { processed: 0, skipped: 0, pending: 0 };
  }

  let processed = 0;
  let skipped = 0;

  for (const { channel, episode } of targets) {
    const episodeLog = logger.child(`${channel.slug}/${episode.videoId}`);
    const episodeDir = getEpisodeDir(channel.slug, episode.slug);
    await ensureDir(episodeDir);
    episodeLog.step("Starting episode bootstrap", {
      slug: episode.slug,
      channel: channel.slug,
      force: options.force,
    });
    const toRel = (target: string | null | undefined) =>
      target ? path.relative(process.cwd(), target) : null;

    try {
      const videoResult = await fetchVideoWithCache(episode.videoId, apiKey, {
        cacheDir: episodeDir,
        fileName: VIDEO_FILE_NAME,
        force: options.force,
      });
      episodeLog.step("Saved video metadata", {
        output: toRel(videoResult.cachePath),
        fromCache: videoResult.fromCache,
        title: videoResult.data.snippet?.title ?? episode.title,
      });

      const playlistEntry = buildPlaylistEntry(episode);
      const basicInfoResult = await saveBasicEpisodeInfo(
        channel,
        episode,
        videoResult.cachePath,
        playlistEntry,
        videoResult.data,
      );
      const podcastId = await upsertEpisodeShell(channel, episode, basicInfoResult.document);
      if (podcastId) {
        await markUploadStage2(podcastId, episode.videoId, basicInfoResult.document.video.publishedAt);
      }
      let transcriptPath: string | null = null;
      let transcriptFailureNote: string | undefined;
      let transcriptFailureState: StageState | null = null;
      let transcriptSnippetCount: number | null = null;
      try {
        const transcriptResult = await fetchTranscriptWithCache(episode.videoId, {
          cacheDir: episodeDir,
          fileName: EPISODE_STAGE_FILES.transcriptRaw,
          force: options.force,
          logger: episodeLog,
        });
        transcriptPath = transcriptResult.cachePath;
        transcriptSnippetCount = transcriptResult.data.snippets.length;
        episodeLog.step("Cached transcript file", {
          output: toRel(transcriptResult.cachePath),
          snippets: transcriptResult.data.snippets.length,
          fromCache: transcriptResult.fromCache,
        });
      } catch (error) {
        const classification = classifyTranscriptFailure(error);
        transcriptFailureState = classification.decision === "skip" ? "skipped" : "failed";
        transcriptFailureNote = classification.note;
        episodeLog.warn("Transcript fetch failed", {
          error: error instanceof Error ? error.message : String(error),
          classifiedAs: classification.decision,
        });
      }

      if (transcriptPath) {
        updateStageStatus(episode, "episodeBootstrap", {
          state: "completed",
          outputPath: [path.relative(process.cwd(), basicInfoResult.filePath), path.relative(process.cwd(), transcriptPath)],
          note:
            transcriptSnippetCount && transcriptSnippetCount > 0
              ? `Video metadata + transcript cached (${transcriptSnippetCount} snippets)`
              : "Video metadata + transcript cached",
        });
        await recordStageStatusSafe({
          entityType: "episode",
          entityId: episode.videoId,
          stageKey: "episodeBootstrap",
          state: "completed",
          note:
            transcriptSnippetCount && transcriptSnippetCount > 0
              ? `Video metadata + transcript cached (${transcriptSnippetCount} snippets)`
              : "Video metadata + transcript cached",
          outputPath: [path.relative(process.cwd(), basicInfoResult.filePath), path.relative(process.cwd(), transcriptPath)],
        });
        processed += 1;
        episodeLog.step("Episode bootstrap completed", {
          basicInfo: path.relative(process.cwd(), basicInfoResult.filePath),
          transcript: path.relative(process.cwd(), transcriptPath),
        });
      } else {
        updateStageStatus(episode, "episodeBootstrap", {
          state: transcriptFailureState ?? "failed",
          note: transcriptFailureNote ?? "Transcript missing",
          outputPath:
            transcriptFailureState === "skipped"
              ? [path.relative(process.cwd(), basicInfoResult.filePath)]
              : undefined,
        });
        await recordStageStatusSafe({
          entityType: "episode",
          entityId: episode.videoId,
          stageKey: "episodeBootstrap",
          state: transcriptFailureState ?? "failed",
          note: transcriptFailureNote ?? "Transcript missing",
          outputPath:
            transcriptFailureState === "skipped"
              ? [path.relative(process.cwd(), basicInfoResult.filePath)]
              : undefined,
        });
        skipped += 1;
        episodeLog.warn("Episode bootstrap incomplete", {
          basicInfo: path.relative(process.cwd(), basicInfoResult.filePath),
          transcriptStatus: transcriptFailureState ?? "failed",
          transcriptNote: transcriptFailureNote,
        });
      }
      recomputeChannelStats(channel);
      await refreshEpisodeListStatuses(channel);
    } catch (error) {
      skipped += 1;
      episodeLog.error("Episode bootstrap failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pending = Object.values(tracker.channels).reduce((acc, channel) => {
    const outstanding = Object.values(channel.episodes).filter(
      (episodeEntry) => !stageIsCleared(episodeEntry.stages.episodeBootstrap),
    ).length;
    return acc + outstanding;
  }, 0);
  return { processed, skipped, pending };
};
