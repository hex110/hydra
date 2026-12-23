import fs from "node:fs";
import path from "node:path";

import { IGNORED_SEARCH_DIRS } from "../achievements/game-directory.js";
import { readPeFile, toSdkVersion, type PeMachine } from "./pe-file.js";

/**
 * What a GOG build ships for its achievements, found in the game folder: the
 * Galaxy SDK (`Galaxy64.dll`, `Galaxy.dll`), or GOG's Steam wrapper, a
 * `steam_api(64).dll` that turns Steam API calls into Galaxy ones.
 */
export const GOG_GALAXY_PRODUCT_NAME = "GOG Galaxy";
export const GOG_STEAM_WRAPPER_PRODUCT_NAME = "GOG Galaxy Steam Wrapper";
export const UNIVERSE_LAN_PRODUCT_NAME = "UniverseLAN Client";
export const GOLDBERG_PRODUCT_NAME = "GSE Client API";

export const BACKUP_SUFFIX = ".hydra-original";
export const MARKER_SUFFIX = ".hydra-gog-achievements.json";
export const UNIVERSE_LAN_BOOT_FILE_NAME = "UniverseLAN.ini";

const GALAXY_DLL_NAMES = new Set(["galaxy64.dll", "galaxy.dll"]);
const STEAM_API_DLL_NAMES = new Set(["steam_api64.dll", "steam_api.dll"]);
const GOG_INFO_FILE_PATTERN = /^goggame-.+\.info$/i;
const GOG_GAME_ID_PATTERN = /^\d+$/;
const MAX_GOG_INFO_FILE_SIZE = 1024 * 1024;
const MAX_SEARCH_DEPTH = 8;
const MAX_DIRECTORIES_VISITED = 4000;

export type GogComponentKind = "galaxy" | "steam_wrapper";

export interface GogComponent {
  kind: GogComponentKind;
  filePath: string;
  architecture: PeMachine;
  /** What is in place now. */
  productName: string | null;
  /**
   * The original file: the DLL itself, or Hydra's backup of it once Hydra
   * replaced it.
   */
  originalPath: string;
  originalProductName: string | null;
  /** Galaxy SDK version ("1.148.3"), or the wrapper's version. */
  originalVersion: string | null;
  /** Hydra replaced the file and kept the original as its backup. */
  replacedByHydra: boolean;
}

export interface GogGameFiles {
  searchRoot: string;
  /** The folder has GOG's `goggame-*.info` files. */
  isGogBuild: boolean;
  components: GogComponent[];
  /** UniverseLAN's game id per Galaxy DLL folder, from `goggame-*.info`. */
  rootGameIds: string[];
  /** The folders those `goggame-*.info` files are in. */
  infoDirectories: string[];
  /** A `UniverseLAN.ini` the user put in the game folder themselves. */
  userUniverseLanSetup: string | null;
  /**
   * A Microsoft C++ runtime the game ships next to its executable or the
   * Galaxy SDK that is too old for UniverseLAN (see OLD_CPP_RUNTIME_BELOW).
   */
  oldCppRuntime: { filePath: string; version: string } | null;
}

/**
 * UniverseLAN is built with Visual Studio 2022 17.10 or newer, whose
 * std::mutex needs msvcp140.dll 14.40 or newer: with an older one loaded,
 * it crashes on the first lock (Battle Brothers ships 14.0.23506).
 */
export const OLD_CPP_RUNTIME_BELOW = [14, 40];
const CPP_RUNTIME_DLL = "msvcp140.dll";

const isOlderThan = (version: string, threshold: number[]) => {
  const parts = version.split(".").map(Number);
  for (let index = 0; index < threshold.length; index++) {
    const difference = (parts[index] ?? 0) - threshold[index];
    if (difference) return difference < 0;
  }
  return false;
};

const findOldCppRuntime = async (directories: string[]) => {
  for (const directory of directories) {
    const entry = ((await readDirectory(directory)) ?? []).find(
      (item) => item.isFile() && item.name.toLowerCase() === CPP_RUNTIME_DLL
    );
    if (!entry) continue;
    const filePath = path.join(directory, entry.name);
    try {
      const { fileVersion } = readPeFile(await fs.promises.readFile(filePath));
      if (fileVersion && isOlderThan(fileVersion, OLD_CPP_RUNTIME_BELOW))
        return { filePath, version: fileVersion };
    } catch {
      // Unreadable: not judged.
    }
  }
  return null;
};

