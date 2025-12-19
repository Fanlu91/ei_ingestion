import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";

import type { Logger } from "../logger";
import type { PromptMessages } from "./prompts";

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);

export const LLM_MANUAL_MODE_ENV = "LLM_MANUAL_MODE";

function parseBooleanFlag(raw: string | undefined): boolean {
  if (!raw) {
    return false;
  }
  return TRUE_VALUES.has(raw.trim().toLowerCase());
}

export function resolveManualLlmMode(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") {
    return explicit;
  }
  return parseBooleanFlag(process.env[LLM_MANUAL_MODE_ENV]);
}

export interface ManualLlmRequestConfig {
  enabled?: boolean;
  promptPath?: string | null;
  outputPath?: string | null;
}

export interface ManualLlmInstructionOptions {
  operation: string;
  model: string;
  prompt: PromptMessages;
  promptPath?: string | null;
  outputPath?: string | null;
  logger?: Logger;
}

export class ManualLlmModeError extends Error {
  constructor(operation: string) {
    super(`Manual LLM mode active for ${operation}; request skipped.`);
    this.name = "ManualLlmModeError";
  }
}

export async function loadManualLlmOutput(outputPath: string): Promise<string | null> {
  try {
    const raw = await fsPromises.readFile(outputPath, "utf8");
    if (raw.trim().length === 0) {
      return null;
    }
    return raw;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function relativePath(target: string): string {
  return path.isAbsolute(target) ? path.relative(process.cwd(), target) : target;
}

function buildPromptMarkdown(options: {
  prompt: PromptMessages;
  outputPath?: string | null;
}): string {
  const { prompt, outputPath } = options;
  const lines = [
    "System Prompt:",
    prompt.system.trim(),
    "",
    "User Prompt:",
    prompt.user.trim(),
  ];
  if (outputPath) {
    lines.push("", `Save model output to: ${relativePath(outputPath)}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function emitManualLlmInstructions(options: ManualLlmInstructionOptions): void {
  const { operation, model, prompt, promptPath, outputPath, logger } = options;
  const outputDisplay = outputPath ? relativePath(outputPath) : null;
  const headline = outputDisplay
    ? `Manual LLM mode active for ${operation}. Run the prompts manually with model "${model}" and save the JSON response to ${outputDisplay}.`
    : `Manual LLM mode active for ${operation}. Run the prompts manually with model "${model}".`;

  if (logger) {
    logger.warn(headline, { operation, model, outputPath: outputPath ?? undefined });
  } else {
    console.warn(`[manual-llm] ${headline}`);
  }

  let promptFileWritten: string | null = null;
  let outputFilePrepared: string | null = null;
  if (promptPath) {
    try {
      fs.mkdirSync(path.dirname(promptPath), { recursive: true });
      fs.writeFileSync(promptPath, buildPromptMarkdown({ prompt, outputPath }), "utf8");
      promptFileWritten = promptPath;
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      if (logger) {
        logger.error("Failed to write manual LLM prompt file", {
          operation,
          promptPath,
          error: details,
        });
      } else {
        console.error(`[manual-llm] Failed to write manual prompt file at ${promptPath}: ${details}`);
      }
    }
  }

  if (outputPath) {
    try {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      const alreadyExists = fs.existsSync(outputPath);
      if (!alreadyExists) {
        fs.writeFileSync(outputPath, "", "utf8");
      } else {
        const stats = fs.statSync(outputPath);
        if (!stats.isFile()) {
          throw new Error("Output path exists but is not a file");
        }
      }
      if (!alreadyExists) {
        outputFilePrepared = outputPath;
      }
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      if (logger) {
        logger.error("Failed to prepare manual LLM output placeholder", {
          operation,
          outputPath,
          error: details,
        });
      } else {
        console.error(
          `[manual-llm] Failed to initialize output placeholder at ${outputPath}: ${details}`,
        );
      }
    }
  }

  const divider = "-".repeat(60);
  const disableHint = `Disable manual mode by removing --manual-llm or clearing ${LLM_MANUAL_MODE_ENV}.`;
  const saveHint = outputDisplay
    ? `Save the model response to: ${outputDisplay}`
    : "Capture the model response and store it alongside your episode artifacts.";
  const promptTarget = promptPath ? relativePath(promptPath) : null;
  const promptHint = promptFileWritten
    ? `Prompt saved to: ${relativePath(promptFileWritten)}`
    : promptTarget
      ? `Prompt file could not be written to ${promptTarget}.`
      : "No prompt file path was provided.";
  const outputHint =
    outputDisplay && outputFilePrepared
      ? `[Manual LLM] Placeholder ready at: ${relativePath(outputFilePrepared)}`
      : outputDisplay
        ? `[Manual LLM] Expected output: ${outputDisplay}`
        : null;

  const sections = [
    divider,
    `[Manual LLM] Operation: ${operation}`,
    `[Manual LLM] Model: ${model}`,
    promptHint,
    outputHint,
    "",
    saveHint,
    disableHint,
    divider,
  ].filter((entry): entry is string => entry !== null);

  console.log(sections.join("\n"));
}
