import fs from "node:fs/promises";
import path from "node:path";

import type { TranscriptDocument } from "../../transcript/types";
import {
  EpisodeGuestIdentityProfile,
  EpisodeGuestInsight,
  EpisodeGuestLinks,
  EpisodeGuestSocialHandle,
  EpisodeLlmEvidence,
  EpisodeLlmInsight,
  EpisodeLlmInsightSource,
  EpisodeLlmMention,
  EpisodeLlmQaItem,
  EpisodeLlmSection,
  EpisodeLlmStructuredData,
  formatSeconds,
} from "../../llm/shared";
import { EPISODE_STAGE_FILES, GUEST_STAGE_FILES, ensureDir, getEpisodeDir, getGuestDir } from "../paths";
import {
  BasicEpisodeInfo,
  EpisodeLlmInfo,
  EpisodePageDocument,
  EpisodePageGuestSummary,
  EpisodePageQa,
  EpisodePageSection,
  EpisodePageSummary,
  EpisodePageVideoMetadata,
  EpisodeQuoteEntry,
  EpisodeTranscriptRef,
  GuestLlmInfoDocument,
  GuestPageAppearance,
  GuestPageDocument,
  GuestPageReferences,
  GuestPageSocialProfile,
  GuestWebInfoDocument,
} from "../documents";
import { refreshEpisodeListStatuses } from "../episode-list-document";
import { getEpisodesForStage } from "../selectors";
import { ensureGuestEntry, recomputeChannelStats, updateStageStatus } from "../tracker";
import { stageIsCleared, type TrackerChannelEntry, type TrackerEpisodeEntry, type WorkflowTracker } from "../types";
import { fileExists, nowIso, readJson, writeJson } from "../utils";
import type { StageRunner } from "./base";
import { recordStageStatusSafe } from "../status-db";
import { upsertEpisodeToDb } from "../db-upsert";

const THUMBNAIL_PRIORITY = ["maxres", "standard", "high", "medium", "default"] as const;

function relativePathFromCwd(targetPath: string): string {
  return path.relative(process.cwd(), targetPath);
}

function coerceString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

interface JsonValidationIssue {
  filePath: string;
  reason: string;
}

async function validateJsonFiles(filePaths: string[]): Promise<JsonValidationIssue[]> {
  const issues: JsonValidationIssue[] = [];
  for (const filePath of filePaths) {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      JSON.parse(raw);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      issues.push({ filePath, reason });
    }
  }
  return issues;
}

async function loadEpisodeDocuments(
  channelSlug: string,
  episodeSlug: string,
): Promise<{ basic: BasicEpisodeInfo; llm: EpisodeLlmInfo }> {
  const episodeDir = getEpisodeDir(channelSlug, episodeSlug);
  const [basic, llm] = await Promise.all([
    readJson<BasicEpisodeInfo>(path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo)),
    readJson<EpisodeLlmInfo>(path.join(episodeDir, EPISODE_STAGE_FILES.llmSummary)),
  ]);
  if (!basic || !llm) {
    throw new Error("Episode data incomplete. Ensure stages 2 and 4 have completed.");
  }
  return { basic, llm };
}

async function loadGuestDocuments(
  slug: string,
): Promise<{ basic: GuestLlmInfoDocument; web: GuestWebInfoDocument | null }> {
  const guestDir = getGuestDir(slug);
  const basic = await readJson<GuestLlmInfoDocument>(path.join(guestDir, GUEST_STAGE_FILES.llmInfo));
  if (!basic) {
    throw new Error(`Missing guest_info_from_llm.json for guest ${slug}`);
  }
  const web = await readJson<GuestWebInfoDocument>(path.join(guestDir, GUEST_STAGE_FILES.webInfo));
  return { basic, web };
}

async function persistEpisodePage(
  channel: TrackerChannelEntry,
  episode: TrackerEpisodeEntry,
  document: EpisodePageDocument,
): Promise<string> {
  const episodeDir = getEpisodeDir(channel.slug, episode.slug);
  const filePath = path.join(episodeDir, EPISODE_STAGE_FILES.episodePage);
  await writeJson(filePath, document);
  return filePath;
}

async function persistGuestPage(slug: string, payload: GuestPageDocument): Promise<string> {
  const guestDir = getGuestDir(slug);
  await ensureDir(guestDir);
  const filePath = path.join(guestDir, GUEST_STAGE_FILES.guestPage);
  await writeJson(filePath, payload);
  return filePath;
}

function pickThumbnail(thumbnails: BasicEpisodeInfo["video"]["thumbnails"]): string | null {
  for (const key of THUMBNAIL_PRIORITY) {
    const entry = thumbnails?.[key];
    if (entry?.url) {
      return entry.url;
    }
  }
  const fallback = Object.values(thumbnails ?? {}).find((candidate) => candidate?.url);
  return fallback?.url ?? null;
}

