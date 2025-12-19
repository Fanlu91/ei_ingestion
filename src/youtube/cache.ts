import fs from "node:fs/promises";
import path from "node:path";

import { fetchYouTubeVideo, normalizeVideo } from "./episode";
import type { NormalizedYouTubeVideo } from "./types";

export interface FetchVideoWithCacheResult {
  cachePath: string;
  data: NormalizedYouTubeVideo;
  fromCache: boolean;
}

async function ensureDirectory(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function loadFromCache(cachePath: string): Promise<NormalizedYouTubeVideo | null> {
  try {
    const data = await fs.readFile(cachePath, "utf8");
    return JSON.parse(data) as NormalizedYouTubeVideo;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function saveToCache(cachePath: string, payload: NormalizedYouTubeVideo): Promise<void> {
  await ensureDirectory(path.dirname(cachePath));
  await fs.writeFile(cachePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export interface FetchVideoWithCacheOptions {
  cwd?: string;
  force?: boolean;
  cacheDir?: string;
  fileName?: string;
}

export async function fetchVideoWithCache(
  videoId: string,
  apiKey: string,
  options: FetchVideoWithCacheOptions = {},
): Promise<FetchVideoWithCacheResult> {
  const cwd = options.cwd ?? process.cwd();
  const baseDir = options.cacheDir ?? path.resolve(cwd, "processing", "cache", "youtube");
  const rawFileName = options.fileName ?? `${videoId}.json`;
  const fileName = rawFileName.endsWith(".json") ? rawFileName : `${rawFileName}.json`;
  const cachePath = path.resolve(baseDir, fileName);

  if (!options.force) {
    const cached = await loadFromCache(cachePath);
    if (cached) {
      return { cachePath, data: cached, fromCache: true };
    }
  }

  const item = await fetchYouTubeVideo(videoId, apiKey);
  const normalizedVideo = normalizeVideo(item);
  await saveToCache(cachePath, normalizedVideo);

  return { cachePath, data: normalizedVideo, fromCache: false };
}
