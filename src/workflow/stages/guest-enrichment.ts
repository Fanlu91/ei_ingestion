import path from "node:path";

import { fetchGuestProfile } from "../../guests/profile";
import type { GuestProfile } from "../../guests/profile";
import type { EpisodeGuestInsight } from "../../llm/shared";
import { getGuestsWithLlm } from "../../llm/get-guest";
import { EPISODE_STAGE_FILES, GUEST_STAGE_FILES, ensureDir, getEpisodeDir, getGuestDir } from "../paths";
import { BasicEpisodeInfo, GuestLlmInfoDocument, GuestWebInfoDocument } from "../documents";
import { refreshEpisodeListStatuses } from "../episode-list-document";
import { getEpisodesForStage } from "../selectors";
import { ensureGuestEntry, recomputeChannelStats, updateStageStatus } from "../tracker";
import { stageIsCleared, type TrackerEpisodeEntry } from "../types";
import { nowIso, readJson, slugify, writeJson } from "../utils";
import type { StageRunner } from "./base";
import { recordStageStatusSafe } from "../status-db";

interface GuestCandidate extends EpisodeGuestInsight {
  slug: string;
}

function coerceGuestInsightsFromDocument(document: unknown): EpisodeGuestInsight[] {
  if (!document || typeof document !== "object") {
    return [];
  }
  const guestsRaw = (document as { guests?: unknown }).guests;
  if (!Array.isArray(guestsRaw)) {
    return [];
  }
  const guests: EpisodeGuestInsight[] = [];
  for (const entry of guestsRaw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string" || name.trim().length === 0) {
      continue;
    }
    guests.push(entry as EpisodeGuestInsight);
  }
  return guests;
}