function buildVideoMetadata(basic: BasicEpisodeInfo): EpisodePageVideoMetadata {
  const youtubeUrl = basic.video.url ?? `https://www.youtube.com/watch?v=${basic.video.id}`;
  return {
    title: basic.video.title,
    description: basic.video.description,
    youtubeUrl,
    thumbnailUrl: pickThumbnail(basic.video.thumbnails),
    publishedAt: basic.video.publishedAt ?? basic.playlistEntry?.publishedAt ?? null,
    durationSeconds: basic.video.durationSeconds,
    channelTitle: basic.video.channelTitle ?? basic.channel.title,
    tags: basic.video.tags ?? [],
    stats: {
      viewCount: basic.video.statistics.viewCount,
      likeCount: basic.video.statistics.likeCount,
      commentCount: basic.video.statistics.commentCount,
    },
  };
}

function decorateVideoTitleWithHooks(
  metadata: EpisodePageVideoMetadata,
  hooks: string | null | undefined,
): EpisodePageVideoMetadata {
  const normalizedHooks = coerceString(hooks);
  if (!normalizedHooks) {
    return metadata;
  }
  return {
    ...metadata,
    title: `${metadata.title}: ${normalizedHooks}`,
  };
}

async function loadTranscriptRef(channelSlug: string, episodeSlug: string): Promise<EpisodeTranscriptRef | null> {
  const episodeDir = getEpisodeDir(channelSlug, episodeSlug);
  const rawPath = path.join(episodeDir, EPISODE_STAGE_FILES.transcriptRaw);
  const mergedPath = path.join(episodeDir, EPISODE_STAGE_FILES.transcriptMerged);
  const transcript = await readJson<TranscriptDocument>(rawPath);
  if (!transcript) {
    return null;
  }
  const mergedExists = await fileExists(mergedPath);
  return {
    path: relativePathFromCwd(rawPath),
    mergedPath: mergedExists ? relativePathFromCwd(mergedPath) : null,
    languageCode: transcript.language_code ?? null,
    snippetCount: Array.isArray(transcript.snippets) ? transcript.snippets.length : null,
  };
}

function normalizeSectionQuotes(
  quotes: EpisodeLlmSection["quotes"],
  sectionId: string,
  sectionLabel: string,
): EpisodeQuoteEntry[] {
  if (!Array.isArray(quotes)) {
    return [];
  }
  const sanitized: EpisodeQuoteEntry[] = [];
  for (const quote of quotes) {
    const text = coerceString(quote?.text);
    if (!text) continue;
    const at = coerceNumber(quote?.at);
    sanitized.push({
      speaker: coerceString((quote as { who?: unknown }).who),
      text,
      at,
      timestamp: at != null ? formatSeconds(at) : null,
      sectionId,
      sectionLabel,
    });
  }
  return sanitized;
}

function normalizeSections(raw: EpisodeLlmSection[] | undefined): EpisodePageSection[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((section, index) => {
      const id = coerceString(section?.id) ?? `section-${index + 1}`;
      const label = coerceString(section?.label) ?? `Section ${index + 1}`;
      const description = coerceString((section as { desc?: unknown })?.desc ?? (section as { description?: unknown })?.description) ?? "";
      const startSeconds = Math.max(0, coerceNumber(section?.start) ?? 0);
      const endSecondsRaw = coerceNumber(section?.end);
      const endSeconds = typeof endSecondsRaw === "number" && Number.isFinite(endSecondsRaw) ? Math.max(0, endSecondsRaw) : null;
      const tags = Array.isArray(section?.tags)
        ? section.tags
            .map((tag) => coerceString(tag))
            .filter((tag): tag is string => Boolean(tag))
        : [];
      const keywords = Array.isArray(section?.keywords)
        ? section.keywords
            .map((keyword) => coerceString(keyword))
            .filter((keyword): keyword is string => Boolean(keyword))
        : [];
      const quotes = normalizeSectionQuotes(section?.quotes, id, label);
      return {
        id,
        label,
        description,
        tags,
        keywords,
        startSeconds,
        startTime: formatSeconds(startSeconds),
        endSeconds,
        endTime: endSeconds != null ? formatSeconds(endSeconds) : null,
        durationSeconds: endSeconds != null ? Math.max(endSeconds - startSeconds, 0) : null,
        quotes,
      };
    })
    .filter((section) => section.label || section.description);
}

function collectQuotes(sections: EpisodePageSection[]): EpisodeQuoteEntry[] {
  return sections.flatMap((section) => section.quotes);
}

function buildKeywordsFromSections(sections: EpisodePageSection[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const section of sections) {
    for (const keyword of section.keywords) {
      const normalized = keyword.trim();
      if (!normalized) {
        continue;
      }
      const key = normalized.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      ordered.push(normalized);
    }
  }
  return ordered;
}

