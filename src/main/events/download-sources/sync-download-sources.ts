import { LocalSources } from "@main/services/local-sources/local-sources";
import { GameUpdates } from "@main/services/game-updates";
import { refreshDownloadSources } from "@main/helpers/refresh-download-sources";
import { registerEvent } from "../register-event";

const syncDownloadSources = async (_event: Electron.IpcMainInvokeEvent) => {
  await refreshDownloadSources();

  // Refreshes stale local copies in the background, then looks for updates.
  void LocalSources.refreshAll().then(() => GameUpdates.checkAllIfEnabled());
};

registerEvent("syncDownloadSources", syncDownloadSources);
