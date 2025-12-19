import "dotenv/config";

import { configureGlobalProxy } from "../utils/proxy";

const shouldLogHttpDetails = process.env.DEBUG_HTTP === "1";

configureGlobalProxy("youtube-client");

export async function youtubeApiRequest<T>(
  endpoint: string,
  apiKey: string,
  params: Record<string, string | undefined>,
): Promise<T> {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      searchParams.set(key, value);
    }
  }
  searchParams.set("key", apiKey);

  const requestUrl = `https://youtube.googleapis.com/youtube/v3/${endpoint}?${searchParams.toString()}`;
  if (shouldLogHttpDetails) {
    console.debug(`[youtube-client] Requesting ${requestUrl}`);
  }

  const start = Date.now();
  const response = await fetch(requestUrl);
  const elapsed = Date.now() - start;
  if (shouldLogHttpDetails) {
    console.debug(
      `[youtube-client] Response status ${response.status} ${response.statusText}; duration=${elapsed}ms`,
    );
    console.debug(`[youtube-client] Response headers:`);
    for (const [key, value] of response.headers.entries()) {
      console.debug(`  ${key}: ${value}`);
    }
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<failed to read body>");
    console.error(`[youtube-client] Error body: ${bodyText}`);
    throw new Error(`YouTube API request failed with status ${response.status}`);
  }

  return (await response.json()) as T;
}
