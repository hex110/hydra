import { logger } from "@main/services/logger";
import { Umu } from "@main/services/umu";
import { UmuEarlyExitError } from "@main/services/umu-launch-monitor";

const SUCCESS_EXIT_CODES = new Set([0, 1641, 3010]);

export const isSuccessfulExit = (exitCode: number | null) =>
  exitCode !== null && SUCCESS_EXIT_CODES.has(exitCode);

export interface UmuInstallerOptions {
  gameId?: string;
  winePrefixPath?: string | null;
  protonPath?: string | null;
  onExit: (exitCode: number | null) => void;
}

export const launchInstallerWithUmu = async (
  filePath: string,
  args: string[],
  options: UmuInstallerOptions
) => {
  let launched = false;

  try {
    await Umu.launchExecutable(filePath, args, {
      gameId: options.gameId,
      winePrefixPath: options.winePrefixPath,
      protonPath: options.protonPath,
      onExit: (exitCode) => {
        if (launched) options.onExit(exitCode);
      },
    });
  } catch (error) {
    if (!(error instanceof UmuEarlyExitError) || error.failureMessage) {
      throw error;
    }

    logger.info(
      `[GameInstaller] Installer exited early under umu-run: ${error.message}`
    );
    options.onExit(error.code);
    return;
  }

  launched = true;
};

/** Runs an installer and waits for it; null when it does not end in time. */
export const runInstallerWithUmu = (
  filePath: string,
  args: string[],
  {
    timeoutMs,
    ...options
  }: Omit<UmuInstallerOptions, "onExit"> & { timeoutMs: number }
) =>
  new Promise<number | null>((resolve, reject) => {
    const timeout = setTimeout(() => {
      logger.warn(`[GameInstaller] ${filePath} is still running, not waiting`);
      resolve(null);
    }, timeoutMs);

    launchInstallerWithUmu(filePath, args, {
      ...options,
      onExit: (exitCode) => {
        clearTimeout(timeout);
        resolve(exitCode);
      },
    }).catch((error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
