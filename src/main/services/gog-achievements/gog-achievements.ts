import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

import type { Game, GameGogAchievementsStatus } from "@types";
import { getCapabilityOverride } from "@shared";

import { parseExecutablePath } from "@main/events/helpers/parse-executable-path";
import { GameRuns } from "@main/services/game-runs/game-runs";
import { isGameRunning } from "@main/services/game-running-state";
import { achievementsLogger } from "@main/services/logger";
import { SystemPath } from "@main/services/system-path";
import { Umu, type UmuStatus } from "@main/services/umu";
import { Wine } from "@main/services/wine";

import {
  collectEmulatorDirectories,
  resolveGameSearchRoot,
} from "../achievements/game-directory";
import { generateAchievementMetadata } from "../achievements/metadata-export/generate-achievement-metadata";
import {
  UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME,
  UNIVERSE_LAN_DIR_NAME,
  getPrefixLocalAppDataPaths,
  getUniverseLanDataDirectory,
} from "../achievements/universe-lan-locations";
import {
  isSwapInPlace,
  readSwapMarker,
  recordCreatedDirectory,
  restoreDll,
  swapDll,
} from "./dll-swap";
import {
  GOLDBERG_PACKAGE_FILES,
  ensureGoldbergPackage,
  ensureUniverseLanPackage,
  getAuthenticationKey,
  getGoldbergRelease,
  getNeighbourVerdict,
  getUniverseLanBuilds,
  getUniverseLanPackageName,
} from "./gog-achievements-assets";
import {
  genuineGalaxyDlls,
  gogSteamWrappers,
  resolveGogAchievementsStatus,
  type GogAchievementsStatusDependencies,
} from "./gog-achievements-status";
import {
  GOG_GALAXY_PRODUCT_NAME,
  GOG_STEAM_WRAPPER_PRODUCT_NAME,
  findGogDlcIds,
  scanGogGameFiles,
  type GogComponent,
  type GogGameFiles,
} from "./gog-game-files";
import {
  readPeFile,
  readPeImports,
  toSdkVersion,
  type PeByteSource,
} from "./pe-file";
import { missingExports } from "./universe-lan-builds";
import {
  AUTHENTICATION_KEY_NAME,
  buildBootFile,
  buildClientConfig,
  buildDlcFile,
  readIniValue,
} from "./universe-lan-config";
import { UniverseLanServerManager } from "./universe-lan-server";
import { startUniverseLanServer } from "./universe-lan-server-process";

const METADATA_TIMEOUT_IN_MS = 10_000;
const CPP_RUNTIME_OVERRIDE = "WINEDLLOVERRIDES=msvcp140=b %command%";
const STEAM_SETTINGS_DIR_NAME = "steam_settings";

const serverManager = new UniverseLanServerManager();
/** The running server's output, for the runs of the games that use it. */
let serverLogPath: string | null = null;

const scanGameFiles = async (executablePath: string) =>
  scanGogGameFiles(await resolveGameSearchRoot(executablePath), [
    path.dirname(executablePath),
  ]);

const statusDependencies = (
  allowNetwork: boolean
): GogAchievementsStatusDependencies => ({
  getUniverseLanBuilds: () => getUniverseLanBuilds(allowNetwork),
  getNeighbourVerdict: (options) =>
    getNeighbourVerdict({ ...options, allowNetwork }),
  platform: process.platform,
  getGoldbergRelease: () => getGoldbergRelease(allowNetwork),
  readInstalled: async (component) => {
    const marker = await readSwapMarker(component.filePath);
    return marker ? { method: marker.tool, version: marker.version } : null;
  },
});

const getExecutablePath = (game: Game) =>
  game.executablePath ? parseExecutablePath(game.executablePath) : null;

const pathExists = (target: string) =>
  fs.promises.access(target).then(
    () => true,
    () => false
  );

