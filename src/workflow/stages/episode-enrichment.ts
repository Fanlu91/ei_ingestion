import fs from "node:fs/promises";
import path from "node:path";

import type { NormalizedYouTubeChannel, PlaylistEntry } from "../../youtube/types";
import { fetchTranscriptWithCache } from "../../transcript/fetch";
import type { TranscriptDocument } from "../../transcript/types";
import { mergeTranscriptFile } from "../../transcript/merge";
import { processTranscriptWithLlm } from "../../llm/process-transcript";
import { EPISODE_STAGE_FILES, GUEST_STAGE_FILES, ensureDir, getChannelDir, getEpisodeDir, getGuestDir } from "../paths";
import { BasicEpisodeInfo, EpisodeLlmInfo, GuestLlmInfoDocument } from "../documents";
import { refreshEpisodeListStatuses } from "../episode-list-document";
import { getEpisodesForStage } from "../selectors";
import { recomputeChannelStats, updateStageStatus } from "../tracker";
import { stageIsCleared, type TrackerChannelEntry, type TrackerEpisodeEntry } from "../types";
import { fileExists, readJson, writeJson } from "../utils";
import type { StageRunner } from "./base";
import type { Logger } from "../../logger";
import { recordStageStatusSafe } from "../status-db";

async function loadChannelProfile(channel: TrackerChannelEntry): Promise<NormalizedYouTubeChannel> {
  const profilePath = path.join(getChannelDir(channel.slug), "channel-profile.json");
  const profile = await readJson<NormalizedYouTubeChannel>(profilePath);
  if (!profile) {
    throw new Error(
      `Channel profile missing at ${profilePath}. Run stage 0 for ${channel.slug} first.`,
    );
  }
  return profile;
}

async function loadBasicEpisodeInfo(
  channelSlug: string,
  episodeSlug: string,
): Promise<BasicEpisodeInfo> {
  const episodeDir = getEpisodeDir(channelSlug, episodeSlug);
  const basicInfoPath = path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo);
  const doc = await readJson<BasicEpisodeInfo>(basicInfoPath);
  if (!doc) {
    throw new Error("basic_episode_info.json missing. Run stage 2 first.");
  }
  return doc;
}

async function loadGuestPromptDetails(guestSlugs: string[]): Promise<{ names: string[]; bios: string[] }> {
  if (!guestSlugs || guestSlugs.length === 0) {
    return { names: [], bios: [] };
  }
  const names: string[] = [];
  const bios: string[] = [];
  for (const slug of guestSlugs) {
    const guestDir = getGuestDir(slug);
    const basicInfoPath = path.join(guestDir, GUEST_STAGE_FILES.llmInfo);
    const guest = await readJson<GuestLlmInfoDocument>(basicInfoPath);
    if (!guest) {
      continue;
    }
    const name = guest.insight.name?.trim();
    if (name) {
      names.push(name);
    }
    const headline =
      guest.insight.display_title?.trim() ??
      guest.insight.displayTitle?.trim() ??
      guest.insight.roleOrTitle?.trim() ??
      null;
    const bio =
      guest.insight.bio?.trim() ??
      guest.insight.description?.trim() ??
      guest.insight.descriptionSnippet?.trim() ??
      null;
    const identityHighlights = [
      ...(Array.isArray(guest.insight.identity?.occupations)
        ? guest.insight.identity?.occupations ?? []
        : []),
      ...(Array.isArray(guest.insight.identity?.known_for)
        ? guest.insight.identity?.known_for ?? []
        : []),
      ...(Array.isArray(guest.insight.identity?.knownFor)
        ? guest.insight.identity?.knownFor ?? []
        : []),
    ]
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter((entry) => entry.length > 0);
    const derivedIdentity = identityHighlights.length > 0 ? identityHighlights.slice(0, 2).join(", ") : null;
    const description = bio ?? headline ?? derivedIdentity;
    if (description) {
      bios.push(name ? `${name}: ${description}` : description);
    }
  }
  return { names, bios };
}

function fallbackPlaylistEntry(episode: TrackerEpisodeEntry): PlaylistEntry {
  return {
    videoId: episode.videoId,
    title: episode.title,
    description: episode.description ?? "",
    publishedAt: episode.publishedAt,
    position: episode.playlistPosition,
    raw: {},
  };
}

async function ensureTranscript(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  force: boolean,
  logger: Logger,
): Promise<{ path: string; data: TranscriptDocument }> {
  const episodeDir = getEpisodeDir(channel.slug, episode.slug);
  await ensureDir(episodeDir);
  const transcriptPath = path.join(episodeDir, EPISODE_STAGE_FILES.transcriptRaw);
  if (force || !(await fileExists(transcriptPath))) {
    const result = await fetchTranscriptWithCache(episode.videoId, {
      cacheDir: episodeDir,
      fileName: EPISODE_STAGE_FILES.transcriptRaw,
      force,
      logger,
    });
    return { path: result.cachePath, data: result.data };
  }
  const transcript = await readJson<TranscriptDocument>(transcriptPath);
  if (!transcript) {
    const result = await fetchTranscriptWithCache(episode.videoId, {
      cacheDir: episodeDir,
      fileName: EPISODE_STAGE_FILES.transcriptRaw,
      force: true,
      logger,
    });
    return { path: result.cachePath, data: result.data };
  }
  return { path: transcriptPath, data: transcript };
}

