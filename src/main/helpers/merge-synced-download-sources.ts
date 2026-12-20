import type { DownloadSource } from "@types";

export interface DownloadSourceStore {
  get: (id: string) => Promise<DownloadSource | undefined>;
  put: (id: string, source: DownloadSource) => Promise<void>;
}

let pendingWrites: Promise<unknown> = Promise.resolve();

/**
 * Runs download source writes and removals one at a time, so a sync whose
 * request was in flight can't bring back a source removed meanwhile.
 */
export const withDownloadSourcesWriteLock = <T>(
  write: () => Promise<T>
): Promise<T> => {
  const result = pendingWrites.then(write, write);
  pendingWrites = result.catch(() => undefined);
  return result;
};

/** Merges the API's answer into the stored sources, skipping removed ones. */
export const mergeSyncedDownloadSources = async (
  store: DownloadSourceStore,
  synced: DownloadSource[]
) => {
  let updated = 0;
  for (const source of synced) {
    const current = await store.get(source.id);
    if (!current) continue;
    await store.put(source.id, { ...current, ...source });
    updated += 1;
  }
  return updated;
};
