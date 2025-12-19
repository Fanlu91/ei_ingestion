import { setTimeout as delay } from "node:timers/promises";

import { jaroWinkler } from "./similarity";
import type { WikidataEntity, WikidataSearchResult } from "./types";

const USER_AGENT = process.env.WIKIDATA_USER_AGENT ?? "episode-index-guest-profile/0.1";
const API_BASE = "https://www.wikidata.org/w/api.php";
const ENTITY_BASE = "https://www.wikidata.org/wiki/Special:EntityData";

interface WikidataSearchResponse {
  search?: {
    id: string;
    label?: string;
    description?: string;
    aliases?: string[];
  }[];
}

interface WikidataEntityResponse {
  entities?: Record<string, RawEntity>;
}

type RawEntity = {
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
};

interface WikidataGetEntitiesResponse {
  entities?: Record<string, { labels?: Record<string, { value: string }> }>;
}

const labelCache = new Map<string, string | null>();

function getLabelValue(
  collection: Record<string, { value: string }> | undefined,
  language = "en",
): string | null {
  if (!collection) return null;
  const preferred = collection[language]?.value ?? null;
  if (preferred) return preferred;
  const firstKey = Object.keys(collection)[0];
  return firstKey ? collection[firstKey].value : null;
}

function normalizeUrl(value: string): string {
  if (!value) return value;
  if (value.startsWith("http://") || value.startsWith("https://")) {
    return value;
  }
  return `https://${value.replace(/^\/+/, "")}`;
}

function extractStringClaims(entity: RawEntity, property: string): string[] {
  const claims = entity.claims?.[property] ?? [];
  const values: string[] = [];
  for (const claim of claims) {
    const value = claim.mainsnak?.datavalue?.value;
    if (typeof value === "string" && value.trim().length > 0) {
      values.push(value.trim());
    }
  }
  return values;
}

function extractItemClaims(entity: RawEntity, property: string): string[] {
  const claims = entity.claims?.[property] ?? [];
  const values: string[] = [];
  for (const claim of claims) {
    const value = claim.mainsnak?.datavalue?.value as { id?: string } | undefined;
    if (value?.id) {
      values.push(value.id);
    }
  }
  return values;
}

function extractTimeClaim(entity: RawEntity, property: string): string | null {
  const claim = entity.claims?.[property]?.[0];
  const value = claim?.mainsnak?.datavalue?.value as { time?: string } | undefined;
  const raw = value?.time;
  if (!raw) return null;
  const match = raw.match(/^[+|-](\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [_, year, month, day] = match;
  return `${year}-${month}-${day}`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "<unavailable>");
    throw new Error(`Request failed ${response.status}: ${body}`);
  }
  return (await response.json()) as T;
}

export async function searchWikidataPersons(query: string): Promise<WikidataSearchResult[]> {
  if (!query.trim()) return [];
  const params = new URLSearchParams({
    action: "wbsearchentities",
    search: query,
    language: "en",
    type: "item",
    limit: "5",
    format: "json",
  });
  const url = `${API_BASE}?${params.toString()}`;
  const data = await fetchJson<WikidataSearchResponse>(url);
  const results = data.search ?? [];
  return results.map((result) => ({
    id: result.id,
    label: result.label ?? null,
    description: result.description ?? null,
    aliases: result.aliases ?? [],
  }));
}

async function hydrateLabels(ids: string[]): Promise<Map<string, string | null>> {
  const unique = ids.filter((id) => id && !labelCache.has(id));
  if (unique.length > 0) {
    const chunkSize = 40;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const params = new URLSearchParams({
        action: "wbgetentities",
        ids: chunk.join("|"),
        props: "labels",
        languages: "en",
        format: "json",
      });
      const url = `${API_BASE}?${params.toString()}`;
      const data = await fetchJson<WikidataGetEntitiesResponse>(url);
      const entities = data.entities ?? {};
      for (const id of chunk) {
        const label = getLabelValue(entities[id]?.labels);
        labelCache.set(id, label ?? null);
      }
      if (unique.length > chunkSize) {
        await delay(100);
      }
    }
  }
  const map = new Map<string, string | null>();
  ids.forEach((id) => {
    const label = labelCache.get(id) ?? null;
    map.set(id, label);
  });
  return map;
}

export async function fetchWikidataEntity(qid: string): Promise<WikidataEntity | null> {
  if (!qid) return null;
  const url = `${ENTITY_BASE}/${encodeURIComponent(qid)}.json`;
  const data = await fetchJson<WikidataEntityResponse>(url);
  const entity = data.entities?.[qid];
  if (!entity) {
    return null;
  }

  const label = getLabelValue(entity.labels) ?? null;
  const description = getLabelValue(entity.descriptions) ?? null;
  const aliases = (entity.aliases?.en ?? []).map((entry) => entry.value);
  const youtubeChannels = extractStringClaims(entity, "P2397");
  const twitterHandles = extractStringClaims(entity, "P2002");
  const instagramHandles = extractStringClaims(entity, "P2003");
  const websites = extractStringClaims(entity, "P856").map(normalizeUrl);
  const imageFileName = extractStringClaims(entity, "P18")[0] ?? null;
  const birthDate = extractTimeClaim(entity, "P569");
  const deathDate = extractTimeClaim(entity, "P570");
  const occupationIds = extractItemClaims(entity, "P106");
  const occupationLabels = await hydrateLabels(occupationIds);
  const occupations = occupationIds
    .map((id) => occupationLabels.get(id) ?? null)
    .filter((value): value is string => Boolean(value));

  return {
    id: qid,
    label,
    description,
    aliases,
    occupations,
    youtubeChannels,
    twitterHandles,
    instagramHandles,
    websites,
    imageFileName,
    birthDate,
    deathDate,
  };
}

export function compareAliasMatch(name: string, entity: WikidataEntity): number {
  const normalized = name.toLowerCase();
  const candidates = [entity.label, ...(entity.aliases ?? [])]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase());
  let best = 0;
  for (const candidate of candidates) {
    best = Math.max(best, jaroWinkler(normalized, candidate));
  }
  return best;
}