async function persistEpisodeLlm(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  info: EpisodeLlmInfo,
): Promise<string> {
  const episodeDir = getEpisodeDir(channel.slug, episode.slug);
  const filePath = path.join(episodeDir, EPISODE_STAGE_FILES.llmSummary);
  await writeJson(filePath, info);
  return filePath;
}

export const runEpisodeEnrichmentStage: StageRunner = async ({ tracker, options, logger }) => {
  const targets = getEpisodesForStage(tracker, "episodeEnrichment", {
    channelInputs: options.channels,
    videoIds: options.videos,
    limit: options.limit,
    force: options.force,
  });

  if (targets.length === 0) {
    logger.info("No episodes are pending episode enrichment.");
    return { processed: 0, skipped: 0, pending: 0 };
  }

  let processed = 0;
  let skipped = 0;

  for (const { channel, episode } of targets) {
    const episodeLog = logger.child(`${channel.slug}/${episode.videoId}`);
    episodeLog.step("Starting episode enrichment", {
      slug: episode.slug,
      channel: channel.slug,
      manualLlm: options.manualLlm,
      force: options.force,
    });
    try {
      const [channelProfile, basicInfo] = await Promise.all([
        loadChannelProfile(channel),
        loadBasicEpisodeInfo(channel.slug, episode.slug),
      ]);
      const transcript = await ensureTranscript(channel, episode, options.force, episodeLog);
      const episodeDir = getEpisodeDir(channel.slug, episode.slug);
      const mergedPath = path.join(episodeDir, EPISODE_STAGE_FILES.transcriptMerged);
      await mergeTranscriptFile(transcript.path, mergedPath, { logger: episodeLog });
      episodeLog.step("Transcript prepared", {
        source: path.relative(process.cwd(), transcript.path),
        merged: path.relative(process.cwd(), mergedPath),
        snippets: transcript.data.snippets.length,
      });
      const transcriptText = await fs.readFile(mergedPath, "utf8");
      const { names: guestNames, bios: guestBios } = await loadGuestPromptDetails(episode.guestSlugs ?? []);
      const manualPromptPath = path.join(episodeDir, "manual-llm", "transcript-analysis-prompt.md");
      const manualOutputPath = path.join(episodeDir, "manual-llm", "transcript-analysis-output.md");
      const llmOutputPath = path.join(episodeDir, EPISODE_STAGE_FILES.llmSummary);

      const playlistEntry = basicInfo.playlistEntry ?? fallbackPlaylistEntry(episode);
      const analysis = await processTranscriptWithLlm({
        channel: channelProfile,
        playlistEntry,
        video: basicInfo.video,
        transcript: transcript.data,
        transcriptText,
        guestNames,
        guestBios,
        logger: episodeLog,
        manualMode: {
          enabled: options.manualLlm,
          promptPath: manualPromptPath,
          outputPath: manualOutputPath,
        },
      });
      const llmDocument = analysis.document;
      if (!llmDocument || typeof llmDocument !== "object") {
        throw new Error("Transcript analysis did not return a structured object.");
      }
      const sectionsValue =
        (llmDocument as { sections?: unknown }).sections ??
        (llmDocument as { segments?: unknown }).segments;
      const qasValue =
        (llmDocument as { qas?: unknown }).qas ?? (llmDocument as { qa?: unknown }).qa;
      const insightsValue = (llmDocument as { insights?: unknown }).insights;
      const sectionCount = Array.isArray(sectionsValue) ? sectionsValue.length : undefined;
      const qaCount = Array.isArray(qasValue) ? qasValue.length : undefined;
      const insightCount = Array.isArray(insightsValue) ? insightsValue.length : undefined;
      episodeLog.step("Transcript analysis complete", {
        model: analysis.model,
        sections: sectionCount,
        qaEntries: qaCount,
        insights: insightCount,
        manualMode: options.manualLlm,
      });

      const llmPath = await persistEpisodeLlm(channel, episode, llmDocument as EpisodeLlmInfo);
      const summaryParts: string[] = [];
      if (typeof sectionCount === "number") {
        summaryParts.push(`${sectionCount} segments`);
      }
      if (typeof qaCount === "number") {
        summaryParts.push(`${qaCount} Q&A items`);
      }
      if (typeof insightCount === "number") {
        summaryParts.push(`${insightCount} insights`);
      }
      updateStageStatus(episode, "episodeEnrichment", {
        state: "completed",
        outputPath: [path.relative(process.cwd(), llmPath)],
        note: summaryParts.length > 0 ? `LLM summary ready (${summaryParts.join(", ")})` : "LLM summary ready",
      });
      await recordStageStatusSafe({
        entityType: "episode",
        entityId: episode.videoId,
        stageKey: "episodeEnrichment",
        state: "completed",
        note: summaryParts.length > 0 ? `LLM summary ready (${summaryParts.join(", ")})` : "LLM summary ready",
        outputPath: [path.relative(process.cwd(), llmPath)],
      });
      recomputeChannelStats(channel);
      await refreshEpisodeListStatuses(channel);
      processed += 1;
      episodeLog.step("Episode enrichment completed", {
        llmPath: path.relative(process.cwd(), llmPath),
        guestContext: guestNames.length,
      });
    } catch (error) {
      skipped += 1;
      episodeLog.error("Episode enrichment failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pending = Object.values(tracker.channels).reduce((acc, chan) => {
    const outstanding = Object.values(chan.episodes).filter(
      (episode) => !stageIsCleared(episode.stages.episodeEnrichment),
    ).length;
    return acc + outstanding;
  }, 0);

  return { processed, skipped, pending };
};
