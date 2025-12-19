import { DEFAULT_TIMEOUT_MS, getTimeoutMs } from "./timeouts";

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

export interface FetchWithTimeoutOptions extends FetchInit {
  timeoutMs?: number;
}

export async function fetchWithTimeout(
  input: FetchInput,
  init: FetchWithTimeoutOptions = {},
): Promise<Response> {
  const { timeoutMs: overrideTimeout, signal: userSignal, ...rest } = init;
  const timeoutMs = getTimeoutMs(overrideTimeout);

  if (!userSignal && timeoutMs <= 0) {
    return fetch(input, rest);
  }

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let aborted = false;

  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      aborted = true;
      controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  }

  const cleanup = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    if (userSignal && abortListener) {
      userSignal.removeEventListener("abort", abortListener);
    }
  };

  let abortListener: (() => void) | null = null;
  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort(userSignal.reason);
    } else {
      abortListener = () => controller.abort(userSignal.reason);
      userSignal.addEventListener("abort", abortListener, { once: true });
    }
  }

  try {
    const response = await fetch(input, {
      ...rest,
      signal: controller.signal,
    });
    cleanup();
    return response;
  } catch (error) {
    cleanup();
    if (aborted) {
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(String(error));
    }
    throw error;
  }
}

export { DEFAULT_TIMEOUT_MS as DEFAULT_FETCH_TIMEOUT_MS };