const fileSource = async (filePath: string) => {
  const handle = await fs.promises.open(filePath, "r");
  const source: PeByteSource = {
    read: async (offset, length) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    },
  };
  return { source, close: () => handle.close() };
};

interface LaunchRecord {
  note(message: string): void;
  tool(name: string, version: string, detail: string): void;
  log(name: string, filePath: string): void;
}

const runRecord = (gameKey: string): LaunchRecord => ({
  note: (message) => {
    achievementsLogger.info(`[GOG achievements] ${gameKey}: ${message}`);
    GameRuns.note(gameKey, `GOG achievements: ${message}`);
  },
  tool: (name, version, detail) =>
    GameRuns.addTool(gameKey, { name, version, detail }),
  log: (name, filePath) =>
    GameRuns.addLogSource(gameKey, { name, path: filePath }),
});

const restoreHydraSwaps = async (files: GogGameFiles, record: LaunchRecord) => {
  for (const component of files.components) {
    if (!component.replacedByHydra) continue;
    const result = await restoreDll(component.filePath);
    record.note(
      result === "restored"
        ? `put the original ${component.filePath} back`
        : result === "replaced-by-game"
          ? `kept ${component.filePath}, which the game replaced, and dropped Hydra's backup`
          : `nothing to restore in ${component.filePath}`
    );
  }
};

/**
 * Makes sure Hydra's replacement is in place of one DLL: swaps a genuine
 * original, keeps a swap that is still there, and, when the game replaced
 * the DLL since, lets the game's file be and swaps that if it is genuine.
 */
const ensureSwapped = async ({
  component,
  replacementPath,
  expectedProductName,
  tool,
  version,
  record,
  check,
  sdkVersion,
}: {
  component: GogComponent;
  replacementPath: string;
  expectedProductName: string;
  tool: "universelan" | "goldberg";
  version: string;
  record: LaunchRecord;
  /** Problems that rule the swap out, checked before the first swap. */
  check: () => Promise<string | null>;
  /** The Galaxy SDK version the replacement is for, when it must match. */
  sdkVersion?: string;
}) => {
  const dllPath = component.filePath;
  if (component.replacedByHydra) {
    if (await isSwapInPlace(dllPath)) {
      const marker = await readSwapMarker(dllPath);
      if (marker?.version === version) return true;
      // A newer build: put the original back, then swap again below.
      await restoreDll(dllPath);
    } else if ((await restoreDll(dllPath)) === "replaced-by-game") {
      record.note(`the game replaced ${dllPath}; Hydra's backup was dropped`);
    }
  }

  const current = readPeFile(await fs.promises.readFile(dllPath));
  if (current.productName !== expectedProductName) {
    record.note(
      `${dllPath} is ${JSON.stringify(current.productName)}, not ${expectedProductName}; left alone`
    );
    return false;
  }
  // A game update may have brought another SDK version since the scan.
  if (sdkVersion && toSdkVersion(current.fileVersion) !== sdkVersion) {
    record.note(
      `${dllPath} is now Galaxy SDK ${toSdkVersion(current.fileVersion)}, not ${sdkVersion}; left alone until the next launch`
    );
    return false;
  }
  const problem = await check();
  if (problem) {
    record.note(`${dllPath} left alone: ${problem}`);
    return false;
  }
  await swapDll({
    dllPath,
    replacementPath,
    expectedProductName,
    tool,
    version,
  });
  record.note(
    `replaced ${dllPath} (original kept as ${path.basename(dllPath)}.hydra-original)`
  );
  return true;
};

/** `%LOCALAPPDATA%` as the game sees it: the real one, or its prefix's. */
const getGameLocalAppData = async (
  winePrefixPath: string | null,
  protonPath: string | null,
  gameId: string,
  onStatus?: (status: UmuStatus) => void
) => {
  if (process.platform === "win32") return process.env.LOCALAPPDATA ?? null;
  if (!winePrefixPath) return null;
  if (!Wine.validatePrefix(winePrefixPath)) {
    await Umu.preparePrefix({ winePrefixPath, protonPath, gameId, onStatus });
  }
  return (
    getPrefixLocalAppDataPaths(
      winePrefixPath,
      SystemPath.getPath("home").split("/").pop() ?? ""
    )[0] ?? null
  );
};

