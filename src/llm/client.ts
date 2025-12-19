import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import OpenAI from "openai";
import {
  Agent,
  ProxyAgent,
  fetch as undiciFetch,
  type Dispatcher,
  type RequestInfo as UndiciRequestInfo,
  type RequestInit as UndiciRequestInit,
} from "undici";

import type { Logger } from "../logger";
import { resolveProxyUrl } from "../utils/proxy";
import { getConfiguredVendor } from "./config";

type SupportedRequestInfo = RequestInfo | URL | UndiciRequestInfo;
type SupportedRequestInit = RequestInit | UndiciRequestInit;

export type LlmResponseFormat = "json" | "text";

export interface LlmRequestOptions {
  model: string;
  system: string;
  user: string;
  context?: string;
  logger?: Logger;
  responseFormat?: LlmResponseFormat;
}

let openAiClient: OpenAI | null = null;
let googleClient: GoogleGenAI | null = null;

function resolveBaseUrl(): string {
  const envValue = process.env.OPENAI_BASE_URL?.trim();
  if (envValue && envValue.length > 0) {
    return envValue.replace(/\/+$/, "");
  }
  return "https://api.openai.com/v1";
}

const OPENAI_BASE_URL = resolveBaseUrl();
const proxyEnvKeys = [
  "WEB_PROXY_ENABLED",
  "WEB_PROXY_URL",
  "PROXY_URL",
  "DISABLE_DEFAULT_PROXY",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "ALL_PROXY",
  "https_proxy",
  "http_proxy",
  "all_proxy",
];

function boolFromEnv(value?: string): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

const llmHttpDebugEnabled = boolFromEnv(process.env.LLM_HTTP_DEBUG);
const LLM_HTTP_DEBUG_BODY_LIMIT = 4000;

