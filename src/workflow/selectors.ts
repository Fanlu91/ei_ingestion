import {
  StageStatus,
  TrackerChannelEntry,
  TrackerEpisodeEntry,
  TrackerGuestEntry,
  WorkflowStageKey,
  WorkflowTracker,
  stageIsCleared,
} from "./types";

const EPISODE_STAGE_DEPENDENCIES: Partial<Record<WorkflowStageKey, WorkflowStageKey[]>> = {
  guestEnrichment: ["episodeBootstrap"],
  episodeEnrichment: ["episodeBootstrap"],
  presentationPrep: ["episodeEnrichment"],
};

type ChannelFilter = {
  stage?: WorkflowStageKey;
  inputs?: string[];
};

export function findChannelMatches(
  tracker: WorkflowTracker,
  inputs: string[],
): TrackerChannelEntry[] {
  if (inputs.length === 0) {
    return [];
  }
  const lowered = inputs.map((value) => value.trim().toLowerCase());
  return Object.values(tracker.channels).filter(
    (channel) =>
      lowered.includes(channel.slug.toLowerCase()) ||
      lowered.includes(channel.id.toLowerCase()) ||
      lowered.includes(channel.descriptor.toLowerCase()),
  );
}

export function getChannelsForStage(
  tracker: WorkflowTracker,
  filter: ChannelFilter,
): TrackerChannelEntry[] {
  if (filter.inputs && filter.inputs.length > 0) {
    return findChannelMatches(tracker, filter.inputs);
  }
  if (!filter.stage) {
    return Object.values(tracker.channels);
  }
  return Object.values(tracker.channels).filter((channel) => {
    const status = channel.stages[filter.stage!];
    return !stageIsCleared(status);
  });
}

export function getEpisodesForStage(
  tracker: WorkflowTracker,
  stage: WorkflowStageKey,
  options: {
    channelInputs?: string[];
    videoIds?: string[];
    limit?: number;
    force?: boolean;
  },
): Array<{ channel: TrackerChannelEntry; episode: TrackerEpisodeEntry }> {
  const matches: Array<{ channel: TrackerChannelEntry; episode: TrackerEpisodeEntry }> = [];
  const channelPool =
    options.channelInputs && options.channelInputs.length > 0
      ? findChannelMatches(tracker, options.channelInputs)
      : Object.values(tracker.channels);
  const videoFilter = (options.videoIds ?? []).map((id) => id.toLowerCase());
  const limit = options.limit && options.limit > 0 ? options.limit : Number.POSITIVE_INFINITY;

  const toTimestamp = (value: string | null | undefined): number | null => {
    if (!value) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  for (const channel of channelPool) {
    for (const episode of Object.values(channel.episodes)) {
      if (videoFilter.length > 0 && !videoFilter.includes(episode.videoId.toLowerCase())) {
        continue;
      }
      const status: StageStatus | undefined = episode.stages[stage];
      if (!options.force && stageIsCleared(status) && !(options.videoIds?.length > 0)) {
        continue;
      }
      const dependencies = EPISODE_STAGE_DEPENDENCIES[stage];
      if (!options.force && dependencies?.length) {
        const unmetDependency = dependencies.some((dependency) => !stageIsCleared(episode.stages[dependency]));
        if (unmetDependency) {
          continue;
        }
      }
      matches.push({ channel, episode });
    }
  }

  const sorted = matches.sort((a, b) => {
    const aPublished = toTimestamp(a.episode.publishedAt);
    const bPublished = toTimestamp(b.episode.publishedAt);
    if (aPublished !== null && bPublished !== null && aPublished !== bPublished) {
      return bPublished - aPublished;
    }
    if (aPublished !== null && bPublished === null) return -1;
    if (aPublished === null && bPublished !== null) return 1;
    const aTouched = toTimestamp(a.episode.lastTouchedAt);
    const bTouched = toTimestamp(b.episode.lastTouchedAt);
    if (aTouched !== null && bTouched !== null && aTouched !== bTouched) {
      return bTouched - aTouched;
    }
    return a.episode.slug.localeCompare(b.episode.slug);
  });

  if (limit === Number.POSITIVE_INFINITY || sorted.length <= limit) {
    return sorted;
  }
  return sorted.slice(0, limit);
}

export function getGuestsForStage(
  tracker: WorkflowTracker,
  stage: WorkflowStageKey,
  options: { guestSlugs?: string[]; limit?: number },
): TrackerGuestEntry[] {
  const entries = Object.values(tracker.guests);
  const targets = options.guestSlugs?.length
    ? entries.filter((guest) =>
        options.guestSlugs!.some((slug) => slug.toLowerCase() === guest.slug.toLowerCase()),
      )
    : entries.filter((guest) => !stageIsCleared(guest.stages[stage]));
  if (!options.limit || options.limit <= 0 || targets.length <= options.limit) {
    return targets;
  }
  return targets.slice(0, options.limit);
}
