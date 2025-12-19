import fs from "node:fs/promises";
import path from "node:path";

import { configureGlobalProxy } from "../utils/proxy";
import { buildGuestDebugPath } from "../utils/debug-paths";
import { fetchWikidataEntity } from "./wikidata";
import type { WikidataEntity } from "./types";
import { fetchWithTimeout } from "../utils/fetch-with-timeout";

const shouldLogHttpDetails = process.env.DEBUG_HTTP === "1";
const MAX_SAME_AS_FETCH = 10;
const GUEST_FETCH_TIMEOUT_MS = (() => {
  const raw = process.env.GUEST_FETCH_TIMEOUT_MS ?? process.env.FETCH_TIMEOUT_MS;
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 10_000;
})();
const SAME_AS_FETCH_TIMEOUT_MS = GUEST_FETCH_TIMEOUT_MS;

const GUEST_FILE_SEQUENCE = {
  profile: "01-profile.json",
  knowledgeGraph: "02-knowledge-graph.json",
  wikipedia: "03-wikipedia.json",
  sameAs: "04-same-as-details.json",
  wikidata: "05-wikidata.json",
} as const;

type KnowledgeGraphEntity = {
  name?: string;
  description?: string;
  detailedDescription?: {
    articleBody?: string;
    url?: string;
  };
  image?: { contentUrl?: string };
  url?: string;
  sameAs?: string[];
};

type KnowledgeGraphItem = {
  result?: KnowledgeGraphEntity;
};

type KnowledgeGraphResponse = {
  itemListElement?: KnowledgeGraphItem[];
};

type WikipediaSummary = {
  title?: string;
  extract?: string;
  description?: string;
  wikibase_item?: string;
  content_urls?: {
    desktop?: { page?: string };
    mobile?: { page?: string };
  };
  thumbnail?: { source?: string };
};

export interface GuestProfile {
  slug: string;
  query: string;
  fetchedAt: string;
  canonicalName: string | null;
  description: string | null;
  image: string | null;
  sameAs: string[];
  knowledgeGraph: KnowledgeGraphEntity | null;
  wikipedia: WikipediaSummary | null;
  sameAsDetails: GuestSameAsDetail[];
  wikidataId: string | null;
  wikidata: WikidataEntity | null;
}

export interface GuestProfileOptions {
  slug: string;
  query: string;
  googleApiKey: string;
  wikipediaUserAgent?: string;
}

export interface GuestProfileWithCacheOptions extends GuestProfileOptions {
  cacheDir?: string;
  force?: boolean;
}

export interface GuestSameAsDetail {
  url: string;
  resolvedUrl: string | null;
  status: number | null;
  title: string | null;
  description: string | null;
  siteName: string | null;
  fetchedAt: string | null;
  error?: string;
}

interface GuestProfileCacheResult {
  cachePath: string;
  data: GuestProfile;
  fromCache: boolean;
}

function normalizeGuestCacheDir(baseDir: string | undefined, slug: string): string {
  if (baseDir) {
    return path.resolve(baseDir);
  }
  return buildGuestDebugPath(slug).guestDir;
}

