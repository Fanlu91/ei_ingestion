import fs from "node:fs/promises";
import path from "node:path";

import { PROCESSING_ROOT } from "./types";

export const CHANNEL_STAGE_FILES = {
  profile: "channel-profile.json",
  episodeList: "episode-list.json",
};

export const EPISODE_STAGE_FILES = {
  basicInfo: "basic_episode_info.json",
  transcriptRaw: "transcript-raw.json",
  transcriptMerged: "transcript-merged.txt",
  llmSummary: "episode_info_from_llm.json",
  episodePage: "episode_page.json",
};

export const GUEST_STAGE_FILES = {
  llmInfo: "guest_info_from_llm.json",
  webInfo: "guest_info_from_web.json",
  guestPage: "guest_page.json",
};

export function getChannelDir(channelSlug: string): string {
  return path.join(PROCESSING_ROOT, "channel", channelSlug);
}

export function getEpisodeDir(channelSlug: string, episodeSlug: string): string {
  return path.join(getChannelDir(channelSlug), episodeSlug);
}

export function getGuestDir(guestSlug: string): string {
  return path.join(PROCESSING_ROOT, "guest", guestSlug);
}

export function getWorkflowDir(): string {
  return path.join(PROCESSING_ROOT, "workflow");
}

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}