function findEvidenceSeconds(evidence?: EpisodeLlmEvidence[] | null): number | null {
  if (!Array.isArray(evidence)) {
    return null;
  }
  for (const entry of evidence) {
    const candidate = coerceNumber(entry?.at ?? entry?.startSec);
    if (candidate != null) {
      return candidate;
    }
  }
  return null;
}

function normalizeQaItems(raw: EpisodeLlmQaItem[] | undefined): EpisodePageQa[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const normalized: EpisodePageQa[] = [];
  for (const qa of raw) {
    const question = coerceString((qa as { q?: unknown }).q ?? qa.question);
    const answer = coerceString((qa as { a?: unknown }).a ?? qa.answer);
    if (!question || !answer) {
      continue;
    }
    const refs = Array.isArray(qa.refs)
      ? qa.refs.map((ref) => coerceString(ref)).filter((ref): ref is string => Boolean(ref))
      : [];
    const sourceEvidence = Array.isArray(qa.src) && qa.src.length > 0 ? qa.src : qa.evidence;
    const evidence: EpisodeLlmEvidence[] = [];
    if (Array.isArray(sourceEvidence)) {
      for (const entry of sourceEvidence) {
        const at = coerceNumber(entry?.at ?? entry?.startSec);
        const text = coerceString(entry?.text ?? entry?.snippet);
        if (at != null || text) {
          evidence.push({ at, text });
        }
      }
    }
    normalized.push({ question, answer, refs, evidence });
  }
  return normalized;
}

function normalizeMentions(raw: EpisodeLlmMention[] | undefined): EpisodeLlmMention[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const normalized: EpisodeLlmMention[] = [];
  for (const mention of raw) {
    const name = coerceString(mention?.name);
    const context = coerceString((mention as { ctx?: unknown })?.ctx ?? mention?.context);
    if (!name && !context) {
      continue;
    }
    const refs = Array.isArray(mention?.refs)
      ? mention.refs.map((ref) => coerceString(ref)).filter((ref): ref is string => Boolean(ref))
      : [];
    normalized.push({
      name,
      type: coerceString(mention?.type),
      refs,
      at: coerceNumber(mention?.at),
      ctx: context,
      context,
    });
  }
  return normalized;
}

function normalizeInsightSources(raw: EpisodeLlmInsight["src"]): EpisodeLlmInsightSource[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const normalized: EpisodeLlmInsightSource[] = [];
  for (const entry of raw) {
    const text = coerceString(entry?.text);
    if (!text) continue;
    normalized.push({
      who: coerceString(entry?.who),
      at: coerceNumber(entry?.at),
      text,
    });
  }
  return normalized;
}

function normalizeInsights(raw: EpisodeLlmInsight[] | undefined): EpisodeLlmInsight[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const normalized: EpisodeLlmInsight[] = [];
  for (const [index, insight] of raw.entries()) {
    const title = coerceString(insight?.title);
    const summary = coerceString(insight?.summary);
    if (!title || !summary) {
      continue;
    }
    const refs = Array.isArray(insight?.refs)
      ? insight.refs.map((ref) => coerceString(ref)).filter((ref): ref is string => Boolean(ref))
      : [];
    normalized.push({
      id: coerceString(insight?.id) ?? `insight-${index + 1}`,
      kind: (coerceString(insight?.kind) as EpisodeLlmInsight["kind"]) ?? null,
      title,
      summary,
      refs,
      src: normalizeInsightSources(insight?.src),
    });
  }
  return normalized;
}

function buildStructuredDocument(llm: EpisodeLlmInfo, fallbackTldr: string): EpisodeLlmStructuredData {
  const titleHooks = coerceString(
    (llm as { title_hooks?: unknown }).title_hooks ?? (llm as { titleHooks?: unknown }).titleHooks,
  );
  return {
    tldr: coerceString(llm.tldr) ?? fallbackTldr,
    title_hooks: titleHooks,
    sections: Array.isArray((llm as { sections?: unknown }).sections)
      ? ((llm as { sections: EpisodeLlmSection[] }).sections ?? [])
      : Array.isArray((llm as { segments?: unknown }).segments)
        ? ((llm as { segments: EpisodeLlmSection[] }).segments ?? [])
        : [],
    mentions: Array.isArray(llm.mentions) ? llm.mentions : [],
    qas: Array.isArray(llm.qas) ? llm.qas : [],
    insights: Array.isArray((llm as { insights?: unknown }).insights)
      ? ((llm as { insights: EpisodeLlmInsight[] }).insights ?? [])
      : [],
  };
}

