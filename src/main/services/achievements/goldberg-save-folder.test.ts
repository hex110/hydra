import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import { Cracker } from "../../../shared/constants.ts";
import { findGoldbergSaveFolderNames } from "./goldberg-save-folder.ts";
import {
  findAchievementFilesInLocations,
  resolveGameDirectoryLocations,
} from "./scan-game-directory-achievement-files.ts";

const createTempDirectory = async (t: TestContext) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hydra-gse-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
};

const writeFile = async (filePath: string, content: string) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
};

// The layout repacks ship, byte order mark included.
const userConfig = (savesFolderName: string) =>
  [
    "\uFEFF[user::general]",
    "account_name=someone",
    "",
    "[user::saves]",
    `saves_folder_name=${savesFolderName}`,
    "",
  ].join("\r\n");

const readNames = async (t: TestContext, config: string) => {
  const directory = await createTempDirectory(t);
  await writeFile(path.join(directory, "configs.user.ini"), config);
  return findGoldbergSaveFolderNames([directory]);
};

describe("findGoldbergSaveFolderNames", () => {
  it("reads the name, spaces around it trimmed", async (t) => {
    assert.deepEqual(await readNames(t, userConfig("  Repacker.Save ")), [
      "Repacker.Save",
    ]);
  });

  it("returns nothing without a config or a name", async (t) => {
    const directory = await createTempDirectory(t);
    assert.deepEqual(await findGoldbergSaveFolderNames([directory]), []);
    assert.deepEqual(await readNames(t, userConfig("")), []);
    assert.deepEqual(await readNames(t, "[user::general]\nlanguage=en"), []);
  });

  it("ignores names that lead out of AppData", async (t) => {
    for (const name of ["..", ".", "../x", String.raw`..\x`, "C:", "/x"]) {
      assert.deepEqual(await readNames(t, userConfig(name)), [], name);
    }
  });
});

describe("finding a game's file in a renamed Goldberg folder", () => {
  const createUnityGame = async (t: TestContext) => {
    const root = await createTempDirectory(t);
    const game = path.join(root, "Game");
    const executablePath = path.join(game, "Game.exe");
    const appDataPath = path.join(root, "Roaming");

    await writeFile(executablePath, "");
    await writeFile(
      path.join(
        game,
        "Game_Data",
        "Plugins",
        "x86_64",
        "steam_settings",
        "configs.user.ini"
      ),
      userConfig("Repacker.Save")
    );

    const ownFile = path.join(
      appDataPath,
      "Repacker.Save",
      "100",
      "achievements.json"
    );
    await writeFile(ownFile, "{}");
    await writeFile(
      path.join(appDataPath, "Repacker.Save", "200", "achievements.json"),
      "{}"
    );

    return {
      locations: await resolveGameDirectoryLocations(executablePath),
      appDataPath,
      ownFile,
    };
  };

  it("returns only this game's file", async (t) => {
    const { locations, appDataPath, ownFile } = await createUnityGame(t);

    assert.deepEqual(
      await findAchievementFilesInLocations(locations, [], {
        appDataPath,
        objectIds: ["100"],
      }),
      [{ type: Cracker.goldberg, filePath: ownFile }]
    );
  });

  it("returns nothing before the emulator has saved", async (t) => {
    const { locations, appDataPath } = await createUnityGame(t);

    assert.deepEqual(
      await findAchievementFilesInLocations(locations, [], {
        appDataPath,
        objectIds: ["300"],
      }),
      []
    );
  });
});
