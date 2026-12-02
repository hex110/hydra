import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { logsPath } from "@main/constants";
import { achievementsLogger } from "@main/services/logger";
import { NativeAddon } from "@main/services/native-addon";
import { Umu, type UmuStatus } from "@main/services/umu";
import { Wine } from "@main/services/wine";

import { getGogAchievementsPath } from "./gog-achievements-assets";
import { buildBootFile, buildServerConfig } from "./universe-lan-config";
import type { ServerHandle } from "./universe-lan-server";

/**
 * Starts UniverseLAN's server, `UniverseLANServer64.exe`.
 *
 * On Linux it runs through umu in a Wine prefix of its own, not the game's:
 * umu starts everything with Proton's `waitforexitandrun`, which waits for
 * the prefix's wineserver to exit, so a server started first in the game's
 * prefix would hold the game back until the server ended, and one started
 * after the game would miss the sign-in the game makes as it starts. The
 * server only needs the loopback network, which every prefix shares.
 *
 * The server is a console program, and under umu a write to its console
 * blocks until something reads it, so its output goes to a file through
 * `cmd /c … > server.log`. That file is also the server's log.
 */
const SERVER_EXECUTABLE = "UniverseLANServer64.exe";
const SERVER_LOG = "server.log";
const LISTENING_LINE = "Listening...";
const READY_TIMEOUT_IN_MS = 30_000;
const READY_POLL_IN_MS = 500;
const SERVER_GAME_ID = "universelan";

export interface StartedServer {
  handle: ServerHandle;
  logPath: string;
  ready: boolean;
}

const getServerPrefixPath = () =>
  path.join(getGogAchievementsPath(), "server-prefix");
const getServerPrefixStatePath = () =>
  path.join(getGogAchievementsPath(), "server-prefix.json");

const delay = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const waitUntilListening = async (logPath: string, child: ChildProcess) => {
  const deadline = Date.now() + READY_TIMEOUT_IN_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    const text = await fs.promises.readFile(logPath, "utf-8").catch(() => "");
    if (text.includes(LISTENING_LINE)) return true;
    await delay(READY_POLL_IN_MS);
  }
  return false;
};

/** The server's own configuration, written next to its executable. */
const writeServerFiles = async (
  packagePath: string,
  serverDirectory: string,
  authenticationKey: string
) => {
  await fs.promises.mkdir(path.join(serverDirectory, "UniverseLANServerData"), {
    recursive: true,
  });
  if (serverDirectory !== packagePath) {
    for (const file of ["UniverseLANServer.exe", SERVER_EXECUTABLE]) {
      await fs.promises.copyFile(
        path.join(packagePath, file),
        path.join(serverDirectory, file)
      );
    }
  }
  const bootTemplate = await fs.promises.readFile(
    path.join(packagePath, "UniverseLAN.ini"),
    "utf-8"
  );
  await fs.promises.writeFile(
    path.join(serverDirectory, "UniverseLAN.ini"),
    buildBootFile(bootTemplate, authenticationKey)
  );
  const serverTemplate = await fs.promises.readFile(
    path.join(packagePath, "UniverseLANServerData", "Config.ini"),
    "utf-8"
  );
  await fs.promises.writeFile(
    path.join(serverDirectory, "UniverseLANServerData", "Config.ini"),
    buildServerConfig(serverTemplate)
  );
};

const isAlive = (child: ChildProcess) =>
  child.exitCode === null && child.signalCode === null;

/** Every process left in the server's prefix, the server included. */
const killServerPrefixProcesses = async (serverPrefixPath: string) => {
  const processes = await NativeAddon.listProcesses().catch(() => []);
  for (const entry of processes) {
    const prefix =
      entry.environ?.STEAM_COMPAT_DATA_PATH ?? entry.environ?.WINEPREFIX;
    if (prefix !== serverPrefixPath) continue;
    try {
      process.kill(entry.pid, "SIGKILL");
    } catch {
      // Gone already.
    }
  }
};

/**
 * The Proton build the server prefix was made with, while it is installed,
 * so the prefix is not switched between builds; else the game's.
 */