function createEmptyGuestLinks(): EpisodeGuestLinks {
  return {
    official_website: null,
    x: null,
    instagram: null,
    youtube: null,
    facebook: null,
    reddit: null,
    telegram: null,
    patreon: null,
    tiktok: null,
    podcast: null,
    newsletter: null,
    wikipedia: null,
    other: [],
  };
}

function normalizeGuestLinks(raw: EpisodeGuestLinks | null | undefined): EpisodeGuestLinks {
  const base = createEmptyGuestLinks();
  if (!raw || typeof raw !== "object") {
    return base;
  }
  const other = Array.isArray(raw.other)
    ? raw.other
        .map((entry) => {
          const label = coerceString((entry as { label?: unknown }).label);
          const url = coerceString((entry as { url?: unknown }).url);
          if (!label || !url) {
            return null;
          }
          return { label, url };
        })
        .filter((entry): entry is { label: string; url: string } => Boolean(entry))
    : [];
  return {
    ...base,
    ...raw,
    other,
  };
}

function categorizeLinkTarget(url: string): { slot: keyof EpisodeGuestLinks | "other"; label?: string } {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes("twitter.com") || host.includes("x.com")) {
      return { slot: "x" };
    }
    if (host.includes("instagram.com")) {
      return { slot: "instagram" };
    }
    if (host.includes("youtube.com") || host === "youtu.be") {
      return { slot: "youtube" };
    }
    if (host.includes("facebook.com")) {
      return { slot: "facebook" };
    }
    if (host.includes("reddit.com") || host.endsWith("redd.it")) {
      return { slot: "reddit" };
    }
    if (host.includes("t.me") || host.includes("telegram.")) {
      return { slot: "telegram" };
    }
    if (host.includes("patreon.com")) {
      return { slot: "patreon" };
    }
    if (host.includes("tiktok.com")) {
      return { slot: "tiktok" };
    }
    if (host.includes("spotify.com") || host.includes("apple.com") || host.includes("podcasts.google.com")) {
      return { slot: "podcast" };
    }
    if (host.includes("substack.com") || host.includes("behiiv.com")) {
      return { slot: "newsletter" };
    }
    if (host.includes("wikipedia.org")) {
      return { slot: "wikipedia" };
    }
    return { slot: "other", label: host };
  } catch {
    return { slot: "other" };
  }
}

function addLinkTarget(
  links: EpisodeGuestLinks,
  urlValue: string | null,
  label?: string | null,
  allowOverwrite = false,
): void {
  const url = coerceString(urlValue);
  if (!url) return;
  const { slot, label: derivedLabel } = categorizeLinkTarget(url);
  if (slot === "other") {
    const normalizedLabel = coerceString(label) ?? derivedLabel ?? "link";
    const existing = new Set((links.other ?? []).map((entry) => entry.url));
    if (!existing.has(url)) {
      (links.other ??= []).push({
        label: normalizedLabel ?? "link",
        url,
      });
    }
    return;
  }
  if (!links[slot] || allowOverwrite) {
    links[slot] = url;
  }
}

function collectWebLinks(web: GuestWebInfoDocument | null): EpisodeGuestLinks {
  const links = createEmptyGuestLinks();
  if (!web) {
    return links;
  }
  const knowledgeGraphUrl = coerceString(
    (web as { knowledgeGraph?: { url?: string } }).knowledgeGraph?.url,
  );
  if (knowledgeGraphUrl) {
    addLinkTarget(links, knowledgeGraphUrl, "official");
  }
  const wikipediaUrl = coerceString(
    (web as { wikipedia?: { content_urls?: { desktop?: { page?: string } } } }).wikipedia?.content_urls?.desktop?.page,
  );
  if (wikipediaUrl) {
    links.wikipedia = wikipediaUrl;
  }
  const wikidataWebsites = Array.isArray((web as { wikidata?: { websites?: unknown[] } }).wikidata?.websites)
    ? ((web as { wikidata: { websites: unknown[] } }).wikidata.websites ?? []).map((entry) =>
        coerceString(entry),
      )
    : [];
  if (!links.official_website) {
    const official = wikidataWebsites.find(Boolean);
    if (official) {
      links.official_website = official;
    }
  }
  const twitterHandles = Array.isArray((web as { wikidata?: { twitterHandles?: unknown[] } }).wikidata?.twitterHandles)
    ? ((web as { wikidata: { twitterHandles: unknown[] } }).wikidata.twitterHandles ?? []).map((entry) =>
        coerceString(entry),
      )
    : [];
  for (const handle of twitterHandles) {
    if (!handle) continue;
    addLinkTarget(links, `https://twitter.com/${handle.replace(/^@/, "")}`);
  }
  const instagramHandles = Array.isArray(
    (web as { wikidata?: { instagramHandles?: unknown[] } }).wikidata?.instagramHandles,
  )
    ? ((web as { wikidata: { instagramHandles: unknown[] } }).wikidata.instagramHandles ?? []).map((entry) =>
        coerceString(entry),
      )
    : [];
  for (const handle of instagramHandles) {
    if (!handle) continue;
    addLinkTarget(links, `https://www.instagram.com/${handle.replace(/^@/, "")}`);
  }
  const youtubeChannels = Array.isArray(
    (web as { wikidata?: { youtubeChannels?: unknown[] } }).wikidata?.youtubeChannels,
  )
    ? ((web as { wikidata: { youtubeChannels: unknown[] } }).wikidata.youtubeChannels ?? []).map((entry) =>
        coerceString(entry),
      )
    : [];
  for (const channelId of youtubeChannels) {
    if (!channelId) continue;
    addLinkTarget(links, `https://www.youtube.com/channel/${channelId}`);
  }
  const sameAsEntries = Array.isArray(web.sameAsDetails) ? web.sameAsDetails : [];
  for (const entry of sameAsEntries) {
    const resolved = coerceString((entry as { resolvedUrl?: unknown }).resolvedUrl);
    const fallback = coerceString((entry as { url?: unknown }).url);
    const url = resolved ?? fallback;
    if (!url) continue;
    const title = coerceString((entry as { title?: unknown }).title);
    addLinkTarget(links, url, title ?? null);
  }
  return links;
}

