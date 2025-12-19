// Lazy-load undici so consumers do not need a hard dependency unless proxying is required.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let undici: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  undici = require("undici");
} catch {
  undici = null;
}

const DEFAULT_PROXY_URL = "http://127.0.0.1:7890";

let configured = false;

type ProxySource = "disabled" | "env" | "default";

interface ProxySettings {
  enabled: boolean;
  url: string | null;
  source: ProxySource;
  toggle: boolean | null;
}

function parseBooleanFlag(value?: string | null): boolean | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return null;
}

function resolveProxyToggle(): boolean | null {
  const candidates = [
    process.env.WEB_PROXY_ENABLED,
    process.env.ENABLE_WEB_PROXY,
    process.env.USE_WEB_PROXY,
  ];
  for (const entry of candidates) {
    const parsed = parseBooleanFlag(entry);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}

function resolveProxyCandidateUrl(): string | null {
  const candidates = [
    process.env.WEB_PROXY_URL,
    process.env.PROXY_URL,
    process.env.HTTPS_PROXY,
    process.env.HTTP_PROXY,
    process.env.ALL_PROXY,
    process.env.https_proxy,
    process.env.http_proxy,
    process.env.all_proxy,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function resolveProxySettings(): ProxySettings {
  const toggle = resolveProxyToggle();
  if (toggle === false) {
    return { enabled: false, url: null, source: "disabled", toggle };
  }
  const candidate = resolveProxyCandidateUrl();
  if (candidate) {
    return { enabled: true, url: candidate, source: "env", toggle };
  }
  if (process.env.DISABLE_DEFAULT_PROXY === "1") {
    return { enabled: false, url: null, source: "disabled", toggle };
  }
  return { enabled: true, url: DEFAULT_PROXY_URL, source: "default", toggle };
}

export function resolveProxyUrl(): string | null {
  const settings = resolveProxySettings();
  return settings.enabled ? settings.url : null;
}

export function configureGlobalProxy(label: string): void {
  if (configured) {
    return;
  }
  configured = true;

  const settings = resolveProxySettings();
  if (!settings.enabled || !settings.url) {
    const toggle = settings.toggle;
    if (toggle === false) {
      console.debug(`[${label}] Proxy disabled via WEB_PROXY_ENABLED; proceeding with direct connections.`);
    } else {
      console.debug(`[${label}] No proxy configured; proceeding with direct connections.`);
    }
    return;
  }

  if (undici?.setGlobalDispatcher && undici?.ProxyAgent) {
    try {
      undici.setGlobalDispatcher(new undici.ProxyAgent(settings.url));
      console.debug(`[${label}] Using proxy: ${settings.url} (source=${settings.source})`);
    } catch (err) {
      console.warn(`[${label}] Failed to set ProxyAgent: ${(err as Error).message}`);
    }
  } else {
    console.warn(
      `[${label}] undici not available to set ProxyAgent. Install with: pnpm add undici`,
    );
  }
}
