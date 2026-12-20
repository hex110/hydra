import { HydraApi } from "@main/services";
import { downloadSourcesSublevel } from "@main/level";
import { LocalSources } from "@main/services/local-sources/local-sources";
import { withDownloadSourcesWriteLock } from "@main/helpers/merge-synced-download-sources";
import { registerEvent } from "../register-event";

const removeDownloadSource = async (
  _event: Electron.IpcMainInvokeEvent,
  removeAll = false,
  downloadSourceId?: string
) => {
  const params = new URLSearchParams({
    all: removeAll.toString(),
  });

  if (downloadSourceId) params.set("downloadSourceId", downloadSourceId);

  if (HydraApi.isLoggedIn() && HydraApi.hasActiveSubscription()) {
    void HydraApi.delete(`/profile/download-sources?${params.toString()}`);
  }

  const removedIds = await withDownloadSourcesWriteLock(async () => {
    if (removeAll) {
      const sourceIds = await downloadSourcesSublevel.keys().all();
      await downloadSourcesSublevel.clear();
      return sourceIds;
    }
    if (!downloadSourceId) return [];
    await downloadSourcesSublevel.del(downloadSourceId);
    return [downloadSourceId];
  });

  for (const sourceId of removedIds) await LocalSources.forget(sourceId);
};

registerEvent("removeDownloadSource", removeDownloadSource);