type PrimaryGuestLinkKey = Exclude<keyof EpisodeGuestLinks, "other">;

function mergeGuestLinks(primary: EpisodeGuestLinks, fallback: EpisodeGuestLinks): EpisodeGuestLinks {
  const result = normalizeGuestLinks(primary);
  const fallbackNormalized = normalizeGuestLinks(fallback);
  const orderedKeys: PrimaryGuestLinkKey[] = [
    "official_website",
    "x",
    "instagram",
    "youtube",
    "facebook",
    "reddit",
    "telegram",
    "patreon",
    "tiktok",
    "podcast",
    "newsletter",
    "wikipedia",
  ];
  for (const key of orderedKeys) {
    if (!result[key] && fallbackNormalized[key]) {
      result[key] = fallbackNormalized[key];
    }
  }
  const existingOther = new Set((result.other ?? []).map((entry) => entry.url));
  for (const entry of fallbackNormalized.other ?? []) {
    if (!existingOther.has(entry.url)) {
      (result.other ??= []).push(entry);
      existingOther.add(entry.url);
    }
  }
  return result;
}

function resolveWikipediaUrl(links: EpisodeGuestLinks, web: GuestWebInfoDocument | null): string | null {
  return (
    coerceString(links.wikipedia) ??
    coerceString((web as { wikipedia?: { content_urls?: { desktop?: { page?: string } } } })?.wikipedia?.content_urls?.desktop?.page) ??
    null
  );
}

function stripHtml(value: string | null | undefined): string | null {
  const text = coerceString(value);
  if (!text) return null;
  const cleaned = text.replace(/<[^>]+>/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function dedupeStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = coerceString(value);
    if (!normalized || seen.has(normalized.toLowerCase())) continue;
    seen.add(normalized.toLowerCase());
    result.push(normalized);
  }
  return result;
}

function getSameAsList(web: GuestWebInfoDocument | null): string[] {
  if (!web || !Array.isArray(web.sameAsDetails)) {
    return [];
  }
  const urls = web.sameAsDetails
    .map(
      (entry) =>
        coerceString((entry as { resolvedUrl?: unknown }).resolvedUrl) ??
        coerceString((entry as { url?: unknown }).url),
    )
    .filter((url): url is string => Boolean(url));
  return dedupeStrings(urls);
}

function buildGuestReferences(
  links: EpisodeGuestLinks,
  web: GuestWebInfoDocument | null,
  insight: EpisodeGuestInsight,
): GuestPageReferences {
  const wikipediaUrl = resolveWikipediaUrl(links, web);
  const wikipediaTitle =
    stripHtml((web as { wikipedia?: { displaytitle?: string } }).wikipedia?.displaytitle) ??
    stripHtml((web as { wikipedia?: { title?: string } }).wikipedia?.title);
  const knowledgeGraph = (web as { knowledgeGraph?: { [key: string]: unknown } }).knowledgeGraph ?? null;
  const knowledgeGraphData =
    knowledgeGraph && typeof knowledgeGraph === "object"
      ? (knowledgeGraph as Record<string, unknown>)
      : null;
  const knowledgeGraphDetail =
    knowledgeGraphData?.detailedDescription && typeof knowledgeGraphData.detailedDescription === "object"
      ? (knowledgeGraphData.detailedDescription as { articleBody?: unknown })
      : null;
  return {
    wikipediaUrl,
    wikipediaTitle,
    wikipediaExtract: coerceString((web as { wikipedia?: { extract?: string } }).wikipedia?.extract) ?? null,
    wikidataId: coerceString(insight.wikidataId ?? web?.wikidataId) ?? null,
    knowledgeGraphId: coerceString((knowledgeGraphData?.["@id"] as string) ?? null) ?? null,
    knowledgeGraphTitle: coerceString((knowledgeGraphData?.name as string) ?? null) ?? null,
    knowledgeGraphDescription:
      coerceString((knowledgeGraphData?.description as string) ?? null) ??
      coerceString((knowledgeGraphDetail?.articleBody as string) ?? null) ??
      null,
    sameAs: getSameAsList(web),
  };
}