/**
 * The game's UniverseLAN files under `%LOCALAPPDATA%\UniverseLAN\<id>`: a
 * boot file with Hydra's key unless the user has one, a client config
 * without a console window, and the installed DLC. Returns the key the game
 * will use.
 */
const writeClientFiles = async ({
  localAppData,
  rootGameId,
  packagePath,
  hydraKey,
  dlcIds,
}: {
  localAppData: string;
  rootGameId: string;
  packagePath: string;
  hydraKey: string;
  dlcIds: string[];
}) => {
  const universeLanDirectory = path.join(localAppData, UNIVERSE_LAN_DIR_NAME);
  const gameBootFile = path.join(
    universeLanDirectory,
    rootGameId,
    "UniverseLAN.ini"
  );
  const sharedBootFile = path.join(universeLanDirectory, "UniverseLAN.ini");
  const bootTemplate = await fs.promises.readFile(
    path.join(packagePath, "UniverseLAN.ini"),
    "utf-8"
  );

  let key: string | null = null;
  for (const bootFile of [gameBootFile, sharedBootFile]) {
    const content = await fs.promises
      .readFile(bootFile, "utf-8")
      .catch(() => null);
    if (content === null) continue;
    key =
      readIniValue(content, AUTHENTICATION_KEY_NAME) ??
      readIniValue(bootTemplate, AUTHENTICATION_KEY_NAME);
    break;
  }
  if (key === null) {
    await fs.promises.mkdir(path.dirname(gameBootFile), { recursive: true });
    await fs.promises.writeFile(
      gameBootFile,
      buildBootFile(bootTemplate, hydraKey)
    );
    key = hydraKey;
  }

  const dataDirectory = getUniverseLanDataDirectory(localAppData, rootGameId);
  await fs.promises.mkdir(dataDirectory, { recursive: true });
  const configPath = path.join(dataDirectory, "Config.ini");
  if (!(await pathExists(configPath))) {
    const template = await fs.promises.readFile(
      path.join(packagePath, "UniverseLANData", "Config.ini"),
      "utf-8"
    );
    await fs.promises.writeFile(configPath, buildClientConfig(template));
  }
  if (dlcIds.length) {
    const dlcPath = path.join(dataDirectory, "DLC.ini");
    const existing = await fs.promises
      .readFile(dlcPath, "utf-8")
      .catch(() => null);
    await fs.promises.writeFile(dlcPath, buildDlcFile(existing, dlcIds));
  }
  return { key, dataDirectory };
};

const hashKey = (key: string) =>
  createHash("sha256").update(key).digest("hex").slice(0, 12);

interface LaunchContext {
  game: Game;
  gameKey: string;
  executablePath: string;
  winePrefixPath: string | null;
  protonPath: string | null;
  onStatus?: (status: UmuStatus) => void;
  record: LaunchRecord;
}

