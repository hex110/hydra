import fs from "node:fs";
import path from "node:path";

import { getWinePrefixUserProfile } from "../wine-prefix.js";

/**
 * UniverseLAN (a stand-in for GOG's Galaxy SDK) keeps a game's data under
 * `%LOCALAPPDATA%\UniverseLAN\<rootGameId>\UniverseLANData`, where the id is
 * read from the game's `goggame-*.info` files. A setup with `UniverseLAN.ini`
 * in the game folder keeps it in `<game folder>\UniverseLANData` instead.
 */
export const UNIVERSE_LAN_DIR_NAME = "UniverseLAN";
export const UNIVERSE_LAN_DATA_DIR_NAME = "UniverseLANData";
export const UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME = "Achievements.ini";

const PROTON_USER_NAME = "steamuser";

const localAppData = (profilePath: string) =>
  path.join(profilePath, "AppData", "Local");

const exists = (target: string) => {
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
};

const PREFIX_PATHS_TTL_IN_MS = 5 * 60_000;
const prefixPathsCache = new Map<string, { at: number; paths: string[] }>();

const resolvePrefixLocalAppDataPaths = (
  winePrefixPath: string,
  hostUserName: string
) => {
  const profile = getWinePrefixUserProfile(winePrefixPath);
  if (profile) return [localAppData(profile.path)];

  const usersPath = path.join(winePrefixPath, "drive_c", "users");
  return [PROTON_USER_NAME, hostUserName]
    .filter(Boolean)
    .map((name) => localAppData(path.join(usersPath, name)))
    .filter(exists);
};

/**
 * `AppData\Local` of a Wine prefix's user: the profile its `user.reg` names
 * (Proton's `steamuser`), else the Proton or host user name that exists.
 * Kept for a few minutes, since the watcher asks on every tick.
 */
export const getPrefixLocalAppDataPaths = (
  winePrefixPath: string,
  hostUserName: string,
  now = Date.now()
) => {
  const cached = prefixPathsCache.get(winePrefixPath);
  if (cached && now - cached.at < PREFIX_PATHS_TTL_IN_MS && cached.paths.length)
    return cached.paths;

  const paths = resolvePrefixLocalAppDataPaths(winePrefixPath, hostUserName);
  prefixPathsCache.set(winePrefixPath, { at: now, paths });
  return paths;
};

export const getUniverseLanDataDirectory = (
  localAppDataPath: string,
  rootGameId: string
) =>
  path.join(
    localAppDataPath,
    UNIVERSE_LAN_DIR_NAME,
    rootGameId,
    UNIVERSE_LAN_DATA_DIR_NAME
  );

export const getUniverseLanAchievementPaths = (
  localAppDataPaths: string[],
  rootGameIds: string[]
) =>
  localAppDataPaths.flatMap((localAppDataPath) =>
    rootGameIds.map((rootGameId) =>
      path.join(
        getUniverseLanDataDirectory(localAppDataPath, rootGameId),
        UNIVERSE_LAN_ACHIEVEMENTS_FILE_NAME
      )
    )
  );