const chooseServerProton = async (gameProtonPath: string | null) => {
  const state = await fs.promises
    .readFile(getServerPrefixStatePath(), "utf-8")
    .then((text) => JSON.parse(text) as { protonPath: string | null })
    .catch(() => null);
  if (state && Wine.validatePrefix(getServerPrefixPath())) {
    if (state.protonPath === null || fs.existsSync(state.protonPath))
      return state.protonPath;
  }
  return gameProtonPath;
};

const startOnLinux = async (
  packagePath: string,
  packageName: string,
  authenticationKey: string,
  gameProtonPath: string | null,
  onStatus?: (status: UmuStatus) => void
): Promise<StartedServer> => {
  const serverPrefixPath = getServerPrefixPath();
  const protonPath = await chooseServerProton(gameProtonPath);

  if (!Wine.validatePrefix(serverPrefixPath)) {
    await Umu.preparePrefix({
      winePrefixPath: serverPrefixPath,
      protonPath,
      gameId: SERVER_GAME_ID,
      onStatus,
    });
  }
  await fs.promises.writeFile(
    getServerPrefixStatePath(),
    JSON.stringify({ protonPath })
  );

  // A path without spaces inside the prefix, so cmd needs no quoting.
  const windowsDirectory = `C:\\UniverseLAN\\${packageName}`;
  const serverDirectory = path.join(
    serverPrefixPath,
    "drive_c",
    "UniverseLAN",
    packageName
  );
  await writeServerFiles(packagePath, serverDirectory, authenticationKey);
  const logPath = path.join(serverDirectory, SERVER_LOG);
  await fs.promises.rm(logPath, { force: true });
  await killServerPrefixProcesses(serverPrefixPath);

  const { command, args, env } = Umu.buildLaunchCommand(
    "cmd.exe",
    [
      "/c",
      `${windowsDirectory}\\${SERVER_EXECUTABLE} > ${windowsDirectory}\\${SERVER_LOG} 2>&1`,
    ],
    { winePrefixPath: serverPrefixPath, protonPath, gameId: SERVER_GAME_ID }
  );
  const umuLogPath = path.join(logsPath, "universelan-server.log");
  await fs.promises.mkdir(logsPath, { recursive: true });
  const umuLog = fs.openSync(umuLogPath, "a");
  let child: ChildProcess;
  try {
    child = spawn(command, args, {
      detached: true,
      stdio: ["ignore", umuLog, umuLog],
      cwd: serverDirectory,
      env: { ...process.env, ...env },
    });
  } finally {
    fs.closeSync(umuLog);
  }
  child.once("error", (error) =>
    achievementsLogger.error("UniverseLAN server failed to start", error)
  );
  child.unref();

  const ready = await waitUntilListening(logPath, child);
  return {
    logPath,
    ready,
    handle: {
      isAlive: () => isAlive(child),
      stop: async () => {
        if (child.pid && isAlive(child)) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // Gone already.
          }
        }
        await killServerPrefixProcesses(serverPrefixPath);
      },
    },
  };
};

const startOnWindows = async (
  packagePath: string,
  authenticationKey: string
): Promise<StartedServer> => {
  await writeServerFiles(packagePath, packagePath, authenticationKey);
  const logPath = path.join(packagePath, SERVER_LOG);
  const log = fs.openSync(logPath, "w");
  let child: ChildProcess;
  try {
    child = spawn(path.join(packagePath, SERVER_EXECUTABLE), [], {
      cwd: packagePath,
      windowsHide: true,
      stdio: ["ignore", log, log],
    });
  } finally {
    fs.closeSync(log);
  }
  child.once("error", (error) =>
    achievementsLogger.error("UniverseLAN server failed to start", error)
  );

  const ready = await waitUntilListening(logPath, child);
  return {
    logPath,
    ready,
    handle: {
      isAlive: () => isAlive(child),
      stop: async () => {
        if (isAlive(child)) child.kill();
      },
    },
  };
};

export const startUniverseLanServer = (options: {
  packagePath: string;
  packageName: string;
  authenticationKey: string;
  protonPath: string | null;
  onStatus?: (status: UmuStatus) => void;
}) =>
  process.platform === "win32"
    ? startOnWindows(options.packagePath, options.authenticationKey)
    : startOnLinux(
        options.packagePath,
        options.packageName,
        options.authenticationKey,
        options.protonPath,
        options.onStatus
      );
