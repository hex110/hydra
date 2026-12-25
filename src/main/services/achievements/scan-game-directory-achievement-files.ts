import path from "node:path";

import type { AchievementFile } from "@types";
import { Cracker } from "../../../shared/constants.js";

import {
  ACHIEVEMENTS_FILE_NAME,
  collectEmulatorDirectories,
  isFile,
  readDirectorySafe,
} from "./game-directory.js";
import { findSteamSettingsDirectories } from "./metadata-export/find-steam-settings-directories.js";
import { findGoldbergSaveFolderNames } from "./goldberg-save-folder.js";
import { scanObjectIdFolder } from "./scan-nested-achievement-files.js";
import { findGogRootGameIds } from "../gog-achievements/gog-game-files.js";
import {
  UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME,
  UNIVERSE_LAN_DATA_DIR_NAME,
  getUniverseLanAchievementPaths,
} from "./universe-lan-locations.js";

const OBJECT_ID_DIR_PATTERN = /^\d+$/;

const ANY_PROFILE_DIR = "*";

const RELATIVE_FILE_LOCATIONS: { type: Cracker; segments: string[] }[] = [
  { type: Cracker.userstats, segments: ["SteamData", "user_stats.ini"] },
  {
    type: Cracker._3dm,
    segments: ["3DMGAME", ANY_PROFILE_DIR, "stats", "achievements.ini"],
  },
  {
    type: Cracker.ali213,
    segments: ["Profile", ANY_PROFILE_DIR, "Stats", "Achievements.Bin"],
  },
  {
    type: Cracker.universeLan,
    segments: [UNIVERSE_LAN_DATA_DIR_NAME, UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME],
  },
];

export interface GameDirectoryLocations {
  bases: string[];
  steamSettingsDirectories: string[];
  /** GOG game ids UniverseLAN keeps its data under, from goggame-*.info. */
  gogRootGameIds: string[];
  /** Folders under `%APPDATA%` the game's Goldberg config saves to. */
  goldbergSaveFolderNames: string[];
}

/** Where to look for the game's saves in a custom Goldberg folder. */
export interface GoldbergSaveScope {
  appDataPath: string;
  objectIds: string[];
}

export const EMPTY_GAME_DIRECTORY_LOCATIONS: GameDirectoryLocations = {
  bases: [],
  steamSettingsDirectories: [],
  gogRootGameIds: [],
  goldbergSaveFolderNames: [],
};

export const resolveGameDirectoryLocations = async (
  executablePath: string
): Promise<GameDirectoryLocations> => {
  if (!executablePath) return EMPTY_GAME_DIRECTORY_LOCATIONS;

  const [bases, steamSettingsDirectories] = await Promise.all([
    collectEmulatorDirectories(executablePath),
    findSteamSettingsDirectories(executablePath),
  ]);

  return {
    bases,
    steamSettingsDirectories,
    gogRootGameIds: await findGogRootGameIds(bases),
    goldbergSaveFolderNames: await findGoldbergSaveFolderNames(
      steamSettingsDirectories
    ),
  };
};

const resolveCandidatePaths = async (base: string, segments: string[]) => {
  const profileIndex = segments.indexOf(ANY_PROFILE_DIR);

  if (profileIndex === -1) return [path.join(base, ...segments)];

  const profilesDirectory = path.join(base, ...segments.slice(0, profileIndex));
  const remainingSegments = segments.slice(profileIndex + 1);

  const entries = await readDirectorySafe(profilesDirectory);

  return (entries ?? [])
    .filter((entry) => entry.isDirectory())
    .map((entry) =>
      path.join(profilesDirectory, entry.name, ...remainingSegments)
    );
};

const findRelativeFiles = async (bases: string[]) => {
  const achievementFiles: AchievementFile[] = [];

  await Promise.all(
    bases.flatMap((base) =>
      RELATIVE_FILE_LOCATIONS.map(async ({ type, segments }) => {
        const candidatePaths = await resolveCandidatePaths(base, segments);

        await Promise.all(
          candidatePaths.map(async (filePath) => {
            if (await isFile(filePath)) {
              achievementFiles.push({ type, filePath });
            }
          })
        );
      })
    )
  );

  return achievementFiles;
};

const findSteamSettingsFiles = async (steamSettingsDirectories: string[]) => {
  const achievementFiles: AchievementFile[] = [];

  await Promise.all(
    steamSettingsDirectories.map(async (steamSettingsDirectory) => {
      const entries = await readDirectorySafe(steamSettingsDirectory);

      for (const entry of entries ?? []) {
        if (!entry.isDirectory()) continue;
        if (!OBJECT_ID_DIR_PATTERN.test(entry.name)) continue;

        const filePath = path.join(
          steamSettingsDirectory,
          entry.name,
          ACHIEVEMENTS_FILE_NAME
        );

        if (await isFile(filePath)) {
          achievementFiles.push({ type: Cracker.goldberg, filePath });
        }
      }
    })
  );

  return achievementFiles;
};

const findUniverseLanFiles = async (
  localAppDataPaths: string[],
  gogRootGameIds: string[]
) => {
  const achievementFiles: AchievementFile[] = [];

  await Promise.all(
    getUniverseLanAchievementPaths(localAppDataPaths, gogRootGameIds).map(
      async (filePath) => {
        if (await isFile(filePath)) {
          achievementFiles.push({ type: Cracker.universeLan, filePath });
        }
      }
    )
  );

  return achievementFiles;
};

const findGoldbergSaveFolderFiles = async (
  folderNames: string[],
  { appDataPath, objectIds }: GoldbergSaveScope
): Promise<AchievementFile[]> => {
  const filePaths = await Promise.all(
    folderNames.flatMap((folderName) =>
      objectIds.map((objectId) =>
        scanObjectIdFolder(path.join(appDataPath, folderName, objectId))
      )
    )
  );

  return filePaths
    .flat()
    .map((filePath) => ({ type: Cracker.goldberg, filePath }));
};

/**
 * `localAppDataPaths` are where UniverseLAN keeps its per-game data: the
 * user's `%LOCALAPPDATA%`, or the one inside the game's Wine prefix.
 */
export const findAchievementFilesInLocations = async (
  {
    bases,
    steamSettingsDirectories,
    gogRootGameIds = [],
    goldbergSaveFolderNames = [],
  }: GameDirectoryLocations,
  localAppDataPaths: string[] = [],
  goldbergSaveScope?: GoldbergSaveScope
): Promise<AchievementFile[]> => {
  if (!bases.length && !steamSettingsDirectories.length) return [];

  const files = await Promise.all([
    findRelativeFiles(bases),
    findSteamSettingsFiles(steamSettingsDirectories),
    findUniverseLanFiles(localAppDataPaths, gogRootGameIds),
    goldbergSaveScope
      ? findGoldbergSaveFolderFiles(goldbergSaveFolderNames, goldbergSaveScope)
      : [],
  ]);

  return files.flat();
};
