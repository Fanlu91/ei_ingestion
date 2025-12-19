export const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeTimeout(value: unknown): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  const numeric = typeof value === "string" ? Number(value) : Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }
  return null;
}

export function getTimeoutMs(override?: number | string | null): number {
  const overrideValue = normalizeTimeout(override);
  if (overrideValue !== null) {
    return overrideValue;
  }

  const envValue = normalizeTimeout(process.env.FETCH_TIMEOUT_MS);
  if (envValue !== null) {
    return envValue;
  }

  return DEFAULT_TIMEOUT_MS;
}
