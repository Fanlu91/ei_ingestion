import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import type { Logger } from "../logger";
import { resolveProxyUrl } from "../utils/proxy";
import type { TranscriptDocument } from "./types";

export interface FetchTranscriptOptions {
  cacheDir?: string;
  fileName?: string;
  force?: boolean;
  languages?: string[];
  transcriptType?: "any" | "manual" | "generated";
  translateTo?: string;
  logger?: Logger;
  timeoutMs?: number;
}

export interface TranscriptFetchResult {
  cachePath: string;
  data: TranscriptDocument;
  fromCache: boolean;
}

const DEFAULT_TRANSCRIPT_TIMEOUT_MS = (() => {
  const raw = process.env.TRANSCRIPT_FETCH_TIMEOUT_MS;
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 60_000;
})();

function buildChildEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const proxy = resolveProxyUrl();
  if (proxy) {
    if (!env.HTTPS_PROXY) env.HTTPS_PROXY = proxy;
    if (!env.HTTP_PROXY) env.HTTP_PROXY = proxy;
    if (!env.https_proxy) env.https_proxy = proxy;
    if (!env.http_proxy) env.http_proxy = proxy;
  }
  return env;
}

async function ensureDirectory(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function loadFromCache(cachePath: string): Promise<TranscriptDocument | null> {
  try {
    const contents = await fs.readFile(cachePath, "utf8");
    return JSON.parse(contents) as TranscriptDocument;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function readTranscript(cachePath: string): Promise<TranscriptDocument> {
  const contents = await fs.readFile(cachePath, "utf8");
  return JSON.parse(contents) as TranscriptDocument;
}

async function runPythonFetcher(
  videoId: string,
  outputPath: string,
  options: FetchTranscriptOptions,
): Promise<void> {
  const scriptPath = path.resolve(process.cwd(), "scripts", "transcript", "fetch_yt_transcript.py");
  const languages = options.languages && options.languages.length > 0 ? options.languages : ["en"];
  const args = [scriptPath, "--output", outputPath];
  for (const lang of languages) {
    args.push("--lang", lang);
  }
  if (options.transcriptType) {
    args.push("--transcript-type", options.transcriptType);
  }
  if (options.translateTo) {
    args.push("--translate", options.translateTo);
  }
  args.push("--", videoId);

  await new Promise<void>((resolve, reject) => {
    const child = spawn("python3", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: buildChildEnv(),
    });
    let stdout = "";
    let stderr = "";
    const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSCRIPT_TIMEOUT_MS;
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            options.logger?.warn("Transcript fetch timed out; terminating python process", {
              timeoutMs,
              videoId,
            });
            child.kill("SIGTERM");
            setTimeout(() => child.kill("SIGKILL"), 5_000);
          }, timeoutMs)
        : null;
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) {
        clearTimeout(timer);
      }
      if (stdout.trim().length > 0) {
        options.logger?.info("Transcript fetcher output", { stdout: stdout.trim() });
      }
      if (timedOut) {
        reject(new Error(`Transcript fetcher timed out after ${timeoutMs}ms`));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      const error = new Error(
        `Transcript fetcher exited with code ${code}. ${stderr.trim().length > 0 ? stderr.trim() : ""}`,
      );
      reject(error);
    });
  });
}

export async function fetchTranscriptWithCache(
  videoId: string,
  options: FetchTranscriptOptions = {},
): Promise<TranscriptFetchResult> {
  const cacheDir = options.cacheDir
    ? path.resolve(options.cacheDir)
    : path.resolve(process.cwd(), "processing", "cache", "transcripts");
  const targetFile =
    options.fileName && options.fileName.length > 0 ? options.fileName : `${videoId}.json`;
  const cachePath = path.join(cacheDir, targetFile);

  if (!options.force) {
    const cached = await loadFromCache(cachePath);
    if (cached) {
      return { cachePath, data: cached, fromCache: true };
    }
  }

  await ensureDirectory(cacheDir);
  try {
    await runPythonFetcher(videoId, cachePath, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to fetch transcript via python script: ${message}`);
  }

  try {
    const document = await readTranscript(cachePath);
    return { cachePath, data: document, fromCache: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Transcript file missing or unreadable after fetch: ${message}`);
  }
}
