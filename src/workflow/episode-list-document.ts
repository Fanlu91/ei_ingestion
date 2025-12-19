import path from "node:path";

import type { EpisodeSourceMetadata, PlaylistEntry } from "../youtube/types";
import { CHANNEL_STAGE_FILES, getChannelDir } from "./paths";
import { readJson, writeJson } from "./utils";
import type { StageStatus, TrackerChannelEntry, TrackerEpisodeEntry } from "./types";

export interface StageSnapshot {
  state: StageStatus["state"];
  updatedAt: string | null;
  note: string | null;
}

export interface EpisodeSnapshot {
  videoId: string;
  title: string;
  publishedAt: string | null;
  playlistPosition: number | null;
  trackerSlug: string | null;
  lastTouchedAt: string | null;
  metadata: EpisodeSourceMetadata | null;
  stages: {
    episodeBootstrap: StageSnapshot;
    guestEnrichment: StageSnapshot;
    episodeEnrichment: StageSnapshot;
    presentationPrep: StageSnapshot;
  };
}

export interface EpisodeListDocument {
  channelId: string;
  channelSlug: string;
  generatedAt: string;
  filters: {
    limit?: number;
    after?: string;
    before?: string;
    match?: string;
  };
  playlist: {
    uploadsPlaylistId: string;
    scanned: number;
    selected: number;
  };
  stats: {
    pendingStage2: number;
    pendingStage3: number;
    pendingStage4: number;
    pendingStage5: number;
  };
  episodes: EpisodeSnapshot[];
  pendingQueues: {
    stage2: string[];
    stage3: string[];
    stage4: string[];
    stage5: string[];
  };
}

function buildStageSnapshot(status?: StageStatus): StageSnapshot {
  return {
    state: status?.state ?? "pending",
    updatedAt: status?.updatedAt ?? null,
    note: status?.note ?? null,
  };
}

function buildEpisodeStageMap(episode?: TrackerEpisodeEntry): EpisodeSnapshot["stages"] {
  return {
    episodeBootstrap: buildStageSnapshot(episode?.stages.episodeBootstrap),
    guestEnrichment: buildStageSnapshot(episode?.stages.guestEnrichment),
    episodeEnrichment: buildStageSnapshot(episode?.stages.episodeEnrichment),
    presentationPrep: buildStageSnapshot(episode?.stages.presentationPrep),
  };
}

export function buildEpisodeSnapshot(
  entry: PlaylistEntry,
  episode?: TrackerEpisodeEntry,
): EpisodeSnapshot {
  return {
    videoId: entry.videoId,
    title: episode?.title ?? entry.title,
    publishedAt: episode?.publishedAt ?? entry.publishedAt ?? null,
    playlistPosition: episode?.playlistPosition ?? entry.position ?? null,
    trackerSlug: episode?.slug ?? null,
    lastTouchedAt: episode?.lastTouchedAt ?? null,
    metadata: entry.metadata ?? null,
    stages: buildEpisodeStageMap(episode),
  };
}

function stageSnapshotCleared(snapshot: StageSnapshot): boolean {
  return snapshot.state === "completed" || snapshot.state === "skipped";
}

export function summarizeEpisodes(episodes: EpisodeSnapshot[]): {
  stats: EpisodeListDocument["stats"];
  pendingQueues: EpisodeListDocument["pendingQueues"];
} {
  const pendingStage2: string[] = [];
  const pendingStage3: string[] = [];
  const pendingStage4: string[] = [];
  const pendingStage5: string[] = [];

  for (const episode of episodes) {
    if (!stageSnapshotCleared(episode.stages.episodeBootstrap)) {
      pendingStage2.push(episode.videoId);
    }
    if (!stageSnapshotCleared(episode.stages.guestEnrichment)) {
      pendingStage3.push(episode.videoId);
    }
    if (!stageSnapshotCleared(episode.stages.episodeEnrichment)) {
      pendingStage4.push(episode.videoId);
    }
    if (!stageSnapshotCleared(episode.stages.presentationPrep)) {
      pendingStage5.push(episode.videoId);
    }
  }

  return {
    stats: {
      pendingStage2: pendingStage2.length,
      pendingStage3: pendingStage3.length,
      pendingStage4: pendingStage4.length,
      pendingStage5: pendingStage5.length,
    },
    pendingQueues: {
      stage2: pendingStage2,
      stage3: pendingStage3,
      stage4: pendingStage4,
      stage5: pendingStage5,
    },
  };
}