const applyUniverseLan = async (
  files: GogGameFiles,
  plan: Extract<
    NonNullable<GameGogAchievementsStatus["plan"]>,
    { method: "universelan" }
  >,
  context: LaunchContext
): Promise<string | null> => {
  const { record } = context;
  const build = (await getUniverseLanBuilds())?.get(plan.buildSdkVersion);
  if (!build) {
    record.note(`UniverseLAN ${plan.buildSdkVersion} is no longer listed`);
    return null;
  }
  const packagePath = await ensureUniverseLanPackage(build);
  const packageName = getUniverseLanPackageName(build);

  let swapped = 0;
  for (const dll of genuineGalaxyDlls(files)) {
    if (dll.originalVersion !== plan.sdkVersion) continue;
    const replacementPath = path.join(
      packagePath,
      dll.architecture === "x86" ? "Galaxy.dll" : "Galaxy64.dll"
    );
    const inPlace = await ensureSwapped({
      component: dll,
      replacementPath,
      expectedProductName: GOG_GALAXY_PRODUCT_NAME,
      tool: "universelan",
      version: packageName,
      record,
      sdkVersion: plan.sdkVersion,
      check: async () => {
        const missing = missingExports(
          readPeFile(await fs.promises.readFile(dll.filePath)).exports,
          readPeFile(await fs.promises.readFile(replacementPath)).exports
        );
        return missing.length
          ? `UniverseLAN ${build.sdkVersion} lacks ${missing.join(", ")}`
          : null;
      },
    });
    if (inPlace) swapped++;
  }
  if (!swapped) return null;

  // UniverseLAN crashes with the game's own old msvcp140.dll; Wine's runtime
  // stands in for it while UniverseLAN is in place.
  const launchOptions = plan.cppRuntime ? CPP_RUNTIME_OVERRIDE : null;
  if (plan.cppRuntime)
    record.note(
      `the game ships msvcp140.dll ${plan.cppRuntime}, too old for UniverseLAN; it runs with Wine's own (msvcp140=b)`
    );

  const localAppData = await getGameLocalAppData(
    context.winePrefixPath,
    context.protonPath,
    context.game.objectId,
    context.onStatus
  );
  if (!localAppData) {
    record.note(
      "found no LocalAppData folder for the game; the server was not started"
    );
    return launchOptions;
  }

  const hydraKey = await getAuthenticationKey();
  const dlcIds = await findGogDlcIds(files.infoDirectories);
  let serverKey: string | null = null;
  for (const rootGameId of files.rootGameIds) {
    const { key, dataDirectory } = await writeClientFiles({
      localAppData,
      rootGameId,
      packagePath,
      hydraKey,
      dlcIds,
    });
    serverKey ??= key;
    if (key !== serverKey)
      record.note(
        `game ${rootGameId} uses another UniverseLAN key and may not sign in`
      );
    record.note(
      `unlocks are saved to ${path.join(dataDirectory, UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME)}`
    );
  }
  if (!serverKey) {
    record.note(
      "found no goggame-*.info file, so there is no data folder; the server was not started"
    );
    return launchOptions;
  }

  const result = await serverManager.acquire(context.gameKey, {
    id: `${packageName}|${hashKey(serverKey)}`,
    start: async () => {
      const started = await startUniverseLanServer({
        packagePath,
        packageName,
        authenticationKey: serverKey!,
        protonPath: context.protonPath,
        onStatus: context.onStatus,
      });
      serverLogPath = started.logPath;
      if (!started.ready)
        record.note(
          "the UniverseLAN server did not report it was listening within 30 seconds"
        );
      return started.handle;
    },
  });
  if (result === "busy") {
    record.note(
      "another running game uses a different UniverseLAN server, so this game's achievements are not saved this time"
    );
    return launchOptions;
  }
  if (serverLogPath) record.log("universelan-server.log", serverLogPath);

  record.tool(
    "UniverseLAN",
    `build ${build.build}`,
    plan.buildSdkVersion === plan.sdkVersion
      ? `for Galaxy SDK ${plan.sdkVersion}, server ${result}`
      : `${plan.buildSdkVersion} build for Galaxy SDK ${plan.sdkVersion}, server ${result}`
  );
  return launchOptions;
};

/** Every .exe that might load the DLL: the game's and those in its binaries. */
const findExecutables = async (executablePath: string) => {
  const executables = new Set<string>([executablePath]);
  for (const directory of await collectEmulatorDirectories(executablePath)) {
    const entries = await fs.promises
      .readdir(directory, { withFileTypes: true })
      .catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".exe"))
        executables.add(path.join(directory, entry.name));
    }
  }
  return [...executables];
};

