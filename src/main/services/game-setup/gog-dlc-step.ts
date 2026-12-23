import type { GameSetupStepId } from "@shared";
import path from "node:path";
import { downloadsSublevel } from "@main/level";
import { listInstallers } from "@main/helpers/find-game-installer";
import { INNO_SILENT_ARGS } from "@main/helpers/silent-installer";
import {
  isSuccessfulExit,
  runInstallerWithUmu,
} from "@main/helpers/umu-installer";
import { resolveGameSearchRoot } from "@main/services/achievements/game-directory";
import { resolveDownloadFolder } from "@main/services/download-game-folder";
import { isGameRunning } from "@main/services/game-running-state";
import {
  findInfoDirectoryAbove,
  readGogProducts,
} from "@main/services/gog-achievements/gog-game-files";
import { logger } from "@main/services/logger";
import {
  done,
  skipped,
  warning,
  type GameSetupContext,
  type GameSetupStep,
} from "./game-setup";
import { readGogInstaller, selectGogDlc, type GogInstaller } from "./gog-dlc";

export const GOG_DLC_STEP_ID: GameSetupStepId = "gog-dlc";

const INSTALLER_TIMEOUT_MS = 2 * 60 * 60_000;

const activeInstalls = new Map<string, Promise<unknown>>();

/** A launch ends Wine processes left in the prefix, so it waits for these. */
export const waitForGogDlcInstall = async (gameKey: string) => {
  await activeInstalls.get(gameKey)?.catch(() => {});
};

const findDlc = async (context: GameSetupContext, infoDirectory: string) => {
  const download = await downloadsSublevel.get(context.gameKey);
  const folder = download ? resolveDownloadFolder(download) : null;
  if (folder?.kind !== "folder") return { missing: [], installed: [] };

  const installers = await Promise.all(
    (await listInstallers(folder.folderPath)).map(readGogInstaller)
  );
  return selectGogDlc(
    folder.folderPath,
    installers.filter((installer) => installer !== null),
    await readGogProducts(infoDirectory)
  );
};

/** Installs one at a time, since they share the prefix; returns the failures. */
const installDlc = async (
  context: GameSetupContext,
  installers: GogInstaller[]
) => {
  const failed: GogInstaller[] = [];

  for (const installer of installers) {
    logger.info(`[GameSetup] Installing ${installer.filePath} unattended`);
    const exitCode = await runInstallerWithUmu(
      installer.filePath,
      INNO_SILENT_ARGS,
      {
        gameId: context.objectId,
        winePrefixPath: context.winePrefixPath,
        protonPath: context.protonPath,
        timeoutMs: INSTALLER_TIMEOUT_MS,
      }
    ).catch((error) => {
      logger.error(`[GameSetup] Could not run ${installer.filePath}`, error);
      return null;
    });
    logger.info(`[GameSetup] ${installer.name} exited with code ${exitCode}`);

    if (!isSuccessfulExit(exitCode)) failed.push(installer);
  }

  return failed;
};

const joinNames = (installers: GogInstaller[]) =>
  installers.map(({ name }) => name).join(", ");

/**
 * GOG ships every DLC as an installer of its own next to the game's, and
 * **Install** only runs the game's. This runs the others.
 */
export const gogDlcStep: GameSetupStep = {
  id: GOG_DLC_STEP_ID,
  run: async (context) => {
    if (!context.winePrefixPath) return skipped("not-wine");

    const infoDirectory = await findInfoDirectoryAbove(
      path.dirname(context.executablePath),
      await resolveGameSearchRoot(context.executablePath)
    );
    if (!infoDirectory) return skipped("not-gog");

    const { missing, installed } = await findDlc(context, infoDirectory);
    if (!missing.length) {
      return installed.length
        ? done("already-installed", { names: joinNames(installed) })
        : done("none-found");
    }

    const names = joinNames(missing);
    if (context.userPreferences?.silentInstallers === false && !context.force) {
      return skipped("unattended-off", { names });
    }
    if (isGameRunning(context.objectId, context.shop)) {
      return warning("game-running", { names });
    }

    const install = installDlc(context, missing);
    activeInstalls.set(context.gameKey, install);
    const exitFailures = await install.finally(() =>
      activeInstalls.delete(context.gameKey)
    );

    // An installer that finds no base game can still exit with success.
    const { missing: stillMissing } = await findDlc(context, infoDirectory);
    const failed = missing.filter(
      ({ filePath }) =>
        exitFailures.some((item) => item.filePath === filePath) ||
        stillMissing.some((item) => item.filePath === filePath)
    );

    return failed.length
      ? warning("failed", { names: joinNames(failed) })
      : done("installed", { names });
  },
};
