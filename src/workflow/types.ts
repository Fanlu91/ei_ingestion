import path from "node:path";

import { buildChannelDebugPath } from "../utils/debug-paths";

export const WORKFLOW_STAGE_KEYS = [
  "channelSetup",
  "episodeList",
  "episodeBootstrap",
  "guestEnrichment",
  "episodeEnrichment",
  "presentationPrep",
] as const;

export type WorkflowStageKey = (typeof WORKFLOW_STAGE_KEYS)[number];

export interface StageDefinition {
  key: WorkflowStageKey;
  order: number;
  label: string;
  description: string;
  scope: "channel" | "episode" | "guest" | "presentation";
  outputFiles: string[];
}

export const STAGE_DEFINITIONS: Record<WorkflowStageKey, StageDefinition> = {
  channelSetup: {
    key: "channelSetup",
    order: 0,
    label: "Stage 0 · Channel Setup",
    description: "Initializes processing folders and stores the channel profile.",
    scope: "channel",
    outputFiles: ["channel-profile.json"],
  },
  episodeList: {
    key: "episodeList",
    order: 1,
    label: "Stage 1 · Episode List",
    description: "Refreshes the uploads playlist snapshot and tracking stats.",
    scope: "channel",
    outputFiles: ["episode-list.json"],
  },
  episodeBootstrap: {
    key: "episodeBootstrap",
    order: 2,
    label: "Stage 2 · Episode Bootstrap",
    description: "Records video metadata and fetches the raw transcript per episode.",
    scope: "episode",
    outputFiles: ["basic_episode_info.json", "transcript-raw.json"],
  },
  guestEnrichment: {
    key: "guestEnrichment",
    order: 3,
    label: "Stage 3 · Guest Enrichment",
    description: "Extracts guest leads, runs the guest LLM, and hydrates open-web profiles.",
    scope: "guest",
    outputFiles: ["guest_info_from_llm.json", "guest_info_from_web.json"],
  },
  episodeEnrichment: {
    key: "episodeEnrichment",
    order: 4,
    label: "Stage 4 · Episode Enrichment",
    description: "Merges transcripts and runs the long-form LLM summarizer.",
    scope: "episode",
    outputFiles: ["transcript-merged.txt", "episode_info_from_llm.json"],
  },
  presentationPrep: {
    key: "presentationPrep",
    order: 5,
    label: "Stage 5 · Presentation Prep",
    description: "Materializes episode_page and guest_page JSON for the frontend.",
    scope: "presentation",
    outputFiles: ["episode_page.json", "guest_page.json"],
  },
};

export type StageState = "pending" | "in-progress" | "completed" | "skipped" | "failed";

export interface StageStatus {
  state: StageState;
  updatedAt: string;
  note?: string;
  outputPath?: string | string[];
  runId?: string;
}

export type StageStatusInput = Omit<StageStatus, "updatedAt"> & {
  updatedAt?: string;
};

export interface TrackerEpisodeEntry {
  videoId: string;
  title: string;
  slug: string;
  description: string | null;
  publishedAt: string | null;
  playlistPosition: number | null;
  playlistUpdatedAt: string | null;
  channelSlug: string;
  guestSlugs: string[];
  stages: Partial<Record<WorkflowStageKey, StageStatus>>;
  lastTouchedAt: string;
}

export interface TrackerGuestEntry {
  slug: string;
  name: string | null;
  sourceEpisodeIds: string[];
  stages: Partial<Record<WorkflowStageKey, StageStatus>>;
  createdAt: string;
  lastTouchedAt: string;
}

export interface TrackerChannelEntry {
  id: string;
  slug: string;
  title: string;
  descriptor: string;
  uploadsPlaylistId: string | null;
  stages: Partial<Record<WorkflowStageKey, StageStatus>>;
  createdAt: string;
  lastTouchedAt: string;
  stats: {
    totalEpisodes: number;
    stage2Completed: number;
    stage3Completed: number;
    stage4Completed: number;
    stage5Completed: number;
  };
  episodes: Record<string, TrackerEpisodeEntry>;
}

export interface WorkflowTracker {
  version: number;
  updatedAt: string;
  channels: Record<string, TrackerChannelEntry>;
  guests: Record<string, TrackerGuestEntry>;
}

export const TRACKER_VERSION = 1;

export const PROCESSING_ROOT = path.resolve(process.cwd(), "processing");

export function stageIsCleared(status?: StageStatus): boolean {
  return status?.state === "completed" || status?.state === "skipped";
}

export function resolveChannelSlug(channelId: string, channelTitle: string): {
  slug: string;
  dir: string;
} {
  const debugPath = buildChannelDebugPath({
    channelId,
    channelTitle,
  });
  return {
    slug: debugPath.channelSlug,
    dir: debugPath.channelDir,
  };
}
