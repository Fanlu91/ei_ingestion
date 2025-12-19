import {
  StageStatus,
  STAGE_DEFINITIONS,
  TrackerChannelEntry,
  TrackerEpisodeEntry,
  TrackerGuestEntry,
  WorkflowStageKey,
  WorkflowTracker,
  stageIsCleared,
} from "./types";

interface PendingEpisodeItem {
  videoId: string;
  title: string;
  stage: WorkflowStageKey;
  publishedAt: string | null;
}

export interface ChannelSummary {
  slug: string;
  title: string;
  stages: Record<WorkflowStageKey, StageStatus | undefined>;
  stats: TrackerChannelEntry["stats"];
  pendingEpisodes: PendingEpisodeItem[];
  updatedAt: string;
}

export interface GuestSummary {
  guest: TrackerGuestEntry;
  pendingStages: WorkflowStageKey[];
}

export interface WorkflowSummary {
  channels: ChannelSummary[];
  guests: GuestSummary[];
}

function collectPendingEpisodes(channel: TrackerChannelEntry): PendingEpisodeItem[] {
  const pending: PendingEpisodeItem[] = [];
  const sortedEpisodes = Object.values(channel.episodes).sort((a, b) => {
    const aDate = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const bDate = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return bDate - aDate;
  });
  for (const episode of sortedEpisodes) {
    if (!stageIsCleared(episode.stages.episodeBootstrap)) {
      pending.push({
        videoId: episode.videoId,
        title: episode.title,
        stage: "episodeBootstrap",
        publishedAt: episode.publishedAt,
      });
      continue;
    }
    if (!stageIsCleared(episode.stages.guestEnrichment)) {
      pending.push({
        videoId: episode.videoId,
        title: episode.title,
        stage: "guestEnrichment",
        publishedAt: episode.publishedAt,
      });
      continue;
    }
    if (!stageIsCleared(episode.stages.episodeEnrichment)) {
      pending.push({
        videoId: episode.videoId,
        title: episode.title,
        stage: "episodeEnrichment",
        publishedAt: episode.publishedAt,
      });
      continue;
    }
    if (!stageIsCleared(episode.stages.presentationPrep)) {
      pending.push({
        videoId: episode.videoId,
        title: episode.title,
        stage: "presentationPrep",
        publishedAt: episode.publishedAt,
      });
    }
  }
  return pending;
}

export function summarizeChannel(channel: TrackerChannelEntry): ChannelSummary {
  return {
    slug: channel.slug,
    title: channel.title,
    stages: channel.stages,
    stats: channel.stats,
    pendingEpisodes: collectPendingEpisodes(channel).slice(0, 8),
    updatedAt: channel.lastTouchedAt,
  };
}

export function summarizeGuests(tracker: WorkflowTracker): GuestSummary[] {
  return Object.values(tracker.guests)
    .map((guest) => {
      const pendingStages: WorkflowStageKey[] = [];
      if (!stageIsCleared(guest.stages.guestEnrichment)) {
        pendingStages.push("guestEnrichment");
      }
      if (!stageIsCleared(guest.stages.presentationPrep)) {
        pendingStages.push("presentationPrep");
      }
      return {
        guest,
        pendingStages,
      };
    })
    .filter((entry) => entry.pendingStages.length > 0);
}

export function summarizeTracker(tracker: WorkflowTracker): WorkflowSummary {
  return {
    channels: Object.values(tracker.channels).map((channel) => summarizeChannel(channel)),
    guests: summarizeGuests(tracker),
  };
}

export function renderSummaryLines(summary: WorkflowSummary): string[] {
  const lines: string[] = [];
  for (const channel of summary.channels) {
    lines.push(`Channel ${channel.title} (${channel.slug})`);
    for (const stageKey of Object.keys(STAGE_DEFINITIONS) as WorkflowStageKey[]) {
      const stage = STAGE_DEFINITIONS[stageKey];
      const status = channel.stages[stageKey];
      const state = status?.state ?? "pending";
      const timestamp = status?.updatedAt ?? "n/a";
      lines.push(`  - ${stage.label}: ${state}${status?.note ? ` (${status.note})` : ""} @ ${timestamp}`);
    }
    lines.push(
      `  - Episodes: total=${channel.stats.totalEpisodes} | stage2=${channel.stats.stage2Completed} | stage3=${channel.stats.stage3Completed} | stage4=${channel.stats.stage4Completed} | stage5=${channel.stats.stage5Completed}`,
    );
    if (channel.pendingEpisodes.length > 0) {
      lines.push("  - Pending episodes:");
      for (const pending of channel.pendingEpisodes) {
        const stageLabel = STAGE_DEFINITIONS[pending.stage].label;
        lines.push(
          `      • ${pending.videoId} → ${stageLabel} (${pending.title}${pending.publishedAt ? ` · ${pending.publishedAt}` : ""})`,
        );
      }
    } else {
      lines.push("  - Pending episodes: none");
    }
    lines.push("");
  }

  if (summary.guests.length > 0) {
    lines.push("Guests awaiting action:");
    for (const guestEntry of summary.guests.slice(0, 20)) {
      lines.push(
        `  - ${guestEntry.guest.slug} (${guestEntry.guest.name ?? "unknown"}) → ${guestEntry.pendingStages
          .map((stage) => STAGE_DEFINITIONS[stage].label)
          .join(", ")}`,
      );
    }
  }

  return lines;
}