function assignGuestSlugs(guests: EpisodeGuestInsight[]): GuestCandidate[] {
  const used = new Set<string>();
  return guests.map((guest, index) => {
    const baseOptions = [
      guest.name,
      guest.display_title,
      guest.displayTitle,
      guest.youtubeChannel,
      guest.wikidataId,
      guest.knowledgeGraphId,
      `guest-${index + 1}`,
    ];
    let baseSlug = "";
    for (const option of baseOptions) {
      if (!option) continue;
      const candidate = slugify(option);
      if (candidate) {
        baseSlug = candidate;
        break;
      }
    }
    if (!baseSlug) {
      baseSlug = `guest-${index + 1}`;
    }
    let slug = baseSlug;
    let suffix = 1;
    while (used.has(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    used.add(slug);
    return { ...guest, slug };
  });
}

async function persistGuestLlmInfo(
  guest: GuestCandidate,
  episode: TrackerEpisodeEntry,
  generation: { model: string; generatedAt: string; descriptionSnippet: string | null },
): Promise<string> {
  const guestDir = getGuestDir(guest.slug);
  await ensureDir(guestDir);
  const payload: GuestLlmInfoDocument = {
    slug: guest.slug,
    generatedAt: generation.generatedAt,
    model: generation.model,
    insight: guest,
    warnings: [],
    source: {
      videoId: episode.videoId,
      episodeSlug: episode.slug,
      descriptionSnippet: generation.descriptionSnippet,
    },
  };
  const filePath = path.join(guestDir, GUEST_STAGE_FILES.llmInfo);
  await writeJson(filePath, payload);
  return filePath;
}

function resolveGuestQuery(guest: GuestCandidate): string {
  const candidates = [
    guest.name,
    guest.display_title,
    guest.displayTitle,
    guest.bio,
    guest.descriptionSnippet,
    guest.roleOrTitle,
    guest.category,
    guest.identity?.occupations?.[0],
    guest.identity?.known_for?.[0],
    guest.identity?.knownFor?.[0],
    guest.wikidataId,
    guest.knowledgeGraphId,
    guest.slug,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return guest.slug;
}

async function persistGuestWebInfo(guest: GuestCandidate, profile: GuestProfile): Promise<string> {
  const guestDir = getGuestDir(guest.slug);
  await ensureDir(guestDir);
  const payload: GuestWebInfoDocument = {
    slug: guest.slug,
    query: profile.query,
    fetchedAt: profile.fetchedAt,
    knowledgeGraph: profile.knowledgeGraph,
    wikipedia: profile.wikipedia,
    sameAsDetails: profile.sameAsDetails,
    wikidataId: profile.wikidataId,
    wikidata: profile.wikidata,
  };
  const filePath = path.join(guestDir, GUEST_STAGE_FILES.webInfo);
  await writeJson(filePath, payload);
  return filePath;
}


async function loadBasicEpisodeInfo(
  channelSlug: string,
  episode: TrackerEpisodeEntry,
): Promise<BasicEpisodeInfo | null> {
  const episodeDir = getEpisodeDir(channelSlug, episode.slug);
  const basicInfoPath = path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo);
  return readJson<BasicEpisodeInfo>(basicInfoPath);
}

export const runGuestEnrichmentStage: StageRunner = async ({ tracker, options, logger }) => {
  const targets = getEpisodesForStage(tracker, "guestEnrichment", {
    channelInputs: options.channels,
    videoIds: options.videos,
    limit: options.limit,
    force: options.force,
  });

  if (targets.length === 0) {
    logger.info("No episodes are pending guest enrichment.");
    return { processed: 0, skipped: 0, pending: 0 };
  }

  const googleApiKey =
    process.env.GOOGLE_KNOWLEDGE_GRAPH_API_KEY ?? process.env.GOOGLE_API_KEY ?? null;
  if (!googleApiKey) {
    logger.warn("GOOGLE_KNOWLEDGE_GRAPH_API_KEY missing; guest web enrichment will be skipped.");
  }
  const wikipediaUserAgent = process.env.WIKIPEDIA_USER_AGENT;

  let processed = 0;
  let skipped = 0;

  for (const { channel, episode } of targets) {
    const episodeLog = logger.child(`${channel.slug}/${episode.videoId}`);
    const episodeDir = getEpisodeDir(channel.slug, episode.slug);
    const basicInfo = await loadBasicEpisodeInfo(channel.slug, episode);
    if (!basicInfo) {
      episodeLog.warn("Missing basic_episode_info.json; run stage 2 first.");
      skipped += 1;
      continue;
    }
    episodeLog.step("Starting guest enrichment", {
      slug: episode.slug,
      channel: channel.slug,
    });

    try {
      const llmResult = await getGuestsWithLlm({
        video: basicInfo.video,
        logger: episodeLog,
      });
      const insights = coerceGuestInsightsFromDocument(llmResult.document);
      episodeLog.step("LLM guest extraction complete", {
        candidates: insights.length,
      });

      if (insights.length === 0) {
        episodeLog.warn("LLM did not return guest candidates.");
        skipped += 1;
        continue;
      }

      const guests = assignGuestSlugs(insights);
      const guestLogEntries: Array<{
        slug: string;
        llmInfoPath: string;
        webInfoPath: string | null;
      }> = [];
      const episodeGuestSlugs: string[] = [];

      for (const guest of guests) {
        try {
          const llmInfoPath = await persistGuestLlmInfo(guest, episode, {
            model: llmResult.model,
            generatedAt: llmResult.generatedAt,
            descriptionSnippet: null,
          });
          const relativeLlmInfoPath = path.relative(process.cwd(), llmInfoPath);
          let relativeWebInfoPath: string | null = null;
          if (googleApiKey) {
            const guestQuery = resolveGuestQuery(guest);
            try {
              const profile = await fetchGuestProfile({
                slug: guest.slug,
                query: guestQuery,
                googleApiKey,
                wikipediaUserAgent,
              });
              const webInfoPath = await persistGuestWebInfo(guest, profile);
              relativeWebInfoPath = path.relative(process.cwd(), webInfoPath);
              episodeLog.step("Guest open-web data saved", {
                guest: guest.slug,
                query: guestQuery,
                webInfo: relativeWebInfoPath,
              });
            } catch (webError) {
              episodeLog.warn("Guest open-web enrichment skipped", {
                guest: guest.slug,
                error: webError instanceof Error ? webError.message : String(webError),
              });
            }
          }
          guestLogEntries.push({
            slug: guest.slug,
            llmInfoPath: relativeLlmInfoPath,
            webInfoPath: relativeWebInfoPath,
          });
          episodeGuestSlugs.push(guest.slug);
          const guestEntry = ensureGuestEntry(tracker, {
            slug: guest.slug,
            name: guest.name,
            sourceEpisodeId: episode.videoId,
          });
          const outputPaths = [relativeLlmInfoPath];
          if (relativeWebInfoPath) {
            outputPaths.push(relativeWebInfoPath);
          }
          updateStageStatus(guestEntry, "guestEnrichment", {
            state: "completed",
            outputPath: outputPaths,
          });
          await recordStageStatusSafe({
            entityType: "guest",
            entityId: guest.slug,
            stageKey: "guestEnrichment",
            state: "completed",
            outputPath: outputPaths,
          });
          episodeLog.step("Guest artifacts saved", {
            guest: guest.slug,
            llmInfo: relativeLlmInfoPath,
            webInfo: relativeWebInfoPath,
          });
        } catch (guestError) {
          episodeLog.error("Guest enrichment failed", {
            guest: guest.slug,
            error: guestError instanceof Error ? guestError.message : String(guestError),
          });
        }
      }

      const previousSlugs = Array.isArray(episode.guestSlugs) ? episode.guestSlugs : [];
      episode.guestSlugs = Array.from(new Set([...previousSlugs, ...episodeGuestSlugs]));
      updateStageStatus(episode, "guestEnrichment", {
        state: "completed",
        outputPath: guestLogEntries.flatMap((entry) =>
          entry.webInfoPath ? [entry.llmInfoPath, entry.webInfoPath] : [entry.llmInfoPath],
        ),
        note: `Guests enriched: ${episodeGuestSlugs.join(", ")}`,
      });
      await recordStageStatusSafe({
        entityType: "episode",
        entityId: episode.videoId,
        stageKey: "guestEnrichment",
        state: "completed",
        note: `Guests enriched: ${episodeGuestSlugs.join(", ")}`,
        outputPath: guestLogEntries.flatMap((entry) =>
          entry.webInfoPath ? [entry.llmInfoPath, entry.webInfoPath] : [entry.llmInfoPath],
        ),
      });
      processed += 1;
      recomputeChannelStats(channel);
      await refreshEpisodeListStatuses(channel);
      episodeLog.step("Guest enrichment completed", {
        guests: episodeGuestSlugs,
        manualLlm: options.manualLlm,
      });
    } catch (error) {
      skipped += 1;
      episodeLog.error("Guest enrichment failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pending = Object.values(tracker.channels).reduce((acc, channel) => {
    const outstanding = Object.values(channel.episodes).filter(
      (episode) => !stageIsCleared(episode.stages.guestEnrichment),
    ).length;
    return acc + outstanding;
  }, 0);

  return { processed, skipped, pending };
};