async function ensureDirectory(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function loadFromCache(cachePath: string): Promise<GuestProfile | null> {
  try {
    const contents = await fs.readFile(cachePath, "utf8");
    return JSON.parse(contents) as GuestProfile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function saveToCache(cachePath: string, profile: GuestProfile): Promise<void> {
  const dir = path.dirname(cachePath);
  await ensureDirectory(dir);
  const writes: Array<Promise<void>> = [
    fs.writeFile(cachePath, `${JSON.stringify(profile, null, 2)}\n`, "utf8"),
  ];
  if (profile.knowledgeGraph) {
    writes.push(
      fs.writeFile(
        path.join(dir, GUEST_FILE_SEQUENCE.knowledgeGraph),
        `${JSON.stringify(profile.knowledgeGraph, null, 2)}\n`,
        "utf8",
      ),
    );
  }
  if (profile.wikipedia) {
    writes.push(
      fs.writeFile(
        path.join(dir, GUEST_FILE_SEQUENCE.wikipedia),
        `${JSON.stringify(profile.wikipedia, null, 2)}\n`,
        "utf8",
      ),
    );
  }
  if (profile.sameAsDetails.length > 0) {
    writes.push(
      fs.writeFile(
        path.join(dir, GUEST_FILE_SEQUENCE.sameAs),
        `${JSON.stringify(profile.sameAsDetails, null, 2)}\n`,
        "utf8",
      ),
    );
  }
  if (profile.wikidata || profile.wikidataId) {
    writes.push(
      fs.writeFile(
        path.join(dir, GUEST_FILE_SEQUENCE.wikidata),
        `${JSON.stringify(
          {
            id: profile.wikidataId,
            data: profile.wikidata,
          },
          null,
          2,
        )}\n`,
        "utf8",
      ),
    );
  }
  await Promise.all(writes);
}

async function fetchKnowledgeGraph(
  query: string,
  apiKey: string,
): Promise<KnowledgeGraphEntity | null> {
  configureGlobalProxy("guest-profile");

  const params = new URLSearchParams({
    query,
    key: apiKey,
    limit: "1",
    indent: "True",
  });

  const requestUrl = `https://kgsearch.googleapis.com/v1/entities:search?${params.toString()}`;
  if (shouldLogHttpDetails) {
    console.debug(`[guest-profile] KG request: ${requestUrl}`);
  }

  const start = Date.now();
  const response = await fetchWithTimeout(requestUrl, { timeoutMs: GUEST_FETCH_TIMEOUT_MS });
  const elapsed = Date.now() - start;
  if (shouldLogHttpDetails) {
    console.debug(
      `[guest-profile] KG response ${response.status} ${response.statusText}; duration=${elapsed}ms`,
    );
    for (const [key, value] of response.headers.entries()) {
      console.debug(`  ${key}: ${value}`);
    }
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<failed to read body>");
    console.error(`[guest-profile] KG error body: ${bodyText}`);
    throw new Error(`Knowledge Graph request failed with status ${response.status}`);
  }

  const data = (await response.json()) as KnowledgeGraphResponse;
  const entity = data.itemListElement?.[0]?.result ?? null;
  return entity ?? null;
}

function extractWikipediaTitle(entity: KnowledgeGraphEntity | null): string | null {
  const url = entity?.detailedDescription?.url ?? entity?.url ?? null;
  if (!url) return null;

  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith("wikipedia.org")) {
      const parts = parsed.pathname.split("/").filter(Boolean);
      return parts.length ? decodeURIComponent(parts[parts.length - 1]) : null;
    }
  } catch {
    return null;
  }

  return null;
}

async function fetchWikipediaSummary(
  title: string | null,
  fallbackQuery: string,
  userAgent?: string,
): Promise<WikipediaSummary | null> {
  configureGlobalProxy("guest-profile");

  const target = title ?? fallbackQuery;
  if (!target) return null;

  const encoded = encodeURIComponent(target.replace(/\s+/g, " "));
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`;
  if (shouldLogHttpDetails) {
    console.debug(`[guest-profile] Wikipedia summary request: ${url}`);
  }
  const start = Date.now();
  const response = await fetchWithTimeout(url, {
    headers: {
      "User-Agent": userAgent ?? "content-ingestion-script/1.0",
    },
    timeoutMs: GUEST_FETCH_TIMEOUT_MS,
  });
  const elapsed = Date.now() - start;
  if (shouldLogHttpDetails) {
    console.debug(
      `[guest-profile] Wikipedia response ${response.status} ${response.statusText}; duration=${elapsed}ms`,
    );
  }

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<failed to read body>");
    console.error(`[guest-profile] Wikipedia error body: ${bodyText}`);
    throw new Error(`Wikipedia request failed with status ${response.status}`);
  }

  const summary = (await response.json()) as WikipediaSummary;
  return summary;
}

function normalizeSameAs(
  entity: KnowledgeGraphEntity | null,
  wikipedia: WikipediaSummary | null,
): string[] {
  const sameAsSet = new Set<string>();
  if (entity?.url) {
    sameAsSet.add(entity.url);
  }
  entity?.sameAs?.forEach((value) => {
    if (value) sameAsSet.add(value);
  });
  const wikipediaPage =
    wikipedia?.content_urls?.desktop?.page ?? wikipedia?.content_urls?.mobile?.page;
  if (wikipediaPage) {
    sameAsSet.add(wikipediaPage);
  }
  return Array.from(sameAsSet);
}

function deriveDescription(
  entity: KnowledgeGraphEntity | null,
  wikipedia: WikipediaSummary | null,
): string | null {
  if (wikipedia?.extract) {
    return wikipedia.extract;
  }
  if (entity?.detailedDescription?.articleBody) {
    return entity.detailedDescription.articleBody;
  }
  return entity?.description ?? null;
}

function deriveImage(
  entity: KnowledgeGraphEntity | null,
  wikipedia: WikipediaSummary | null,
): string | null {
  if (entity?.image?.contentUrl) {
    return entity.image.contentUrl;
  }
  if (wikipedia?.thumbnail?.source) {
    return wikipedia.thumbnail.source;
  }
  return null;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function extractMetaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const pattern = new RegExp(
      `<meta[^>]+(?:name|property)=["']${escapeRegex(key)}["'][^>]*content=["']([^"'>]+)["'][^>]*>`,
      "i",
    );
    const match = pattern.exec(html);
    if (match?.[1]) {
      const value = decodeHtmlEntities(match[1].trim());
      if (value.length > 0) return value;
    }
  }
  return null;
}

function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (!match?.[1]) return null;
  const title = decodeHtmlEntities(match[1].trim());
  return title.length > 0 ? title : null;
}

