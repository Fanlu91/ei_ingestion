import fs from "node:fs";
import path from "node:path";

export type LlmVendor = "openai" | "google-genai";

export interface LlmModelMap {
  guestExtraction: string;
  transcriptAnalysis: string;
}

export interface LlmConfig {
  vendor: LlmVendor;
  models: LlmModelMap;
}

interface RawLlmConfig {
  vendor?: unknown;
  models?: {
    guestExtraction?: unknown;
    transcriptAnalysis?: unknown;
  };
}

const DEFAULT_CONFIG: LlmConfig = {
  vendor: "openai",
  models: {
    guestExtraction: "gpt-5-mini",
    transcriptAnalysis: "gpt-5-nano",
  },
};

const CONFIG_PATH = path.join(process.cwd(), "scripts/llm/config.json");
let cachedConfig: LlmConfig | null = null;

function safeReadConfigFile(): RawLlmConfig {
  try {
    if (!fs.existsSync(CONFIG_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    return JSON.parse(raw) as RawLlmConfig;
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    console.warn(`[llm-config] Failed to read ${CONFIG_PATH}: ${details}`);
    return {};
  }
}

function normalizeVendor(raw?: unknown): LlmVendor {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "google-genai" || normalized === "google" || normalized === "google_ai_studio" || normalized === "google-ai-studio") {
      return "google-genai";
    }
  }
  return "openai";
}

function normalizeModel(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return fallback;
}

export function getLlmConfig(): LlmConfig {
  if (cachedConfig) {
    return cachedConfig;
  }
  const fileConfig = safeReadConfigFile();
  const vendor = normalizeVendor(process.env.LLM_VENDOR ?? fileConfig.vendor ?? DEFAULT_CONFIG.vendor);
  const guestExtraction = normalizeModel(
    process.env.LLM_GUEST_MODEL ?? fileConfig.models?.guestExtraction,
    DEFAULT_CONFIG.models.guestExtraction,
  );
  const transcriptAnalysis = normalizeModel(
    process.env.LLM_TRANSCRIPT_MODEL ?? fileConfig.models?.transcriptAnalysis,
    DEFAULT_CONFIG.models.transcriptAnalysis,
  );

  cachedConfig = {
    vendor,
    models: {
      guestExtraction,
      transcriptAnalysis,
    },
  };
  return cachedConfig;
}

export function getConfiguredVendor(): LlmVendor {
  return getLlmConfig().vendor;
}

export function getGuestExtractionModel(): string {
  return getLlmConfig().models.guestExtraction;
}

export function getTranscriptAnalysisModel(): string {
  return getLlmConfig().models.transcriptAnalysis;
}