function createLlmDispatcher(): { dispatcher: Dispatcher; proxyUrl: string | null } {
  const proxyUrl = resolveProxyUrl();
  if (proxyUrl) {
    try {
      return { dispatcher: new ProxyAgent(proxyUrl), proxyUrl };
    } catch (error) {
      console.warn(
        `[llm-client] Failed to initialize ProxyAgent (${proxyUrl}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return { dispatcher: new Agent(), proxyUrl: null };
}

const { dispatcher: llmDispatcher, proxyUrl: configuredProxyUrl } = createLlmDispatcher();

function resolveRequestUrl(input: SupportedRequestInfo): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  if (typeof input === "object" && input && "url" in input) {
    const url = (input as { url?: unknown }).url;
    if (typeof url === "string") {
      return url;
    }
  }
  return "unknown";
}

function resolveRequestMethod(input: SupportedRequestInfo, init?: SupportedRequestInit): string {
  if (init && typeof init.method === "string" && init.method.trim().length > 0) {
    return init.method.trim().toUpperCase();
  }
  if (typeof input === "object" && input && "method" in input) {
    const method = (input as { method?: unknown }).method;
    if (typeof method === "string" && method.trim().length > 0) {
      return method.trim().toUpperCase();
    }
  }
  return "GET";
}

const directFetch: typeof fetch = async (input, init) => {
  const requestInit = {
    ...(init ?? {}),
    dispatcher: llmDispatcher,
  } as UndiciRequestInit;
  const url = resolveRequestUrl(input);
  const method = resolveRequestMethod(input, init);
  const start = Date.now();
  if (llmHttpDebugEnabled) {
    console.log("[llm-http] Request started", { method, url });
  }
  try {
    const response = (await undiciFetch(input as UndiciRequestInfo, requestInit)) as unknown as Response;
    let responseBodyPreview: string | null = null;
    let responseBodyTruncated = false;
    if (llmHttpDebugEnabled) {
      try {
        const rawBody = await response.clone().text();
        if (rawBody) {
          responseBodyTruncated = rawBody.length > LLM_HTTP_DEBUG_BODY_LIMIT;
          responseBodyPreview = rawBody.slice(0, LLM_HTTP_DEBUG_BODY_LIMIT);
        }
      } catch (readError) {
        console.warn("[llm-http] Failed to read response body", {
          method,
          url,
          error: readError instanceof Error ? readError.message : String(readError),
        });
      }
    }
    if (llmHttpDebugEnabled) {
      console.log("[llm-http] Request completed", {
        method,
        url,
        status: response.status,
        statusText: response.statusText,
        durationMs: Date.now() - start,
        responseBodyPreview,
        responseBodyTruncated,
      });
    }
    return response;
  } catch (error) {
    if (llmHttpDebugEnabled) {
      console.error("[llm-http] Request failed", {
        method,
        url,
        durationMs: Date.now() - start,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    throw error;
  }
};

let globalFetchPatched = false;
function ensureProxyAwareGlobalFetch(): void {
  if (globalFetchPatched) {
    return;
  }
  if (typeof globalThis.fetch === "function" && globalThis.fetch === directFetch) {
    globalFetchPatched = true;
    return;
  }
  // Ensure libraries like @google/genai also use the proxy-aware dispatcher.
  globalThis.fetch = directFetch;
  globalFetchPatched = true;
}

function getOpenAiApiKey(): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error("Missing OPENAI_API_KEY in environment.");
  }
  return key.trim();
}

function getOpenAIClient(): OpenAI {
  if (openAiClient) {
    return openAiClient;
  }
  openAiClient = new OpenAI({
    apiKey: getOpenAiApiKey(),
    baseURL: OPENAI_BASE_URL,
    fetch: directFetch,
  });
  return openAiClient;
}

function getGoogleApiKey(): string {
  const key = process.env.GOOGLE_GENAI_API_KEY ?? process.env.GOOGLE_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error("Missing GOOGLE_GENAI_API_KEY (or GOOGLE_API_KEY) in environment.");
  }
  return key.trim();
}

function getGoogleClient(): GoogleGenAI {
  if (googleClient) {
    return googleClient;
  }
  ensureProxyAwareGlobalFetch();
  googleClient = new GoogleGenAI({ apiKey: getGoogleApiKey() });
  return googleClient;
}

async function runOpenAiRequest(options: LlmRequestOptions) {
  const client = getOpenAIClient();
  const responseFormat = options.responseFormat ?? "json";
  const request: OpenAI.ChatCompletionCreateParams = {
    model: options.model,
    messages: [
      {
        role: "system",
        content: options.system,
      },
      {
        role: "user",
        content: options.user,
      },
    ],
  };
  // 为了兼容zenmux.ai/api/v1的API格式，使用chat.completions.create 代替responses.create
  if (responseFormat === "json") {
    request.response_format = { type: "json_object" };
  }
  return client.chat.completions.create(request);
}

async function runGoogleRequest(options: LlmRequestOptions): Promise<GenerateContentResponse> {
  const client = getGoogleClient();
  const mergedPrompt = `System instructions:\n${options.system}\n\nUser request:\n${options.user}`;
  const responseFormat = options.responseFormat ?? "json";
  const config =
    responseFormat === "json"
      ? {
          responseMimeType: "application/json",
        }
      : {
          responseMimeType: "text/plain",
        };
  return client.models.generateContent({
    model: options.model,
    contents: [
      {
        role: "user",
        parts: [{ text: mergedPrompt }],
      },
    ],
    config,
  });
}

export async function executeJsonLlmRequest(options: LlmRequestOptions): Promise<unknown> {
  const vendor = getConfiguredVendor();
  const context = options.context ?? "llm-request";
  const responseFormat = options.responseFormat ?? "json";
  const baseDetails: Record<string, unknown> = {
    context,
    vendor,
    model: options.model,
    responseFormat,
  };
  if (vendor === "openai") {
    baseDetails.baseUrl = OPENAI_BASE_URL;
  }
  const activeProxyEnvKeys = proxyEnvKeys.filter((key) => Boolean(process.env[key]));
  if (activeProxyEnvKeys.length > 0) {
    baseDetails.proxyEnv = activeProxyEnvKeys;
  }
  if (configuredProxyUrl) {
    baseDetails.proxyUrl = configuredProxyUrl;
  }

  const startTime = Date.now();
  const infoLog = (message: string, extra?: Record<string, unknown>) => {
    const payload = { ...baseDetails, durationMs: Date.now() - startTime, ...(extra ?? {}) };
    if (options.logger) {
      options.logger.info(message, payload);
    } else {
      console.log(`[llm-client] ${message}`, payload);
    }
  };
  const errorLog = (message: string, error: unknown) => {
    const payload = {
      ...baseDetails,
      durationMs: Date.now() - startTime,
      error: error instanceof Error ? error.message : String(error),
    };
    if (options.logger) {
      options.logger.error(message, payload);
    } else {
      console.error(`[llm-client] ${message}`, payload);
    }
  };

  infoLog("LLM request started");
  try {
    if (vendor === "google-genai") {
      const response = await runGoogleRequest(options);
      infoLog("LLM request completed");
      return response;
    }
    const response = await runOpenAiRequest(options);
    infoLog("LLM request completed");
    return response;
  } catch (error) {
    errorLog("LLM request failed", error);
    throw error;
  }
}
