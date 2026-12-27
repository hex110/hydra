import { mapWithConcurrency } from "../cloud-save/map-with-concurrency.js";

const MAX_HOSTS_AT_ONCE = 4;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Refreshes sources host by host: one request at a time to each host, several
 * hosts side by side, so a slow or dead host only holds up its own sources.
 * A source that throws is reported and doesn't stop the others.
 */
export const refreshByHost = async <Source extends { url: string }>(
  sources: readonly Source[],
  refresh: (source: Source) => Promise<void>,
  onError: (source: Source, error: unknown) => void
) => {
  const hosts = new Map<string, Source[]>();
  for (const source of sources) {
    const host = hostOf(source.url);
    const queue = hosts.get(host);
    if (queue) queue.push(source);
    else hosts.set(host, [source]);
  }

  await mapWithConcurrency(
    [...hosts.values()],
    MAX_HOSTS_AT_ONCE,
    async (queue) => {
      for (const source of queue) {
        try {
          await refresh(source);
        } catch (error) {
          onError(source, error);
        }
      }
    }
  );
};