function parseHtmlMetadata(html: string): {
  title: string | null;
  description: string | null;
  siteName: string | null;
} {
  const title =
    extractMetaContent(html, ["og:title", "twitter:title"]) ?? extractTitle(html);
  const description = extractMetaContent(html, [
    "og:description",
    "twitter:description",
    "description",
  ]);
  const siteName = extractMetaContent(html, ["og:site_name"]);
  return {
    title: title ?? null,
    description: description ?? null,
    siteName: siteName ?? null,
  };
}

async function fetchSameAsDetails(
  urls: string[],
  userAgent?: string,
): Promise<GuestSameAsDetail[]> {
  if (urls.length === 0) {
    return [];
  }

  const results: GuestSameAsDetail[] = [];
  const allowed = urls.slice(0, MAX_SAME_AS_FETCH);
  const skipped = urls.slice(MAX_SAME_AS_FETCH);

  for (const url of allowed) {
    const detail: GuestSameAsDetail = {
      url,
      resolvedUrl: null,
      status: null,
      title: null,
      description: null,
      siteName: null,
      fetchedAt: null,
    };

    results.push(detail);

    if (!/^https?:\/\//i.test(url)) {
      detail.error = "unsupported url scheme";
      continue;
    }

    configureGlobalProxy("guest-profile");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SAME_AS_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": userAgent ?? "content-ingestion-script/1.0",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      detail.status = response.status;
      detail.resolvedUrl = response.url;
      detail.fetchedAt = new Date().toISOString();

      const contentType = response.headers.get("content-type") ?? "";
      if (response.ok && /text\/html|application\/xhtml\+xml/i.test(contentType)) {
        const html = await response.text();
        const metadata = parseHtmlMetadata(html);
        detail.title = metadata.title;
        detail.description = metadata.description;
        detail.siteName = metadata.siteName;
      }
    } catch (error) {
      detail.error = error instanceof Error ? error.message : String(error);
      detail.fetchedAt = new Date().toISOString();
    } finally {
      clearTimeout(timer);
    }
  }

  for (const url of skipped) {
    results.push({
      url,
      resolvedUrl: null,
      status: null,
      title: null,
      description: null,
      siteName: null,
      fetchedAt: null,
      error: "skipped: max sameAs fetch limit reached",
    });
  }

  return results;
}

function buildGuestProfile(
  slug: string,
  query: string,
  entity: KnowledgeGraphEntity | null,
  wikipedia: WikipediaSummary | null,
  sameAs: string[],
  sameAsDetails: GuestSameAsDetail[],
  wikidataId: string | null,
  wikidata: WikidataEntity | null,
): GuestProfile {
  const canonicalName =
    entity?.name ??
    wikipedia?.title ??
    sameAsDetails.find((detail) => typeof detail.title === "string")?.title ??
    null;
  const description = deriveDescription(entity, wikipedia);
  const image = deriveImage(entity, wikipedia);

  return {
    slug,
    query,
    fetchedAt: new Date().toISOString(),
    canonicalName,
    description,
    image,
    sameAs,
    knowledgeGraph: entity,
    wikipedia,
    sameAsDetails,
    wikidataId,
    wikidata,
  };
}

export async function fetchGuestProfile(
  options: GuestProfileOptions,
): Promise<GuestProfile> {
  const { slug, query, googleApiKey, wikipediaUserAgent } = options;
  const entity = await fetchKnowledgeGraph(query, googleApiKey);
  const wikipediaTitle = extractWikipediaTitle(entity);
  const wikipediaSummary = await fetchWikipediaSummary(
    wikipediaTitle,
    query,
    wikipediaUserAgent,
  );
  const sameAs = normalizeSameAs(entity, wikipediaSummary);
  const sameAsDetails = await fetchSameAsDetails(sameAs, wikipediaUserAgent);
  const wikidataId = wikipediaSummary?.wikibase_item ?? null;
  let wikidata: WikidataEntity | null = null;
  if (wikidataId) {
    try {
      wikidata = await fetchWikidataEntity(wikidataId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[guest-profile] Failed to fetch Wikidata entity ${wikidataId}: ${message}`);
    }
  }
  return buildGuestProfile(
    slug,
    query,
    entity,
    wikipediaSummary,
    sameAs,
    sameAsDetails,
    wikidataId,
    wikidata,
  );
}

export async function fetchGuestProfileWithCache(
  options: GuestProfileWithCacheOptions,
): Promise<GuestProfileCacheResult> {
  const { slug, query, googleApiKey, wikipediaUserAgent, cacheDir, force } = options;
  const resolvedCacheDir = normalizeGuestCacheDir(cacheDir, slug);
  const cachePath = path.join(resolvedCacheDir, GUEST_FILE_SEQUENCE.profile);

  if (!force) {
    const cached = await loadFromCache(cachePath);
    if (cached && Array.isArray(cached.sameAsDetails)) {
      return { cachePath, data: cached, fromCache: true };
    }
  }

  const profile = await fetchGuestProfile({
    slug,
    query,
    googleApiKey,
    wikipediaUserAgent,
  });

  await saveToCache(cachePath, profile);
  return { cachePath, data: profile, fromCache: false };
}
