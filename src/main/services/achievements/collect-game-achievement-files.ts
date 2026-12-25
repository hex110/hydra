import type { AchievementFile, Game } from "@types";

import { SystemPath } from "../system-path";
import { Wine } from "../wine";
import {
  findAchievementFileInSteamPath,
  findAchievementFiles,
  getAlternativeObjectIds,
  getEmulatorAppDataPath,
} from "./find-achievement-files";
import { findGameDirectoryAchievementFiles } from "./find-game-directory-achievement-files";
import { resolveGameExecutablePath } from "./resolve-game-executable-path";
import {
  findNestedAchievementFiles,
  type NestedAchievementFiles,
} from "./find-nested-achievement-files";
import { getPrefixLocalAppDataPaths } from "./universe-lan-locations";

interface CollectGameAchievementFilesOptions {
  includeSteamCache?: boolean;
  staticFilesByObjectId?: Map<string, AchievementFile[]>;
  nestedFilesByObjectId?: NestedAchievementFiles;
  awaitGameDirectoryLocations?: boolean;
}

const getEffectiveWinePrefixPath = (game: Game) =>
  Wine.getEffectivePrefixPath(game.winePrefixPath, game.objectId) ?? "";

/** Where UniverseLAN keeps its data for this game: `%LOCALAPPDATA%`. */
const getLocalAppDataPaths = (game: Game) => {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA ? [process.env.LOCALAPPDATA] : [];
  }

  const winePrefixPath = getEffectiveWinePrefixPath(game);
  if (!winePrefixPath) return [];

  return getPrefixLocalAppDataPaths(
    winePrefixPath,
    SystemPath.getPath("home").split("/").pop() ?? ""
  );
};

const dedupeAchievementFiles = (achievementFiles: AchievementFile[]) => {
  const filesByKey = new Map<string, AchievementFile>();

  for (const file of achievementFiles) {
    filesByKey.set(`${file.type}:${file.filePath}`, file);
  }

  return [...filesByKey.values()];
};

export const collectGameAchievementFiles = async (
  game: Game,
  {
    includeSteamCache = false,
    staticFilesByObjectId,
    nestedFilesByObjectId,
    awaitGameDirectoryLocations = false,
  }: CollectGameAchievementFilesOptions = {}
): Promise<AchievementFile[]> => {
  if (game.shop !== "steam") return [];

  const achievementFiles: AchievementFile[] = staticFilesByObjectId
    ? getAlternativeObjectIds(game.objectId).flatMap(
        (objectId) => staticFilesByObjectId.get(objectId) ?? []
      )
    : findAchievementFiles(game);

  const [nestedFiles, gameDirectoryFiles] = await Promise.all([
    nestedFilesByObjectId ??
      findNestedAchievementFiles(getEffectiveWinePrefixPath(game)),
    findGameDirectoryAchievementFiles(resolveGameExecutablePath(game), {
      awaitLocations: awaitGameDirectoryLocations,
      localAppDataPaths: getLocalAppDataPaths(game),
      goldbergSaveScope: {
        appDataPath: getEmulatorAppDataPath(getEffectiveWinePrefixPath(game)),
        objectIds: getAlternativeObjectIds(game.objectId),
      },
    }),
  ]);

  for (const objectId of getAlternativeObjectIds(game.objectId)) {
    achievementFiles.push(...(nestedFiles.get(objectId) ?? []));
  }

  achievementFiles.push(...gameDirectoryFiles);

  if (includeSteamCache) {
    achievementFiles.push(...findAchievementFileInSteamPath(game));
  }

  return dedupeAchievementFiles(achievementFiles);
};