const readDirectory = async (directory: string) => {
  try {
    return await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return null;
  }
};

const isFile = async (filePath: string) => {
  try {
    return (await fs.promises.stat(filePath)).isFile();
  } catch {
    return false;
  }
};

const toGogGameId = (value: unknown) => {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
    return String(value);
  if (typeof value === "string" && GOG_GAME_ID_PATTERN.test(value.trim()))
    return value.trim();
  return null;
};

/** `rootGameId`, falling back to `gameId`, as UniverseLAN reads it. */
export const readGogInfoRootGameId = async (filePath: string) => {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || stat.size > MAX_GOG_INFO_FILE_SIZE) return null;
    const info = JSON.parse(await fs.promises.readFile(filePath, "utf-8"));
    return toGogGameId(info?.rootGameId) ?? toGogGameId(info?.gameId);
  } catch {
    return null;
  }
};

/** A game or DLC installed by GOG, from its `goggame-<id>.info`. */
export interface GogProduct {
  gameId: string;
  /** The base game's id; the same as `gameId` for the base game itself. */
  rootGameId: string;
  name: string | null;
  buildId: string | null;
}

export const readGogProducts = async (
  directory: string
): Promise<GogProduct[]> => {
  const products: GogProduct[] = [];
  for (const entry of (await readDirectory(directory)) ?? []) {
    if (!entry.isFile() || !GOG_INFO_FILE_PATTERN.test(entry.name)) continue;
    try {
      const filePath = path.join(directory, entry.name);
      if ((await fs.promises.stat(filePath)).size > MAX_GOG_INFO_FILE_SIZE)
        continue;
      const info = JSON.parse(await fs.promises.readFile(filePath, "utf-8"));
      const gameId = toGogGameId(info?.gameId);
      const rootGameId = toGogGameId(info?.rootGameId);
      if (!gameId || !rootGameId) continue;
      products.push({
        gameId,
        rootGameId,
        name: typeof info.name === "string" ? info.name.trim() : null,
        buildId: toGogGameId(info.buildId),
      });
    } catch {
      // Not a readable info file.
    }
  }
  return products;
};

/** DLC installed with the game: info files whose game is not the root. */
export const findGogDlcIds = async (directories: string[]) => {
  const products = (await Promise.all(directories.map(readGogProducts))).flat();
  const ids = new Set(
    products
      .filter(({ gameId, rootGameId }) => gameId !== rootGameId)
      .map(({ gameId }) => gameId)
  );
  return [...ids].sort((a, b) => a.localeCompare(b));
};

export const findGogRootGameIds = async (directories: string[]) => {
  const ids = new Set<string>();
  await Promise.all(
    directories.map(async (directory) => {
      for (const entry of (await readDirectory(directory)) ?? []) {
        if (!entry.isFile() || !GOG_INFO_FILE_PATTERN.test(entry.name))
          continue;
        const id = await readGogInfoRootGameId(
          path.join(directory, entry.name)
        );
        if (id) ids.add(id);
      }
    })
  );
  return [...ids].sort((a, b) => a.localeCompare(b));
};

const hasGogInfoFile = async (directory: string) =>
  ((await readDirectory(directory)) ?? []).some(
    (entry) => entry.isFile() && GOG_INFO_FILE_PATTERN.test(entry.name)
  );

/**
 * UniverseLAN walks up from its DLL's folder to the first folder with
 * `goggame-*.info` files and keeps its data under that game's id.
 */
export const findInfoDirectoryAbove = async (
  directory: string,
  searchRoot: string
) => {
  let current = directory;
  for (;;) {
    if (await hasGogInfoFile(current)) return current;
    const parent = path.dirname(current);
    const relative = path.relative(searchRoot, parent);
    if (parent === current || relative.startsWith("..")) return null;
    current = parent;
  }
};

