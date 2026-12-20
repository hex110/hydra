import { downloadSourcesSublevel } from "@main/level";
import { HydraApi } from "@main/services/hydra-api";
import { WindowManager } from "@main/services/window-manager";
import type { DownloadSource } from "@types";
import {
  mergeSyncedDownloadSources,
  withDownloadSourcesWriteLock,
} from "./merge-synced-download-sources";

/**
 * Refreshes the stored download sources (status, game count and the
 * fingerprint the catalogue filters by) from the API. A stored fingerprint
 * can go stale, which leaves the download source filter empty.
 */
export const refreshDownloadSources = async () => {
  const sources = await downloadSourcesSublevel.values().all();
  if (!sources.length) return;

  const response = await HydraApi.post<DownloadSource[]>(
    "/download-sources/sync",
    { ids: sources.map((source) => source.id) },
    { needsAuth: false }
  );

  await withDownloadSourcesWriteLock(() =>
    mergeSyncedDownloadSources(
      {
        get: (id) => downloadSourcesSublevel.get(id),
        put: (id, source) => downloadSourcesSublevel.put(id, source),
      },
      response
    )
  );

  WindowManager.sendToAppWindows("on-download-sources-synced");
};
