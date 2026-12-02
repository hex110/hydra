import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import { Cracker } from "../../../shared/constants.ts";
import { findGogRootGameIds } from "../gog-achievements/gog-game-files.ts";
import { iniParse, processUniverseLan } from "./parse-achievement-formats.ts";
import {
  findAchievementFilesInLocations,
  resolveGameDirectoryLocations,
} from "./scan-game-directory-achievement-files.ts";
import { getPrefixLocalAppDataPaths } from "./universe-lan-locations.ts";

const createTempDirectory = async (t: TestContext) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hydra-ulan-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
};

const writeFile = async (filePath: string, content: string) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
};

const gogInfo = (gameId: string, rootGameId?: string) =>
  JSON.stringify({ gameId, ...(rootGameId ? { rootGameId } : {}) });

// What UniverseLAN's SimpleIni writes, byte order mark included.
const ACHIEVEMENTS_INI = [
  "\uFEFF[CompleteGame]",
  "Description = ",
  "Unlocked = true",
  "UnlockTime = 1700000000",
  "Visible = true",
  "VisibleWhileLocked = false",
  "",
  "[ParryGod]",
  "Description = ",
  "Unlocked = false",
  "UnlockTime = 0",
  "",
  "[RescuePupper]",
  "Unlocked = 1",
  "UnlockTime = 1700000500",
  "",
].join("\r\n");

describe("processUniverseLan", () => {
  it("returns the unlocked achievements with millisecond times", async (t) => {
    const directory = await createTempDirectory(t);
    const filePath = path.join(directory, "Achievements.ini");
    await writeFile(filePath, ACHIEVEMENTS_INI);

    assert.deepEqual(processUniverseLan(iniParse(filePath)), [
      { name: "CompleteGame", unlockTime: 1_700_000_000_000 },
      { name: "RescuePupper", unlockTime: 1_700_000_500_000 },
    ]);
  });

  it("reads booleans the way SimpleIni does", () => {
    const unlocked = processUniverseLan({
      A: { Unlocked: "yes", UnlockTime: "10" },
      B: { Unlocked: "On", UnlockTime: "10" },
      C: { Unlocked: "TRUE", UnlockTime: "10" },
      D: { Unlocked: "no", UnlockTime: "10" },
      E: { Unlocked: "off", UnlockTime: "10" },
      F: { Unlocked: "0", UnlockTime: "10" },
      G: { UnlockTime: "10" },
    });

    assert.deepEqual(
      unlocked.map(({ name }) => name),
      ["A", "B", "C"]
    );
  });

  it("uses the current time when there is no unlock time", () => {
    const before = Date.now();
    const [achievement] = processUniverseLan({
      ACH: { Unlocked: "true", UnlockTime: "0" },
    });

    assert.ok(achievement.unlockTime >= before);
  });
});

describe("findGogRootGameIds", () => {
  it("prefers rootGameId, falls back to gameId and skips broken files", async (t) => {
    const directory = await createTempDirectory(t);
    await writeFile(
      path.join(directory, "goggame-1262476412.info"),
      gogInfo("1262476412", "1590012242")
    );
    await writeFile(
      path.join(directory, "goggame-1590012242.info"),
      gogInfo("1590012242", "1590012242")
    );
    await writeFile(path.join(directory, "goggame-2.info"), gogInfo("2"));
    await writeFile(path.join(directory, "goggame-x.info"), "{not json");
    await writeFile(path.join(directory, "other.info"), gogInfo("3"));

    assert.deepEqual(await findGogRootGameIds([directory]), [
      "1590012242",
      "2",
    ]);
  });
});

describe("getPrefixLocalAppDataPaths", () => {
  it("uses the profile user.reg names", async (t) => {
    const prefix = await createTempDirectory(t);
    await fs.mkdir(path.join(prefix, "drive_c", "users", "steamuser"), {
      recursive: true,
    });
    await writeFile(
      path.join(prefix, "user.reg"),
      String.raw`WINE REGISTRY Version 2

[Volatile Environment]
"USERPROFILE"="C:\\users\\steamuser"
`
    );

    assert.deepEqual(getPrefixLocalAppDataPaths(prefix, "someone"), [
      path.join(
        await fs.realpath(prefix),
        "drive_c",
        "users",
        "steamuser",
        "AppData",
        "Local"
      ),
    ]);
  });

  it("falls back to the user folders that exist", async (t) => {
    const prefix = await createTempDirectory(t);
    const local = path.join(
      prefix,
      "drive_c",
      "users",
      "someone",
      "AppData",
      "Local"
    );
    await fs.mkdir(local, { recursive: true });

    assert.deepEqual(getPrefixLocalAppDataPaths(prefix, "someone"), [local]);
  });
});

describe("UniverseLAN achievement files", () => {
  it("finds the file in the prefix's LocalAppData and in the game folder", async (t) => {
    const root = await createTempDirectory(t);
    const game = path.join(root, "Games", "UNSIGHTED");
    const localAppData = path.join(
      root,
      "prefix",
      "drive_c",
      "users",
      "steamuser",
      "AppData",
      "Local"
    );
    const executablePath = path.join(game, "UNSIGHTED.exe");
    await writeFile(executablePath, "");
    await writeFile(
      path.join(game, "goggame-1809847399.info"),
      gogInfo("1809847399", "1809847399")
    );

    const prefixFile = path.join(
      localAppData,
      "UniverseLAN",
      "1809847399",
      "UniverseLANData",
      "Achievements.ini"
    );
    const legacyFile = path.join(game, "UniverseLANData", "Achievements.ini");
    await writeFile(prefixFile, ACHIEVEMENTS_INI);
    await writeFile(legacyFile, ACHIEVEMENTS_INI);

    const locations = await resolveGameDirectoryLocations(executablePath);
    assert.deepEqual(locations.gogRootGameIds, ["1809847399"]);

    const files = await findAchievementFilesInLocations(locations, [
      localAppData,
    ]);
    assert.deepEqual(
      files
        .filter((file) => file.type === Cracker.universeLan)
        .map((file) => path.resolve(file.filePath))
        .sort(),
      [path.resolve(legacyFile), path.resolve(prefixFile)].sort()
    );
  });

  it("finds a 32-bit game's id from the folder above win32", async (t) => {
    const root = await createTempDirectory(t);
    const game = path.join(root, "Battle Brothers");
    await writeFile(path.join(game, "win32", "BattleBrothers.exe"), "");
    await writeFile(path.join(game, "win32", "Galaxy.dll"), "");
    await writeFile(
      path.join(game, "goggame-1590012242.info"),
      gogInfo("1590012242", "1590012242")
    );

    const locations = await resolveGameDirectoryLocations(
      path.join(game, "win32", "BattleBrothers.exe")
    );
    assert.deepEqual(locations.gogRootGameIds, ["1590012242"]);
  });

  it("looks in no LocalAppData when none is given", async (t) => {
    const root = await createTempDirectory(t);
    const executablePath = path.join(root, "Game", "Game.exe");
    await writeFile(executablePath, "");
    await writeFile(
      path.join(root, "Game", "goggame-1.info"),
      gogInfo("1", "1")
    );

    const files = await findAchievementFilesInLocations(
      await resolveGameDirectoryLocations(executablePath)
    );
    assert.deepEqual(
      files.filter((file) => file.type === Cracker.universeLan),
      []
    );
  });
});