function resolveGuestSummary(insight: EpisodeGuestInsight, references: GuestPageReferences): string | null {
  return (
    coerceString(insight.bio) ??
    coerceString(insight.description) ??
    coerceString(insight.descriptionSnippet) ??
    references.wikipediaExtract ??
    references.knowledgeGraphDescription ??
    null
  );
}

function resolveGuestDisplayTitle(insight: EpisodeGuestInsight, references: GuestPageReferences): string | null {
  return (
    coerceString(insight.display_title) ??
    coerceString(insight.displayTitle) ??
    coerceString(insight.roleOrTitle) ??
    references.wikipediaTitle ??
    references.knowledgeGraphDescription ??
    null
  );
}

function resolveGuestName(insight: EpisodeGuestInsight, references: GuestPageReferences): string | null {
  return (
    coerceString(insight.name) ??
    references.knowledgeGraphTitle ??
    references.wikipediaTitle ??
    null
  );
}

function buildGuestIdentity(
  identity: EpisodeGuestIdentityProfile | null | undefined,
  web: GuestWebInfoDocument | null,
): EpisodeGuestIdentityProfile | null {
  const identityOccupations = Array.isArray(identity?.occupations) ? identity?.occupations ?? [] : [];
  const wikidataOccupations = Array.isArray((web as { wikidata?: { occupations?: unknown[] } }).wikidata?.occupations)
    ? ((web as { wikidata: { occupations: unknown[] } }).wikidata.occupations ?? []).map((entry) => coerceString(entry))
    : [];
  const occupations = dedupeStrings([...identityOccupations, ...wikidataOccupations]);
  const identityKnownForValues = [
    ...(Array.isArray(identity?.knownFor) ? identity?.knownFor ?? [] : []),
    ...(Array.isArray(identity?.known_for) ? identity?.known_for ?? [] : []),
  ];
  const knownFor = dedupeStrings(identityKnownForValues);
  const country = coerceString(identity?.country) ?? null;
  if (occupations.length === 0 && knownFor.length === 0 && !country) {
    return null;
  }
  return {
    occupations,
    knownFor,
    country,
  };
}

function buildGuestWebsites(
  websites: string[] | null | undefined,
  links: EpisodeGuestLinks,
  web: GuestWebInfoDocument | null,
): string[] {
  const candidates = [
    ...(Array.isArray(websites) ? websites : []).map((entry) => coerceString(entry)),
    coerceString(links.official_website),
    ...(links.other ?? []).map((entry) => entry.url),
    ...(
      Array.isArray((web as { wikidata?: { websites?: unknown[] } }).wikidata?.websites)
        ? ((web as { wikidata: { websites: unknown[] } }).wikidata.websites ?? []).map((entry) => coerceString(entry))
        : []
    ),
  ];
  return dedupeStrings(candidates);
}

function buildGuestSocials(
  socials: EpisodeGuestSocialHandle[] | null | undefined,
  links: EpisodeGuestLinks,
): Record<string, GuestPageSocialProfile> {
  const normalized: Record<string, GuestPageSocialProfile> = {};
  if (Array.isArray(socials) && socials.length > 0) {
    for (const entry of socials) {
      const platform = coerceString(entry.platform);
      if (!platform || normalized[platform]) {
        continue;
      }
      const url = coerceString(entry.url);
      const handle = coerceString(entry.handle);
      if (!url && !handle) {
        continue;
      }
      const profile: GuestPageSocialProfile = {
        url: url ?? null,
      };
      if (handle) {
        profile.handle = handle;
      }
      normalized[platform] = profile;
    }
  }
  const addSocial = (platform: string, url: string | null) => {
    if (!url || normalized[platform]) return;
    normalized[platform] = { url };
  };
  addSocial("x", links.x ?? null);
  addSocial("instagram", links.instagram ?? null);
  addSocial("youtube", links.youtube ?? null);
  addSocial("facebook", links.facebook ?? null);
  addSocial("reddit", links.reddit ?? null);
  addSocial("telegram", links.telegram ?? null);
  addSocial("patreon", links.patreon ?? null);
  addSocial("tiktok", links.tiktok ?? null);
  return normalized;
}

