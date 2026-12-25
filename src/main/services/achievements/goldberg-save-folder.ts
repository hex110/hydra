import path from "node:path";

import { isFile } from "./game-directory.js";
import { iniParse } from "./parse-achievement-formats.js";

const USER_CONFIG_FILE_NAME = "configs.user.ini";

/**
 * Only a plain folder name is accepted: resetting achievements deletes the
 * files found under it, so it must not lead outside AppData.
 */
const isPlainFolderName = (name: string) =>
  name !== "" && name !== "." && name !== ".." && !/[\\/:]/.test(name);

/**
 * Goldberg (gbe_fork) keeps its saves in `%APPDATA%\GSE Saves`, unless
 * `saves_folder_name` in `steam_settings/configs.user.ini` renames that
 * folder. Some repacks put their own name there.
 */
export const findGoldbergSaveFolderNames = async (
  steamSettingsDirectories: string[]
) => {
  const names = new Set<string>();

  for (const directory of steamSettingsDirectories) {
    const configPath = path.join(directory, USER_CONFIG_FILE_NAME);
    if (!(await isFile(configPath))) continue;

    try {
      const name = String(
        iniParse(configPath)["user::saves"]?.["saves_folder_name"] ?? ""
      );

      if (isPlainFolderName(name)) names.add(name);
    } catch {
      // An unreadable config leaves the default folders, which are always read.
    }
  }

  return [...names];
};