function stageSnapshotsEqual(a: StageSnapshot, b: StageSnapshot): boolean {
  return a.state === b.state && a.updatedAt === b.updatedAt && a.note === b.note;
}

function metadataEqual(a: EpisodeSourceMetadata | null, b: EpisodeSourceMetadata | null): boolean {
  if (!a && !b) {
    return true;
  }
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function snapshotsEqual(a: EpisodeSnapshot, b: EpisodeSnapshot): boolean {
  return (
    a.videoId === b.videoId &&
    a.title === b.title &&
    a.publishedAt === b.publishedAt &&
    a.playlistPosition === b.playlistPosition &&
    a.trackerSlug === b.trackerSlug &&
    a.lastTouchedAt === b.lastTouchedAt &&
    metadataEqual(a.metadata ?? null, b.metadata ?? null) &&
    stageSnapshotsEqual(a.stages.episodeBootstrap, b.stages.episodeBootstrap) &&
    stageSnapshotsEqual(a.stages.guestEnrichment, b.stages.guestEnrichment) &&
    stageSnapshotsEqual(a.stages.episodeEnrichment, b.stages.episodeEnrichment) &&
    stageSnapshotsEqual(a.stages.presentationPrep, b.stages.presentationPrep)
  );
}

function pendingQueuesEqual(
  next: EpisodeListDocument["pendingQueues"],
  prev: EpisodeListDocument["pendingQueues"],
): boolean {
  return (
    next.stage2.length === prev.stage2.length &&
    next.stage3.length === prev.stage3.length &&
    next.stage4.length === prev.stage4.length &&
    next.stage5.length === prev.stage5.length &&
    next.stage2.every((value, index) => value === prev.stage2[index]) &&
    next.stage3.every((value, index) => value === prev.stage3[index]) &&
    next.stage4.every((value, index) => value === prev.stage4[index]) &&
    next.stage5.every((value, index) => value === prev.stage5[index])
  );
}

export async function refreshEpisodeListStatuses(channel: TrackerChannelEntry): Promise<void> {
  const filePath = path.join(getChannelDir(channel.slug), CHANNEL_STAGE_FILES.episodeList);
  const document = await readJson<EpisodeListDocument>(filePath);
  if (!document) {
    return;
  }

  let mutated = false;
  const updatedEpisodes = document.episodes.map((snapshot) => {
    const trackerEpisode = channel.episodes[snapshot.videoId];
    if (!trackerEpisode) {
      return snapshot;
    }
    const nextSnapshot: EpisodeSnapshot = {
      ...snapshot,
      title: trackerEpisode.title ?? snapshot.title,
      publishedAt: trackerEpisode.publishedAt ?? snapshot.publishedAt,
      playlistPosition: trackerEpisode.playlistPosition ?? snapshot.playlistPosition,
      trackerSlug: trackerEpisode.slug ?? snapshot.trackerSlug,
      lastTouchedAt: trackerEpisode.lastTouchedAt ?? snapshot.lastTouchedAt,
      metadata: snapshot.metadata ?? null,
      stages: buildEpisodeStageMap(trackerEpisode),
    };
    if (!snapshotsEqual(snapshot, nextSnapshot)) {
      mutated = true;
      return nextSnapshot;
    }
    return snapshot;
  });

  const { stats, pendingQueues } = summarizeEpisodes(updatedEpisodes);
  const statsChanged =
    stats.pendingStage2 !== document.stats.pendingStage2 ||
    stats.pendingStage3 !== document.stats.pendingStage3 ||
    stats.pendingStage4 !== document.stats.pendingStage4 ||
    stats.pendingStage5 !== document.stats.pendingStage5;
  const queuesChanged = !pendingQueuesEqual(pendingQueues, document.pendingQueues);

  if (mutated || statsChanged || queuesChanged) {
    const payload: EpisodeListDocument = {
      ...document,
      episodes: updatedEpisodes,
      stats,
      pendingQueues,
    };
    await writeJson(filePath, payload);
  }
}