const findComponentFiles = async (searchRoot: string) => {
  const found: { filePath: string; kind: GogComponentKind }[] = [];
  let level = [searchRoot];
  let visited = 0;

  for (let depth = 0; depth <= MAX_SEARCH_DEPTH && level.length; depth++) {
    const next: string[] = [];
    for (const directory of level) {
      if (visited++ >= MAX_DIRECTORIES_VISITED) return found;
      for (const entry of (await readDirectory(directory)) ?? []) {
        const name = entry.name.toLowerCase();
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (!IGNORED_SEARCH_DIRS.has(name)) next.push(entryPath);
          continue;
        }
        if (!entry.isFile()) continue;
        if (GALAXY_DLL_NAMES.has(name))
          found.push({ filePath: entryPath, kind: "galaxy" });
        else if (STEAM_API_DLL_NAMES.has(name))
          found.push({ filePath: entryPath, kind: "steam_wrapper" });
      }
    }
    level = next;
  }
  return found;
};

const readProductInfo = async (filePath: string) => {
  try {
    const info = readPeFile(await fs.promises.readFile(filePath));
    return {
      architecture: info.machine,
      productName: info.productName,
      version: toSdkVersion(info.fileVersion),
    };
  } catch {
    return null;
  }
};

const inspectComponent = async (
  filePath: string,
  kind: GogComponentKind
): Promise<GogComponent | null> => {
  const current = await readProductInfo(filePath);
  if (!current) return null;

  const backupPath = `${filePath}${BACKUP_SUFFIX}`;
  const replacedByHydra =
    (await isFile(`${filePath}${MARKER_SUFFIX}`)) && (await isFile(backupPath));
  const original = replacedByHydra
    ? await readProductInfo(backupPath)
    : current;

  const originalProductName = original?.productName ?? null;
  // Only GOG's own steam_api is of interest; Steam's and emulators' are not.
  if (
    kind === "steam_wrapper" &&
    originalProductName !== GOG_STEAM_WRAPPER_PRODUCT_NAME
  ) {
    return null;
  }

  return {
    kind,
    filePath,
    architecture: current.architecture,
    productName: current.productName,
    originalPath: replacedByHydra ? backupPath : filePath,
    originalProductName,
    originalVersion: original?.version ?? null,
    replacedByHydra,
  };
};

export const scanGogGameFiles = async (
  searchRoot: string,
  extraDirectories: string[] = []
): Promise<GogGameFiles> => {
  const files = await findComponentFiles(searchRoot);
  const components = (
    await Promise.all(
      files.map(({ filePath, kind }) => inspectComponent(filePath, kind))
    )
  )
    .filter((component): component is GogComponent => component !== null)
    .sort((a, b) => a.filePath.localeCompare(b.filePath));

  const galaxyDirectories = [
    ...new Set(
      components
        .filter((component) => component.kind === "galaxy")
        .map((component) => path.dirname(component.filePath))
    ),
  ];
  const infoDirectories = [
    ...new Set(
      (
        await Promise.all(
          galaxyDirectories.map((directory) =>
            findInfoDirectoryAbove(directory, searchRoot)
          )
        )
      ).filter((directory): directory is string => directory !== null)
    ),
  ];

  // UniverseLAN prefers a UniverseLAN.ini in the working, DLL or exe folder.
  let userUniverseLanSetup: string | null = null;
  for (const directory of new Set([
    searchRoot,
    ...galaxyDirectories,
    ...extraDirectories,
  ])) {
    const bootFile = path.join(directory, UNIVERSE_LAN_BOOT_FILE_NAME);
    if (await isFile(bootFile)) {
      userUniverseLanSetup = bootFile;
      break;
    }
  }

  return {
    searchRoot,
    isGogBuild:
      (await hasGogInfoFile(searchRoot)) ||
      (await Promise.all(extraDirectories.map(hasGogInfoFile))).some(Boolean),
    components,
    rootGameIds: await findGogRootGameIds(infoDirectories),
    infoDirectories,
    userUniverseLanSetup,
    // Windows looks in the executable's folder first; Unity also loads
    // plugins with their own folder first.
    oldCppRuntime: await findOldCppRuntime([
      ...new Set([...extraDirectories, ...galaxyDirectories]),
    ]),
  };
};
