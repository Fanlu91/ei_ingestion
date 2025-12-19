import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import type { Logger } from "../logger";

export interface MergeTranscriptOptions {
  gapThreshold?: number;
  splitOnPunctuation?: boolean;
  keepSpeakerMarkers?: boolean;
  ignoreSpeakerMarkers?: boolean;
  timePrecision?: number;
  timeAsInt?: boolean;
  logger?: Logger;
}

async function ensureOutputDir(targetPath: string): Promise<void> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
}

export async function mergeTranscriptFile(
  inputPath: string,
  outputPath: string,
  options: MergeTranscriptOptions = {},
): Promise<void> {
  await ensureOutputDir(outputPath);

  const scriptPath = path.resolve(
    process.cwd(),
    "scripts",
    "transcript",
    "merge_transcript_lines.py",
  );
  const args = [scriptPath, inputPath, "--output", outputPath];

  if (typeof options.gapThreshold === "number") {
    args.push("--gap-threshold", String(options.gapThreshold));
  }

  if (options.splitOnPunctuation ?? true) {
    args.push("--split-on-punctuation");
  }

  if (options.keepSpeakerMarkers) {
    args.push("--keep-speaker-markers");
  }

  if (options.ignoreSpeakerMarkers) {
    args.push("--ignore-speaker-markers");
  }

  if (typeof options.timePrecision === "number") {
    args.push("--time-precision", String(options.timePrecision));
  }

  if (options.timeAsInt) {
    args.push("--time-as-int");
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn("python3", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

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
      if (stdout.trim().length > 0) {
        options.logger?.info("Transcript merge output", { stdout: stdout.trim() });
      }
      if (code === 0) {
        resolve();
        return;
      }
      const message = stderr.trim().length > 0 ? stderr.trim() : stdout.trim();
      reject(new Error(message || `Transcript merge exited with code ${code}`));
    });
  });
}