const applyGoldberg = async (
  files: GogGameFiles,
  plan: Extract<
    NonNullable<GameGogAchievementsStatus["plan"]>,
    { method: "goldberg" }
  >,
  context: LaunchContext
) => {
  const { record, game } = context;
  const release = await getGoldbergRelease();
  if (!release || release.tag !== plan.release) {
    record.note(`gbe_fork ${plan.release} is no longer listed`);
    return;
  }
  const packagePath = await ensureGoldbergPackage(release);
  const executables = await findExecutables(context.executablePath);

  let swapped = 0;
  const steamSettingsDirectories: string[] = [];
  for (const wrapper of gogSteamWrappers(files)) {
    const dllName = path.basename(wrapper.filePath);
    const replacementPath = path.join(
      packagePath,
      wrapper.architecture === "x86"
        ? GOLDBERG_PACKAGE_FILES.x86
        : GOLDBERG_PACKAGE_FILES.x64
    );
    const inPlace = await ensureSwapped({
      component: wrapper,
      replacementPath,
      expectedProductName: GOG_STEAM_WRAPPER_PRODUCT_NAME,
      tool: "goldberg",
      version: release.tag,
      record,
      // The game's own executables must find every function they import.
      check: async () => {
        const available = readPeFile(
          await fs.promises.readFile(replacementPath)
        ).exports;
        for (const executable of executables) {
          const { source, close } = await fileSource(executable);
          try {
            const missing = missingExports(
              await readPeImports(source, dllName),
              available
            );
            if (missing.length)
              return `${path.basename(executable)} imports ${missing.join(", ")}, which Goldberg lacks`;
          } finally {
            await close();
          }
        }
        return null;
      },
    });
    if (!inPlace) continue;
    swapped++;

    const steamSettings = path.join(
      path.dirname(wrapper.filePath),
      STEAM_SETTINGS_DIR_NAME
    );
    if (!(await pathExists(steamSettings))) {
      await fs.promises.mkdir(steamSettings);
      await recordCreatedDirectory(wrapper.filePath, STEAM_SETTINGS_DIR_NAME);
    }
    steamSettingsDirectories.push(steamSettings);
    const appIdPath = path.join(steamSettings, "steam_appid.txt");
    if (!(await pathExists(appIdPath)))
      await fs.promises.writeFile(appIdPath, game.objectId);
  }
  if (!swapped) return;

  // Goldberg only unlocks achievements its achievements.json lists, so the
  // file has to exist before the game starts; the icons can follow.
  await Promise.race([
    generateAchievementMetadata(game).catch((error) =>
      achievementsLogger.warn("Could not write achievements.json", error)
    ),
    new Promise((resolve) => setTimeout(resolve, METADATA_TIMEOUT_IN_MS)),
  ]);
  for (const directory of steamSettingsDirectories) {
    if (!(await pathExists(path.join(directory, "achievements.json"))))
      record.note(
        `${path.join(directory, "achievements.json")} could not be written (the achievement list comes from Hydra's catalogue, which needs a signed-in account), so Goldberg has no achievements to unlock this time`
      );
  }

  record.tool(
    "Goldberg (gbe_fork)",
    release.tag,
    `in place of GOG's Steam wrapper ${plan.wrapperVersion ?? ""}`.trim()
  );
  record.note(
    `Goldberg saves unlocks to %APPDATA%\\GSE Saves\\${game.objectId}\\achievements.json${process.platform === "linux" ? " in the game's prefix" : ""}`
  );
};

