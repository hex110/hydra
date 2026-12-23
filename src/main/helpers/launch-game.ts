import { shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { GameShop, type Game, type UserPreferences } from "@types";
import { db, downloadsSublevel, gamesSublevel, levelKeys } from "@main/level";
import { isEpicUpdateInterrupted } from "@shared";
import { updateGameExecutablePath } from "./update-executable-path";
import {
  clearCloudSaveLaunchGuard,
  canRunAutomaticCloudSaveSync,
  canCreateCloudSaveUploadGuard,
  createPendingCloudSaveCustomPathApproval,
  getCloudSaveGameContext,
  rotateCloudSavePrefixGeneration,
  runAutomaticCloudSaveSyncDetailed,
  runWithCloudSaveLaunchGate,
  setCloudSaveLaunchGuard,
  shouldBlockGameLaunchForCloudSave,
} from "@main/services/cloud-save";
import {
  WindowManager,
  logger,
  Umu,
  PowerSaveBlockerManager,
  Wine,
  NativeAddon,
  launchedGamePids,
  type UmuStatus,
} from "@main/services";
import {
  clearGameLauncherStatuses,
  sendGameLauncherStatus,
  wasGameLauncherGameDetected,
} from "@main/services/game-launcher-status";
import { UmuUpdater } from "@main/services/umu-updater";
import { updateGameRecord } from "@main/services/game-record-updater";
import { dispatchSteamProtocolLaunch } from "@main/services/steam-integration/steam-protocol-launch-dispatch";
import { resolveSteamProtocolLaunch } from "@main/services/steam-integration/steam-protocol-launch";
import { resolveSteamLaunchOption } from "@main/services/steam-integration/steam-launch-options";
import { buildSteamLaunchEntryOptions } from "@main/services/steam-integration/steam-launch-options-core";
import { CommonRedistManager } from "@main/services/common-redist-manager";
import { runAchievementMetadataExport } from "@main/services/achievements/metadata-export";
import { seedEmulatorAchievementLists } from "@main/services/achievements/metadata-export/seed-emulator-achievement-lists";
import {
  parseExecutablePath,
  readExecutableShortcut,
  type ExecutableShortcut,
} from "../events/helpers/parse-executable-path";
import { resolveLaunchCommand } from "./resolve-launch-command";
import { applyDefaultLaunchOptions } from "./default-launch-options";
import { resolveGameProton } from "./resolve-proton-path";
import {
  buildWindowsBatchCommand,
  isWindowsBatchFile,
} from "./windows-batch-command";
import {
  markManagedEpicLaunched,
  prepareManagedEpicLaunch,
  cancelManagedEpicLaunch,
  recordManagedEpicProcess,
  launchPreparedEpicLinuxGame,
} from "@main/services/epic/launch";
import type { EpicLaunchParameters } from "@main/services/epic/launch-protocol";
import { EpicSaveFailure } from "@main/services/epic/cloud-save-protocol";
import { resolveGameLaunchOptions } from "./launch-additions";
import { getLaunchExecutable } from "./launcher-redirects";
import { refreshExecutableStatus } from "@main/services/executable-status";
import { getEpicCloudSaveService } from "@main/services/epic/cloud-saves";
import {
  checkOptiScalerBeforeLaunch,
  fixOptiScalerProxyDllBeforeLaunch,
} from "@main/services/game-setup/optiscaler-step";
import { waitForGogDlcInstall } from "@main/services/game-setup/gog-dlc-step";
import { relinkReShadeBeforeLaunch } from "@main/services/game-setup/renodx-step";

import { GameRuns } from "@main/services/game-runs/game-runs";
import { GogAchievements } from "@main/services/gog-achievements/gog-achievements";
import { ModStore } from "@main/services/mods/mod-store";

export interface LaunchGameOptions {
  shop: GameShop;
  objectId: string;
  executablePath: string;
  launchOptions?: string | null;
  epicSavePolicy?: "local-once";
  epicOffline?: boolean;
  epicSkipUpdateCheck?: boolean;
  /** Starts this entry of a Steam game's launch list instead of Steam's default. */
  steamLaunchOptionId?: string;
}

const LAUNCH_DELAY_IN_MS = 2_000;
const EMULATOR_ACHIEVEMENT_SEED_TIMEOUT_IN_MS = 4_000;

const createUmuStatusReporter =
  (gameKey: string) =>
  (status: UmuStatus): void => {
    if (status.type === "progress") {
      if (wasGameLauncherGameDetected(gameKey)) return;
      sendGameLauncherStatus(
        gameKey,
        "preparing_compatibility_layer",
        status.message
      );
      return;
    }
    if (status.type === "exited_early") {
      logger.warn("Game exited right after launch without an error", {
        gameKey,
        logPath: status.logPath,
      });
      sendGameLauncherStatus(gameKey, "game_exited_early", status.logPath);
      return;
    }
    if (status.type === "failed") {
      sendGameLauncherStatus(
        gameKey,
        "compatibility_layer_failed",
        status.message
      );
      return;
    }
    sendGameLauncherStatus(gameKey, "compatibility_layer_ready");
  };

const isWindowsExecutable = (executablePath: string) =>
  path.extname(executablePath).toLowerCase() === ".exe";

const ensureExecutablePermission = (executablePath: string) => {
  try {
    const currentMode = fs.statSync(executablePath).mode;
    const hasOwnerExecuteBit = (currentMode & 0o100) !== 0;

    if (!hasOwnerExecuteBit) {
      fs.chmodSync(executablePath, currentMode | 0o100);
    }
  } catch (error) {
    logger.warn("Failed to ensure executable permission", {
      executablePath,
      error,
    });
  }
};

interface NativeRunHooks {
  /** Receives the game's stdout and stderr. */
  outputFd: number | null;
  onExit: (code: number | null, signal: NodeJS.Signals | null) => void;
}

const launchNatively = (
  executablePath: string,
  launchOptions?: string | null,
  useMangohud = false,
  useGamemode = false,
  shortcut: ExecutableShortcut | null = null,
  runHooks?: NativeRunHooks
): number | null => {
  const workingDirectory =
    shortcut?.workingDirectory ?? path.dirname(executablePath);
  const resolvedLaunchCommand = resolveLaunchCommand({
    baseCommand: executablePath,
    baseArgs: shortcut?.arguments,
    launchOptions,
    wrapperCommands: [
      ...(useGamemode ? ["gamemoderun"] : []),
      ...(useMangohud ? ["mangohud"] : []),
    ],
  });

  if (process.platform === "linux") {
    ensureExecutablePermission(executablePath);
  } else if (
    resolvedLaunchCommand.command === executablePath &&
    resolvedLaunchCommand.args.length === 0 &&
    Object.keys(resolvedLaunchCommand.env).length === 0
  ) {
    shell.openPath(executablePath);
    return null;
  }

  if (
    process.platform === "win32" &&
    isWindowsBatchFile(resolvedLaunchCommand.command)
  ) {
    const processRef = spawn(
      buildWindowsBatchCommand(
        resolvedLaunchCommand.command,
        resolvedLaunchCommand.args
      ),
      {
        shell: true,
        detached: true,
        stdio: "ignore",
        cwd: workingDirectory,
        env: {
          ...process.env,
          ...resolvedLaunchCommand.env,
        },
      }
    );

    processRef.on("error", (error) => {
      logger.error("Failed to launch game", error);
    });

    processRef.unref();

    return processRef.pid ?? null;
  }

  const outputFd = runHooks?.outputFd ?? null;
  const processRef = spawn(
    resolvedLaunchCommand.command,
    resolvedLaunchCommand.args,
    {
      shell: false,
      detached: true,
      stdio: outputFd === null ? "ignore" : ["ignore", outputFd, outputFd],
      cwd: workingDirectory,
      env: {
        ...process.env,
        ...resolvedLaunchCommand.env,
      },
    }
  );
  if (outputFd !== null) fs.closeSync(outputFd);

  processRef.on("error", (error) => {
    logger.error("Failed to launch game", error);
  });
  if (runHooks) processRef.once("exit", runHooks.onExit);

  processRef.unref();

  return processRef.pid ?? null;
};

const launchWithWine = async (
  executablePath: string,
  launchOptions?: string | null,
  useMangohud = false,
  useGamemode = false,
  winePrefixPath?: string | null
): Promise<boolean> => {
  const workingDirectory = path.dirname(executablePath);
  const resolvedLaunchCommand = resolveLaunchCommand({
    baseCommand: "wine",
    baseArgs: [executablePath],
    launchOptions,
    wrapperCommands: [
      ...(useGamemode ? ["gamemoderun"] : []),
      ...(useMangohud ? ["mangohud"] : []),
    ],
  });

  return await new Promise<boolean>((resolve) => {
    const processRef = spawn(
      resolvedLaunchCommand.command,
      resolvedLaunchCommand.args,
      {
        shell: false,
        detached: true,
        stdio: "ignore",
        cwd: workingDirectory,
        env: {
          ...process.env,
          ...(winePrefixPath ? { WINEPREFIX: winePrefixPath } : {}),
          ...resolvedLaunchCommand.env,
        },
      }
    );

    processRef.once("spawn", () => {
      processRef.unref();
      resolve(true);
    });

    processRef.once("error", (error) => {
      logger.error("Failed to launch game with Wine", error);
      resolve(false);
    });
  });
};

interface LinuxCompatibilityLaunchContext {
  protonPath: string | null;
  winePrefixPath: string | null;
}

const isValidWinePrefix = (winePrefixPath: string | null) => {
  if (!winePrefixPath) return false;

  try {
    return Wine.validatePrefix(winePrefixPath);
  } catch {
    return false;
  }
};

interface CloudSavePrefixPreparationResult {
  winePrefixPath: string | null;
  readyForRestore: boolean;
  safeForUpload: boolean;
  generationOverride?: Awaited<
    ReturnType<typeof rotateCloudSavePrefixGeneration>
  >;
}

const prepareWinePrefixIfNeeded = async (
  context: LinuxCompatibilityLaunchContext,
  gameKey: string,
  objectId: string,
  prefixWasReadyForRestore: boolean
) => {
  if (prefixWasReadyForRestore) return false;

  try {
    await Umu.preparePrefix({
      winePrefixPath: context.winePrefixPath!,
      protonPath: context.protonPath,
      gameId: objectId,
      onStatus: createUmuStatusReporter(gameKey),
    });
    return false;
  } catch (error) {
    logger.error("Failed to prepare Wine prefix before cloud save restore", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
    return true;
  }
};

const prepareCompatibilityPrefixForCloudSave = async (
  context: LinuxCompatibilityLaunchContext,
  gameKey: string,
  objectId: string
): Promise<CloudSavePrefixPreparationResult> => {
  const winePrefixPath = context.winePrefixPath;
  if (!winePrefixPath) {
    return {
      winePrefixPath: null,
      readyForRestore: false,
      safeForUpload: false,
    };
  }

  const prefixWasValid = isValidWinePrefix(winePrefixPath);
  const prefixWasReadyForRestore =
    prefixWasValid && Wine.isPrefixReadyForRestore(winePrefixPath);
  const preparationFailed = await prepareWinePrefixIfNeeded(
    context,
    gameKey,
    objectId,
    prefixWasReadyForRestore
  );

  const canonicalWinePrefixPath =
    (await Wine.resolvePrefixPath(winePrefixPath)) ?? winePrefixPath;
  const prefixValid = isValidWinePrefix(canonicalWinePrefixPath);
  const wineProfiles = prefixValid
    ? Wine.getPrefixUserProfiles(canonicalWinePrefixPath)
    : [];
  const readyForRestore = prefixValid && wineProfiles.length > 0;

  logger.info("[Cloud Save] Wine prefix preparation result", {
    objectId,
    requestedWinePrefixPath: winePrefixPath,
    canonicalWinePrefixPath,
    prefixValid,
    wineProfiles,
    readyForRestore,
    preparationFailed,
  });

  if (!readyForRestore) {
    return {
      winePrefixPath: canonicalWinePrefixPath,
      readyForRestore: false,
      safeForUpload: false,
    };
  }

  if (prefixWasReadyForRestore) {
    return {
      winePrefixPath: canonicalWinePrefixPath,
      readyForRestore: true,
      safeForUpload: !preparationFailed,
    };
  }

  const generationOverride = await rotateCloudSavePrefixGeneration(
    canonicalWinePrefixPath
  ).catch((error: unknown) => {
    logger.error("Failed to rotate cloud save prefix generation", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
    return undefined;
  });

  return {
    winePrefixPath: canonicalWinePrefixPath,
    readyForRestore: true,
    safeForUpload: !preparationFailed && generationOverride?.durable === true,
    generationOverride,
  };
};

const cleanupStaleCompatibilityProcesses = async (
  objectId: string,
  winePrefixPath: string | null
) => {
  if (process.platform !== "linux" || !winePrefixPath) return;

  const defaultPrefixPath = await Wine.resolvePrefixPath(
    Wine.getDefaultPrefixPathForGame(objectId)
  );
  if (defaultPrefixPath !== winePrefixPath) return;

  const processes = await NativeAddon.listProcesses();

  const stalePids = processes
    .filter((runningProcess) => {
      const processPrefix = runningProcess.environ?.STEAM_COMPAT_DATA_PATH;
      if (processPrefix !== winePrefixPath) return false;

      const processExe = runningProcess.exe?.toLowerCase() ?? "";
      const processName = runningProcess.name.toLowerCase();

      return (
        processExe.includes("wine") ||
        processName.endsWith(".exe") ||
        processName === "wineserver"
      );
    })
    .map((runningProcess) => runningProcess.pid);

  if (!stalePids.length) return;

  logger.info("Killing stale compatibility processes before game launch", {
    objectId,
    winePrefixPath,
    stalePids,
  });

  for (const pid of stalePids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Ignore races and missing permissions.
    }
  }
};

const launchWindowsBinaryOnLinux = async (
  gameKey: string,
  objectId: string,
  parsedPath: string,
  compatibilityContext: LinuxCompatibilityLaunchContext,
  launchOptions: string | null | undefined,
  useMangohud: boolean,
  useGamemode: boolean
): Promise<boolean> => {
  const { protonPath, winePrefixPath } = compatibilityContext;
  const reportUmuStatus = createUmuStatusReporter(gameKey);
  let umuFailureMessage = "umu-run failed to launch the game";
  void UmuUpdater.checkForUpdates();

  try {
    const pid = await Umu.launchExecutable(parsedPath, [], {
      winePrefixPath,
      protonPath,
      gameId: objectId,
      launchOptions,
      useGamemode,
      useMangohud,
      onStatus: reportUmuStatus,
      wasGameDetected: () => wasGameLauncherGameDetected(gameKey),
      onLaunched: (launch) =>
        GameRuns.recordLaunch(gameKey, {
          launcher: "umu",
          ...launch,
          protonPath,
          winePrefixPath,
          awaitsExit: true,
        }),
      onExit: (code, signal) => GameRuns.recordExit(gameKey, { code, signal }),
    });
    if (pid !== undefined) launchedGamePids.set(gameKey, pid);
    PowerSaveBlockerManager.markCompatibilityLaunchStarted(gameKey);
    return true;
  } catch (error) {
    logger.error("Failed to launch game with umu-run, falling back", error);
    if (error instanceof Error && error.message) {
      umuFailureMessage = error.message;
    }
    GameRuns.note(gameKey, `${umuFailureMessage}. Trying Wine instead.`);
  }

  const launchedWithWine = await launchWithWine(
    parsedPath,
    launchOptions,
    useMangohud,
    useGamemode,
    winePrefixPath
  );

  if (launchedWithWine) {
    GameRuns.recordLaunch(gameKey, {
      launcher: "wine",
      commandLine: `wine ${parsedPath}`,
      protonPath: null,
      winePrefixPath,
    });
    reportUmuStatus({ type: "ready" });
    PowerSaveBlockerManager.markCompatibilityLaunchStarted(gameKey);
    return true;
  }

  GameRuns.recordLaunchFailure(gameKey, "Wine could not start the game.");
  reportUmuStatus({ type: "failed", message: umuFailureMessage });
  return false;
};

interface PreparedLinuxCompatibility {
  context: LinuxCompatibilityLaunchContext | null;
  prefixReadyForRestore: boolean;
  prefixSafeForUpload: boolean;
  prefixGenerationOverride?: Awaited<
    ReturnType<typeof rotateCloudSavePrefixGeneration>
  >;
}

const prepareSteamCompatibilityForCloudSave = (
  compatibilityPrefixPath: string
): PreparedLinuxCompatibility => {
  const prefixValid = isValidWinePrefix(compatibilityPrefixPath);
  const prefixReadyForRestore =
    prefixValid && Wine.isPrefixReadyForRestore(compatibilityPrefixPath);

  logger.info("[Cloud Save] Resolved Steam compatibility prefix", {
    compatibilityPrefixPath,
    prefixValid,
    prefixReadyForRestore,
  });

  return {
    context: {
      protonPath: null,
      winePrefixPath: compatibilityPrefixPath,
    },
    prefixReadyForRestore,
    prefixSafeForUpload: prefixReadyForRestore,
  };
};

class ManagedEpicLaunchBlockedError extends Error {}

const prepareLinuxCompatibilityForLaunch = async (
  parsedPath: string,
  game: Game | undefined,
  ruleProtonPath: string | null,
  objectId: string,
  shop: GameShop,
  shouldPrepareForCloudSave: boolean
): Promise<PreparedLinuxCompatibility> => {
  if (process.platform !== "linux" || !isWindowsExecutable(parsedPath)) {
    return {
      context: null,
      prefixReadyForRestore: true,
      prefixSafeForUpload: true,
    };
  }

  const requestedWinePrefixPath = Wine.getEffectivePrefixPath(
    game?.winePrefixPath,
    objectId
  );
  let context: LinuxCompatibilityLaunchContext = {
    protonPath: (await resolveGameProton(game, ruleProtonPath)).path,
    winePrefixPath: await Wine.resolvePrefixPath(requestedWinePrefixPath),
  };
  logger.info("[Cloud Save] Resolved authoritative launch prefix", {
    shop,
    objectId,
    requestedWinePrefixPath,
    canonicalWinePrefixPath: context.winePrefixPath,
    prefixSource: game?.winePrefixPath ? "game" : "default",
  });
  await waitForGogDlcInstall(levelKeys.game(shop, objectId));
  await cleanupStaleCompatibilityProcesses(objectId, context.winePrefixPath);

  if (!shouldPrepareForCloudSave) {
    return {
      context,
      prefixReadyForRestore: true,
      prefixSafeForUpload: true,
    };
  }

  const prefixPreparation = await prepareCompatibilityPrefixForCloudSave(
    context,
    levelKeys.game(shop, objectId),
    objectId
  );
  context = {
    ...context,
    winePrefixPath: prefixPreparation.winePrefixPath,
  };
  return {
    context,
    prefixReadyForRestore: prefixPreparation.readyForRestore,
    prefixSafeForUpload: prefixPreparation.safeForUpload,
    prefixGenerationOverride: prefixPreparation.generationOverride,
  };
};

const redirectBlockedCloudSaveLaunch = (
  shop: GameShop,
  objectId: string,
  title: string,
  searchParam: "openCloudSavePathApproval" | "openCloudSaveConflict"
) => {
  const searchParams = new URLSearchParams({
    title,
    [searchParam]: "1",
  });
  clearCloudSaveLaunchGuard(objectId, shop);
  WindowManager.closeGameLauncherWindow();
  WindowManager.redirectToGameWindow(
    `game/${shop}/${objectId}?${searchParams.toString()}`
  );
};

const runCommonRedistPreflight = async (shop: GameShop, objectId: string) => {
  if (process.platform !== "win32") return;

  try {
    logger.log("Starting preflight check for game launch", {
      shop,
      objectId,
    });
    const preflightPassed = await CommonRedistManager.runPreflight();
    logger.log("Preflight check result", { passed: preflightPassed });
  } catch (error) {
    logger.error("Preflight check failed with error", error);
  }
};

/**
 * GOG builds: UniverseLAN or Goldberg in place of GOG's DLLs, and
 * UniverseLAN's server, before the game loads them. Recorded in the run;
 * never throws.
 */
const prepareGogAchievements = async (
  gameKey: string,
  parsedPath: string,
  compatibilityContext: LinuxCompatibilityLaunchContext | null
): Promise<string | null> => {
  if (!isWindowsExecutable(parsedPath)) return null;
  const game = await gamesSublevel.get(gameKey).catch(() => null);
  if (!game) return null;
  const reportStatus = createUmuStatusReporter(gameKey);
  const { launchOptions } = await GogAchievements.prepareForLaunch({
    game,
    gameKey,
    executablePath: parsedPath,
    winePrefixPath: compatibilityContext?.winePrefixPath ?? null,
    protonPath: compatibilityContext?.protonPath ?? null,
    // Only progress: the game's own launch reports ready or failed.
    onStatus: (status) => {
      if (status.type === "progress") reportStatus(status);
    },
  });
  return launchOptions;
};

const launchResolvedGame = async (
  gameKey: string,
  shop: GameShop,
  objectId: string,
  parsedPath: string,
  compatibilityContext: LinuxCompatibilityLaunchContext | null,
  launchOptions: string | null | undefined,
  useMangohud: boolean,
  useGamemode: boolean,
  shortcut: ExecutableShortcut | null = null
) => {
  // Play starts the game without its mods, Play (modded) with them.
  await ModStore.prepareLaunch(shop, objectId).catch((error) =>
    logger.error("[Mods] Could not prepare the game's mods for launch", error)
  );
  await GameRuns.start({ shop, objectId, executablePath: parsedPath });
  // Hydra's additions go first, so the game's own options win on conflicts.
  launchOptions = applyDefaultLaunchOptions(
    await prepareGogAchievements(gameKey, parsedPath, compatibilityContext),
    launchOptions
  );
  const recordNativeLaunch = () =>
    GameRuns.recordLaunch(gameKey, {
      launcher: "native",
      commandLine: [parsedPath, launchOptions].filter(Boolean).join(" "),
      awaitsExit: process.platform === "linux",
    });

  if (process.platform !== "linux") {
    recordNativeLaunch();
    return launchNatively(
      parsedPath,
      launchOptions,
      useMangohud,
      useGamemode,
      shortcut
    );
  }

  if (isWindowsExecutable(parsedPath)) {
    if (!compatibilityContext) {
      GameRuns.recordLaunchFailure(
        gameKey,
        "No Wine prefix or Proton build was ready for this game."
      );
      clearCloudSaveLaunchGuard(objectId, shop);
      return null;
    }

    const launched = await launchWindowsBinaryOnLinux(
      gameKey,
      objectId,
      parsedPath,
      compatibilityContext,
      launchOptions,
      useMangohud,
      useGamemode
    );
    if (launched) return null;
    clearCloudSaveLaunchGuard(objectId, shop);
  }

  recordNativeLaunch();
  const pid = launchNatively(
    parsedPath,
    launchOptions,
    useMangohud,
    useGamemode,
    shortcut,
    {
      outputFd: GameRuns.openOutputLog(gameKey),
      onExit: (code, signal) => GameRuns.recordExit(gameKey, { code, signal }),
    }
  );
  if (pid !== null) launchedGamePids.set(gameKey, pid);
  return pid;
};

const launchAuthenticatedEpicGame = (
  parameters: EpicLaunchParameters,
  launchOptions?: string | null
): Promise<number> => {
  const resolved = resolveLaunchCommand({
    baseCommand: parameters.executable,
    baseArgs: parameters.args,
    launchOptions,
  });
  if (isWindowsBatchFile(resolved.command))
    return Promise.reject(new EpicSaveFailure("invalid-path"));
  return new Promise((resolve, reject) => {
    const child = spawn(resolved.command, resolved.args, {
      shell: false,
      detached: true,
      stdio: "ignore",
      cwd: parameters.workingDirectory,
      env: { ...process.env, ...parameters.environment, ...resolved.env },
    });
    child.once("spawn", () => {
      child.unref();
      if (child.pid) resolve(child.pid);
      else reject(new EpicSaveFailure("process-failed"));
    });
    // Never serialize the spawn error: it includes authentication arguments.
    child.once("error", () => reject(new EpicSaveFailure("process-failed")));
  });
};

/**
 * Shows the launcher window and launches the game executable
 * Shared between deep link handler and openGame event
 */
const launchGameWithCloudSaveChecks = async (
  options: LaunchGameOptions
): Promise<number | null> => {
  const { shop, objectId, executablePath, launchOptions } = options;

  const recordedPath = parseExecutablePath(executablePath);

  const gameKey = levelKeys.game(shop, objectId);
  const storedGame = await gamesSublevel.get(gameKey);
  const game = storedGame
    ? await fixOptiScalerProxyDllBeforeLaunch(
        await relinkReShadeBeforeLaunch(storedGame)
      )
    : storedGame;
  // A known publisher launcher stays the game's executable; its game runs.
  const gamePath = getLaunchExecutable(game, recordedPath);
  // Another entry of a Steam game's launch list runs without Steam's launcher.
  const steamLaunchOption =
    shop === "steam" && options.steamLaunchOptionId
      ? await resolveSteamLaunchOption(objectId, options.steamLaunchOptionId)
      : null;
  if (options.steamLaunchOptionId && shop === "steam" && !steamLaunchOption) {
    throw new Error("steam-launch-option-unavailable");
  }
  const directSteamOption =
    steamLaunchOption && !steamLaunchOption.isDefault
      ? steamLaunchOption
      : null;
  const parsedPath = directSteamOption?.executablePath ?? gamePath;
  // A shortcut's arguments belong to the executable it was recorded for.
  const shortcut =
    parsedPath === recordedPath ? readExecutableShortcut(executablePath) : null;
  if (directSteamOption) {
    logger.log("Launching another Steam launch option", {
      objectId,
      option: directSteamOption.id,
      executable: directSteamOption.executable,
    });
  } else if (parsedPath !== recordedPath) {
    logger.log("Running the game instead of its launcher", {
      launcher: recordedPath,
      game: parsedPath,
    });
  }
  clearCloudSaveLaunchGuard(objectId, shop);

  const steamProtocolLaunch =
    shop === "steam" && !directSteamOption
      ? await resolveSteamProtocolLaunch(
          objectId,
          parsedPath,
          launchOptions
        ).catch((error) => {
          logger.error("Failed to resolve Steam protocol launch", {
            objectId,
            executablePath: parsedPath,
            error,
          });
          return null;
        })
      : null;

  const userPreferences = await db
    .get<string, UserPreferences | null>(levelKeys.userPreferences, {
      valueEncoding: "json",
    })
    .catch(() => null);

  const {
    additions: launchAdditions,
    useMangohud,
    useGamemode,
    launchOptions: resolvedLaunchOptions,
  } = await resolveGameLaunchOptions({
    objectId,
    gameKey,
    game,
    executablePath: parsedPath,
    userPreferences,
    gameLaunchOptions: launchOptions,
  });

  const effectiveLaunchOptions = directSteamOption
    ? buildSteamLaunchEntryOptions(
        objectId,
        directSteamOption.arguments,
        resolvedLaunchOptions
      )
    : resolvedLaunchOptions;

  if (game) await checkOptiScalerBeforeLaunch(game, effectiveLaunchOptions);

  const steamCompatibilityPrefix =
    steamProtocolLaunch?.compatibilityPrefixPath ??
    directSteamOption?.compatibilityPrefixPath;
  const steamCompatibilityPrefixPath =
    process.platform === "linux" &&
    isWindowsExecutable(parsedPath) &&
    steamCompatibilityPrefix
      ? steamCompatibilityPrefix
      : null;

  const updatedGame = game
    ? await updateGameRecord(gameKey, (currentGame) => ({
        ...updateGameExecutablePath(currentGame, recordedPath),
        launchOptions,
        ...(steamCompatibilityPrefixPath
          ? { winePrefixPath: steamCompatibilityPrefixPath }
          : {}),
      }))
    : null;
  const launchGameRecord = updatedGame ?? game;
  const managedEpic = shop === "epic" && !!launchGameRecord?.epicInstallation;

  clearGameLauncherStatuses(gameKey);
  await WindowManager.createGameLauncherWindow(shop, objectId);

  const shouldRunV2AutomaticSync = await canRunAutomaticCloudSaveSync(
    objectId,
    shop
  );
  let preparedCompatibility: PreparedLinuxCompatibility;
  if (managedEpic) {
    preparedCompatibility = {
      context: null,
      prefixReadyForRestore: true,
      prefixSafeForUpload: true,
      prefixGenerationOverride: undefined,
    };
  } else if (steamCompatibilityPrefixPath) {
    preparedCompatibility = prepareSteamCompatibilityForCloudSave(
      steamCompatibilityPrefixPath
    );
  } else {
    preparedCompatibility = await prepareLinuxCompatibilityForLaunch(
      parsedPath,
      launchGameRecord,
      launchAdditions.protonPath,
      objectId,
      shop,
      shouldRunV2AutomaticSync || managedEpic
    );
  }
  const {
    context: compatibilityContext,
    prefixReadyForRestore,
    prefixSafeForUpload,
    prefixGenerationOverride,
  } = preparedCompatibility;

  // Returns false when Hydra's pre-launch sync blocked the launch.
  const runHydraPreLaunchSync = async (
    winePrefixPath: string | undefined
  ): Promise<boolean> => {
    const cloudSaveContext = shouldRunV2AutomaticSync
      ? await getCloudSaveGameContext(objectId, shop, {
          executablePath: parsedPath,
          winePrefixPath,
          prefixGenerationOverride,
        }).catch((error: unknown) => {
          logger.error(
            "Failed to resolve cloud save launch environment",
            error
          );
          return null;
        })
      : null;
    const customPathApproval =
      prefixReadyForRestore && cloudSaveContext
        ? await createPendingCloudSaveCustomPathApproval(
            options,
            cloudSaveContext
          ).catch((error: unknown) => {
            logger.error(
              "[Cloud Save] Failed to inspect custom restore destinations",
              error
            );
            return null;
          })
        : null;

    if (customPathApproval) {
      logger.warn(
        "[Cloud Save] Game launch blocked by an unapproved custom restore path",
        {
          shop,
          objectId,
          rawPath: customPathApproval.rawPath,
        }
      );
      redirectBlockedCloudSaveLaunch(
        shop,
        objectId,
        launchGameRecord?.title ?? objectId,
        "openCloudSavePathApproval"
      );
      return false;
    }

    const preLaunchOutcome =
      shouldRunV2AutomaticSync && prefixReadyForRestore
        ? await runAutomaticCloudSaveSyncDetailed(
            objectId,
            shop,
            "pre-launch",
            cloudSaveContext ?? undefined
          )
        : { status: "skipped" as const, result: null };
    const preLaunchResult = preLaunchOutcome.result;

    if (shouldRunV2AutomaticSync && !prefixReadyForRestore) {
      logger.warn(
        "[Cloud Save] Pre-launch restore skipped because Wine prefix is invalid",
        { shop, objectId }
      );
    }

    if (shouldBlockGameLaunchForCloudSave(preLaunchResult)) {
      logger.warn("[Cloud Save] Game launch blocked by pre-launch sync", {
        shop,
        objectId,
        reason: "conflict",
      });
      redirectBlockedCloudSaveLaunch(
        shop,
        objectId,
        launchGameRecord?.title ?? objectId,
        "openCloudSaveConflict"
      );
      return false;
    }

    if (preLaunchOutcome.status === "failed") {
      logger.warn(
        "[Cloud Save] Pre-launch sync failed; launching with local saves and no upload after exit",
        { shop, objectId }
      );
    }

    if (cloudSaveContext) {
      setCloudSaveLaunchGuard(objectId, shop, {
        environmentId: cloudSaveContext.environmentId,
        baseRemoteHash: preLaunchResult?.remoteHash ?? null,
        uploadAllowed: canCreateCloudSaveUploadGuard(
          prefixSafeForUpload &&
            cloudSaveContext.prefixIdentityMode !== "session",
          cloudSaveContext.environmentId,
          preLaunchResult
        ),
        createdAt: new Date().toISOString(),
      });
    }
    return true;
  };

  if (managedEpic && launchGameRecord) {
    return getEpicCloudSaveService().runLaunchGate(objectId, async () => {
      try {
        const prepared = await prepareManagedEpicLaunch(
          launchGameRecord,
          parsedPath,
          {
            winePrefixPath: compatibilityContext?.winePrefixPath,
            epicSavePolicy: options.epicSavePolicy,
            epicOffline: options.epicOffline,
            epicSkipUpdateCheck:
              options.epicSkipUpdateCheck &&
              !isEpicUpdateInterrupted(
                (await downloadsSublevel.get(gameKey)) ?? null
              ),
            onStatus: createUmuStatusReporter(gameKey),
            // Runs once the Linux prefix exists, so Hydra restores into it and
            // records its upload guard against the prepared environment.
            beforeSaveSync: async (winePrefixPath) => {
              if (!(await runHydraPreLaunchSync(winePrefixPath)))
                throw new ManagedEpicLaunchBlockedError();
            },
          }
        );
        await runCommonRedistPreflight(shop, objectId);
        let pid: number;
        try {
          await markManagedEpicLaunched(prepared.session);
          getEpicCloudSaveService().assertSessionCurrent(prepared.session);
          if (prepared.linuxContext) {
            const handle = await launchPreparedEpicLinuxGame(
              prepared.session,
              prepared.parameters,
              {
                launchOptions: effectiveLaunchOptions,
                useGamemode,
                useMangohud,
                onStatus: createUmuStatusReporter(gameKey),
              }
            );
            pid = handle.pid;
            PowerSaveBlockerManager.markCompatibilityLaunchStarted(gameKey);
          } else {
            pid = await launchAuthenticatedEpicGame(
              prepared.parameters,
              effectiveLaunchOptions
            );
            recordManagedEpicProcess(prepared.session, pid);
          }
        } catch (error) {
          await cancelManagedEpicLaunch(prepared.session);
          throw error;
        }
        launchedGamePids.set(gameKey, pid);
        return pid;
      } catch (error) {
        if (error instanceof ManagedEpicLaunchBlockedError) return null;
        WindowManager.closeGameLauncherWindow();
        // Auth or save preparation failures must never fall through to a raw launch.
        throw error;
      }
    });
  }

  if (
    !(await runHydraPreLaunchSync(
      compatibilityContext?.winePrefixPath ?? undefined
    ))
  )
    return null;

  // Run preflight check for common redistributables (Windows only)
  // Wrapped in try/catch to ensure game launch is never blocked
  await runCommonRedistPreflight(shop, objectId);

  const emulatorAchievementSeed = updatedGame
    ? seedEmulatorAchievementLists(
        updatedGame,
        AbortSignal.timeout(EMULATOR_ACHIEVEMENT_SEED_TIMEOUT_IN_MS)
      )
    : Promise.resolve();

  if (updatedGame) {
    void runAchievementMetadataExport(gameKey, updatedGame);
  }

  // The seed must not hold up the launch for longer than its timeout.
  await Promise.all([
    new Promise((resolve) => setTimeout(resolve, LAUNCH_DELAY_IN_MS)),
    Promise.race([
      emulatorAchievementSeed,
      new Promise((resolve) =>
        setTimeout(resolve, EMULATOR_ACHIEVEMENT_SEED_TIMEOUT_IN_MS)
      ),
    ]),
  ]);

  if (steamProtocolLaunch) {
    if (
      effectiveLaunchOptions?.includes("%command%") ||
      useMangohud ||
      useGamemode
    ) {
      logger.warn(
        "Steam protocol launch delegates command wrappers to Steam settings",
        {
          objectId,
          hasCommandWrapper:
            effectiveLaunchOptions?.includes("%command%") === true,
          useMangohud,
          useGamemode,
        }
      );
    }

    const dispatchResult = await dispatchSteamProtocolLaunch(
      steamProtocolLaunch,
      (url) => shell.openExternal(url),
      async (compatibilityPrefixPath) => {
        logger.warn("Falling back from Steam protocol launch", {
          objectId,
          executablePath: parsedPath,
          compatibilityPrefixPath,
        });

        return launchResolvedGame(
          gameKey,
          shop,
          objectId,
          parsedPath,
          compatibilityContext,
          effectiveLaunchOptions,
          useMangohud,
          useGamemode,
          shortcut
        );
      }
    );

    if (dispatchResult.method === "steam") {
      if (steamCompatibilityPrefixPath) {
        PowerSaveBlockerManager.markCompatibilityLaunchStarted(gameKey);
      }
      logger.info("Launched game through Steam protocol", {
        objectId,
        executablePath: parsedPath,
      });
      return null;
    }

    logger.error("Failed to launch game through Steam protocol", {
      objectId,
      executablePath: parsedPath,
      error: dispatchResult.error,
    });
    return dispatchResult.value;
  }

  return launchResolvedGame(
    gameKey,
    shop,
    objectId,
    parsedPath,
    compatibilityContext,
    effectiveLaunchOptions,
    useMangohud,
    useGamemode,
    shortcut
  );
};

const hasLaunchableExecutable = (executablePath: string) => {
  if (!executablePath || !fs.existsSync(executablePath)) return false;

  try {
    return fs.existsSync(parseExecutablePath(executablePath));
  } catch {
    return false;
  }
};

export const launchGame = async (options: LaunchGameOptions) => {
  if (!hasLaunchableExecutable(options.executablePath)) {
    logger.warn("Game executable not found", {
      shop: options.shop,
      objectId: options.objectId,
      executablePath: options.executablePath,
    });
    WindowManager.sendToAppWindows(
      "on-game-executable-not-found",
      options.shop,
      options.objectId
    );
    void gamesSublevel
      .get(levelKeys.game(options.shop, options.objectId))
      .then((game) => game && refreshExecutableStatus(game))
      .then((changed) => {
        if (changed)
          WindowManager.sendToAppWindows("on-library-batch-complete");
      });

    if (options.shop === "steam") {
      void import(
        "@main/services/steam-integration/link-imported-steam-executables"
      )
        .then(({ refreshSteamGameExecutable }) =>
          refreshSteamGameExecutable(options.objectId)
        )
        .then((changed) => {
          if (changed) {
            WindowManager.sendToAppWindows("on-library-batch-complete");
          }
        });
    }

    return null;
  }

  // The drive may be back since the game was marked.
  void gamesSublevel
    .get(levelKeys.game(options.shop, options.objectId))
    .then((game) => game?.executableStatus && refreshExecutableStatus(game))
    .then((changed) => {
      if (changed) WindowManager.sendToAppWindows("on-library-batch-complete");
    });

  return runWithCloudSaveLaunchGate(options.objectId, options.shop, () =>
    launchGameWithCloudSaveChecks(options)
  );
};