function findEpisodeSnapshot(
  tracker: WorkflowTracker,
  videoId: string,
): { episodeSlug: string | null; channelSlug: string | null; publishedAt: string | null } | null {
  for (const channel of Object.values(tracker.channels)) {
    const entry = channel.episodes?.[videoId];
    if (entry) {
      return {
        episodeSlug: entry.slug ?? null,
        channelSlug: channel.slug ?? null,
        publishedAt: entry.publishedAt ?? null,
      };
    }
  }
  return null;
}

function buildGuestAppearances(tracker: WorkflowTracker, episodeIds: string[]): GuestPageAppearance[] {
  const seen = new Set<string>();
  const appearances: GuestPageAppearance[] = [];
  for (const videoId of episodeIds) {
    const normalizedId = coerceString(videoId);
    if (!normalizedId || seen.has(normalizedId)) {
      continue;
    }
    seen.add(normalizedId);
    const snapshot = findEpisodeSnapshot(tracker, normalizedId);
    appearances.push({
      episodeId: normalizedId,
      episodeSlug: snapshot?.episodeSlug ?? null,
      channelSlug: snapshot?.channelSlug ?? null,
      publishedAt: snapshot?.publishedAt ?? null,
    });
  }
  return appearances;
}

export const runPresentationStage: StageRunner = async ({ tracker, options, logger }) => {
  const targets = getEpisodesForStage(tracker, "presentationPrep", {
    channelInputs: options.channels,
    videoIds: options.videos,
    limit: options.limit,
    force: options.force,
  });

  if (targets.length === 0) {
    logger.info("No episodes need presentation prep.");
    return { processed: 0, skipped: 0, pending: 0 };
  }

  let processed = 0;
  let skipped = 0;

  for (const { channel, episode } of targets) {
    const episodeLog = logger.child(`${channel.slug}/${episode.videoId}`);
    episodeLog.step("Starting presentation prep", {
      slug: episode.slug,
      channel: channel.slug,
      guests: episode.guestSlugs?.length ?? 0,
    });
    try {
      const episodeDir = getEpisodeDir(channel.slug, episode.slug);
      const basicInfoPath = path.join(episodeDir, EPISODE_STAGE_FILES.basicInfo);
      const llmInfoPath = path.join(episodeDir, EPISODE_STAGE_FILES.llmSummary);
      const validationIssues = await validateJsonFiles([basicInfoPath, llmInfoPath]);
      if (validationIssues.length > 0) {
        for (const issue of validationIssues) {
          episodeLog.warn("JSON validation failed", {
            file: relativePathFromCwd(issue.filePath),
            error: issue.reason,
          });
        }
        const issueSummary = validationIssues
          .map((issue) => `${relativePathFromCwd(issue.filePath)}: ${issue.reason}`)
          .join(" | ");
        const commandTargets = validationIssues.map((issue) => relativePathFromCwd(issue.filePath)).join(" ");
        updateStageStatus(episode, "presentationPrep", {
          state: "failed",
          note: `Invalid JSON detected · ${issueSummary}. Run pnpm workflow:validate-json ${commandTargets}`,
        });
        skipped += 1;
        continue;
      }
      const { basic, llm } = await loadEpisodeDocuments(channel.slug, episode.slug);
      const transcriptRef = await loadTranscriptRef(channel.slug, episode.slug);
      const videoMetadata = buildVideoMetadata(basic);
      const structured = buildStructuredDocument(llm, videoMetadata.description);
      const videoMetadataWithHooks = decorateVideoTitleWithHooks(videoMetadata, structured.title_hooks);
      const sections = normalizeSections(structured.sections);
      const quotes = collectQuotes(sections);
      const keywords = buildKeywordsFromSections(sections);
      const mentions = normalizeMentions(structured.mentions);
      const qas = normalizeQaItems(structured.qas);
      const insights = normalizeInsights(structured.insights);
      const summary: EpisodePageSummary = {
        tldr: structured.tldr ?? "",
        keywords,
      };

      const guestSummaries: EpisodePageGuestSummary[] = [];
      const guestPagePaths: string[] = [];

      for (const slug of episode.guestSlugs ?? []) {
        try {
          const { basic: guestBasic, web } = await loadGuestDocuments(slug);
          const insight = guestBasic.insight;
          const guestEntry = ensureGuestEntry(tracker, {
            slug,
            name: coerceString(insight.name),
            sourceEpisodeId: episode.videoId,
          });
          const llmLinks = normalizeGuestLinks((insight as { links?: EpisodeGuestLinks }).links ?? null);
          const webLinks = collectWebLinks(web);
          const mergedLinks = mergeGuestLinks(llmLinks, webLinks);
          const references = buildGuestReferences(mergedLinks, web, insight);
          const name = resolveGuestName(insight, references);
          const displayTitle = resolveGuestDisplayTitle(insight, references);
          const summary = resolveGuestSummary(insight, references);
          const identity = buildGuestIdentity(insight.identity, web);
          const socials = buildGuestSocials(insight.socials, mergedLinks);
          const websites = buildGuestWebsites(insight.websites, mergedLinks, web);
          const appearances = buildGuestAppearances(tracker, guestEntry.sourceEpisodeIds);
          const guestSummary: EpisodePageGuestSummary = {
            slug,
            name,
            displayTitle,
            summary,
            identity,
            links: mergedLinks,
            references: {
              wikipediaUrl: references.wikipediaUrl,
              wikidataId: references.wikidataId,
              knowledgeGraphId: references.knowledgeGraphId,
            },
            appearanceCount: appearances.length,
          };
          const guestPagePayload: GuestPageDocument = {
            slug,
            preparedAt: nowIso(),
            name,
            displayTitle,
            summary,
            identity,
            links: mergedLinks,
            socials,
            websites,
            references,
            appearances,
            appearanceCount: appearances.length,
            sources: {
              guestInfoFromLlm: relativePathFromCwd(path.join(getGuestDir(slug), GUEST_STAGE_FILES.llmInfo)),
              webInfo: web ? relativePathFromCwd(path.join(getGuestDir(slug), GUEST_STAGE_FILES.webInfo)) : null,
            },
          };
          const guestPagePath = await persistGuestPage(slug, guestPagePayload);
          guestPagePaths.push(relativePathFromCwd(guestPagePath));
          guestSummaries.push(guestSummary);
          updateStageStatus(guestEntry, "presentationPrep", {
            state: "completed",
            outputPath: [relativePathFromCwd(guestPagePath)],
          });
          await recordStageStatusSafe({
            entityType: "guest",
            entityId: slug,
            stageKey: "presentationPrep",
            state: "completed",
            outputPath: [relativePathFromCwd(guestPagePath)],
          });
          episodeLog.step("Guest page generated", {
            guest: slug,
            path: relativePathFromCwd(guestPagePath),
          });
        } catch (guestError) {
          episodeLog.warn("Guest page generation skipped", {
            guest: slug,
            error: guestError instanceof Error ? guestError.message : String(guestError),
          });
        }
      }
      const episodePage: EpisodePageDocument = {
        video: videoMetadataWithHooks,
        summary,
        sections,
        insights,
        qas,
        mentions,
        guests: guestSummaries,
        quotes,
        references: {
          transcript: transcriptRef,
          sourceFiles: {
            basicInfo: relativePathFromCwd(basicInfoPath),
            llmInfo: relativePathFromCwd(llmInfoPath),
            transcriptRaw: transcriptRef?.path ?? null,
            transcriptMerged: transcriptRef?.mergedPath ?? null,
            guestPages: guestPagePaths,
          },
        },
      };

      const episodePagePath = await persistEpisodePage(channel, episode, episodePage);
      // Upsert into database (segment-first)
      try {
        await upsertEpisodeToDb({
          channelSlug: channel.slug,
          channelTitle: basic.channel.title,
          episodeSlug: episode.slug,
          youtubeVideoId: episode.videoId,
          episodePage,
          preparedAt: nowIso(),
        });
        episodeLog.step("Database upsert completed", { episode: episode.slug });
      } catch (dbError) {
        episodeLog.warn("Database upsert failed", {
          error: dbError instanceof Error ? dbError.message : String(dbError),
        });
      }

      updateStageStatus(episode, "presentationPrep", {
        state: "completed",
        outputPath: [relativePathFromCwd(episodePagePath)],
        note: guestPagePaths.length > 0
          ? `Episode page ready · ${guestPagePaths.length} guest pages refreshed`
          : "Episode page ready",
      });
      await recordStageStatusSafe({
        entityType: "episode",
        entityId: episode.videoId,
        stageKey: "presentationPrep",
        state: "completed",
        note: guestPagePaths.length > 0
          ? `Episode page ready · ${guestPagePaths.length} guest pages refreshed`
          : "Episode page ready",
        outputPath: [relativePathFromCwd(episodePagePath)],
      });
      recomputeChannelStats(channel);
      await refreshEpisodeListStatuses(channel);
      processed += 1;
      episodeLog.step("Presentation prep completed", {
        episodePage: relativePathFromCwd(episodePagePath),
        guestPages: guestPagePaths.length,
      });
    } catch (error) {
      skipped += 1;
      episodeLog.error("Presentation prep failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pending = Object.values(tracker.channels).reduce((acc, channelEntry) => {
    const outstanding = Object.values(channelEntry.episodes).filter(
      (candidate) => !stageIsCleared(candidate.stages.presentationPrep),
    ).length;
    return acc + outstanding;
  }, 0);

  return { processed, skipped, pending };
};