const describeUnavailable = (
  unavailable: NonNullable<GameGogAchievementsStatus["unavailable"]>
) => {
  const params = unavailable.params ?? {};
  switch (unavailable.code) {
    case "no_sdk":
      return "this GOG build has no Galaxy SDK, so it reports no achievements";
    case "user_setup":
      return `the game folder has its own UniverseLAN setup (${params.file}); left alone`;
    case "unknown_dll":
      return `${params.file} is ${params.product}, not GOG's Galaxy SDK; left alone`;
    case "no_build":
      return `UniverseLAN has no build for Galaxy SDK ${params.sdkVersion}`;
    case "unsafe_fallback":
      return `UniverseLAN has no build for Galaxy SDK ${params.sdkVersion}, and its neighbours (${params.neighbours}) are not shown to be compatible`;
    case "not_checked":
      return `${params.tool}'s releases could not be listed`;
    case "old_runtime":
      return `${params.file} (${params.version}) is older than the C++ runtime UniverseLAN needs; left alone`;
  }
};

export const GogAchievements = {
  /** For the Tools tab: what the next launch would do, or why not. */
  async getStatus(game: Game): Promise<GameGogAchievementsStatus | null> {
    const executablePath = getExecutablePath(game);
    if (!executablePath) return null;
    return resolveGogAchievementsStatus(
      await scanGameFiles(executablePath),
      statusDependencies(true)
    );
  },

  /**
   * Right before a game starts: swaps in UniverseLAN or Goldberg and starts
   * UniverseLAN's server, or puts the originals back when it is set to Off.
   * Never throws, so it can never keep a game from starting.
   */
  async prepareForLaunch(options: {
    game: Game;
    gameKey: string;
    executablePath: string;
    winePrefixPath: string | null;
    protonPath: string | null;
    onStatus?: (status: UmuStatus) => void;
  }): Promise<{ launchOptions: string | null }> {
    const record = runRecord(options.gameKey);
    let launchOptions: string | null = null;
    try {
      const files = await scanGameFiles(options.executablePath);
      if (
        !files.isGogBuild &&
        !files.components.some((component) => component.replacedByHydra)
      )
        return { launchOptions };

      if (getCapabilityOverride(options.game, "gog_achievements") === false) {
        await restoreHydraSwaps(files, record);
        return { launchOptions };
      }

      const status = await resolveGogAchievementsStatus(
        files,
        statusDependencies(true)
      );
      if (!status) return { launchOptions };
      if (!status.plan) {
        if (status.unavailable)
          record.note(describeUnavailable(status.unavailable));
        // A swap from before still needs Wine's runtime in such a game.
        if (
          files.oldCppRuntime &&
          process.platform === "linux" &&
          status.installed?.method === "universelan"
        )
          launchOptions = CPP_RUNTIME_OVERRIDE;
        return { launchOptions };
      }

      const context: LaunchContext = { ...options, record };
      if (status.plan.method === "goldberg") {
        await applyGoldberg(files, status.plan, context);
      } else {
        launchOptions = await applyUniverseLan(files, status.plan, context);
      }
    } catch (error) {
      achievementsLogger.error("Could not set up GOG achievements", error);
      record.note(
        `setup failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    return { launchOptions };
  },

  /** Puts back every DLL Hydra replaced in the game, unless it is running. */
  async restore(game: Game) {
    const executablePath = getExecutablePath(game);
    if (!executablePath || isGameRunning(game.objectId, game.shop))
      return false;
    const files = await scanGameFiles(executablePath);
    for (const component of files.components) {
      if (component.replacedByHydra) await restoreDll(component.filePath);
    }
    return true;
  },

  releaseServer(gameKey: string) {
    return serverManager
      .release(gameKey)
      .catch((error) =>
        achievementsLogger.error("Could not stop the UniverseLAN server", error)
      );
  },

  stopAll() {
    return serverManager
      .stopAll()
      .catch((error) =>
        achievementsLogger.error("Could not stop the UniverseLAN server", error)
      );
  },
};

// The server lives as long as a game that uses it: a run ends when both the
// launcher and the game are gone, whichever way the game ended.
GameRuns.onFinished((gameKey) => {
  void GogAchievements.releaseServer(gameKey);
});
