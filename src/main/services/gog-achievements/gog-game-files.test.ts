import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import { scanGogGameFiles } from "./gog-game-files.ts";
import { buildPeFile } from "./pe-test-helpers.ts";

const createTempDirectory = async (t: TestContext) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hydra-gog-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
};

const writeFile = async (filePath: string, content: string | Buffer) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
};

const info = (id: string) => JSON.stringify({ gameId: id, rootGameId: id });

describe("scanGogGameFiles", () => {
  it("finds the Galaxy DLLs of a Unity game, in the root and in Plugins", async (t) => {
    const root = await createTempDirectory(t);
    const galaxy = buildPeFile({ fileVersion: [1, 148, 3, 0] });
    await writeFile(
      path.join(root, "goggame-1809847399.info"),
      info("1809847399")
    );
    await writeFile(path.join(root, "Galaxy64.dll"), galaxy);
    await writeFile(
      path.join(root, "Game_Data", "Plugins", "Galaxy64.dll"),
      galaxy
    );
    // Same product name, but not the SDK: never a candidate.
    await writeFile(path.join(root, "GalaxyCSharpGlue.dll"), galaxy);
    // Steam's own steam_api64.dll is not GOG's wrapper.
    await writeFile(
      path.join(root, "Game_Data", "Plugins", "steam_api64.dll"),
      buildPeFile({ productName: "Steam Client API" })
    );

    const files = await scanGogGameFiles(root);

    assert.equal(files.isGogBuild, true);
    assert.deepEqual(files.rootGameIds, ["1809847399"]);
    assert.deepEqual(
      files.components.map((component) => [
        path.relative(root, component.filePath),
        component.kind,
        component.architecture,
        component.originalProductName,
        component.originalVersion,
      ]),
      [
        ["Galaxy64.dll", "galaxy", "x64", "GOG Galaxy", "1.148.3"],
        [
          path.join("Game_Data", "Plugins", "Galaxy64.dll"),
          "galaxy",
          "x64",
          "GOG Galaxy",
          "1.148.3",
        ],
      ]
    );
  });

  it("finds GOG's Steam wrapper deep in an Unreal Engine game", async (t) => {
    const root = await createTempDirectory(t);
    const directory = path.join(
      root,
      "Engine",
      "Binaries",
      "ThirdParty",
      "Steamworks",
      "Steamv157",
      "Win64"
    );
    await writeFile(
      path.join(root, "goggame-1735810088.info"),
      info("1735810088")
    );
    await writeFile(
      path.join(directory, "steam_api64.dll"),
      buildPeFile({
        productName: "GOG Galaxy Steam Wrapper",
        fileVersion: [1, 2, 24, 0],
      })
    );
    await writeFile(
      path.join(directory, "Galaxy64.dll"),
      buildPeFile({ fileVersion: [1, 152, 10, 0] })
    );

    const files = await scanGogGameFiles(root);

    assert.deepEqual(
      files.components.map((component) => [
        path.basename(component.filePath),
        component.kind,
        component.originalVersion,
      ]),
      [
        ["Galaxy64.dll", "galaxy", "1.152.10"],
        ["steam_api64.dll", "steam_wrapper", "1.2.24"],
      ]
    );
  });

  it("reads the original from Hydra's backup once the DLL was replaced", async (t) => {
    const root = await createTempDirectory(t);
    const dll = path.join(root, "win32", "Galaxy.dll");
    await writeFile(
      dll,
      buildPeFile({ machine: "x86", productName: "UniverseLAN Client" })
    );
    await writeFile(
      `${dll}.hydra-original`,
      buildPeFile({ machine: "x86", fileVersion: [1, 104, 2, 0] })
    );
    await writeFile(`${dll}.hydra-gog-achievements.json`, "{}");
    await writeFile(
      path.join(root, "goggame-1590012242.info"),
      info("1590012242")
    );

    const [component] = (await scanGogGameFiles(root)).components;

    assert.equal(component.replacedByHydra, true);
    assert.equal(component.productName, "UniverseLAN Client");
    assert.equal(component.originalProductName, "GOG Galaxy");
    assert.equal(component.originalVersion, "1.104.2");
    assert.equal(component.architecture, "x86");
  });

  it("finds an msvcp140.dll too old for UniverseLAN next to the game", async (t) => {
    const root = await createTempDirectory(t);
    await writeFile(
      path.join(root, "goggame-1590012242.info"),
      info("1590012242")
    );
    await writeFile(path.join(root, "win32", "BattleBrothers.exe"), "");
    await writeFile(
      path.join(root, "win32", "Galaxy.dll"),
      buildPeFile({ machine: "x86", fileVersion: [1, 104, 2, 0] })
    );
    await writeFile(
      path.join(root, "win32", "msvcp140.dll"),
      buildPeFile({
        machine: "x86",
        productName: "Microsoft® Visual Studio® 2015",
        fileVersion: [14, 0, 23506, 0],
      })
    );

    const files = await scanGogGameFiles(root, [path.join(root, "win32")]);
    assert.deepEqual(files.oldCppRuntime, {
      filePath: path.join(root, "win32", "msvcp140.dll"),
      version: "14.0.23506.0",
    });

    await writeFile(
      path.join(root, "win32", "msvcp140.dll"),
      buildPeFile({ machine: "x86", fileVersion: [14, 44, 35211, 0] })
    );
    assert.equal(
      (await scanGogGameFiles(root, [path.join(root, "win32")])).oldCppRuntime,
      null
    );
  });

  it("reports a GOG build without the Galaxy SDK, and a user's own UniverseLAN", async (t) => {
    const plain = await createTempDirectory(t);
    await writeFile(
      path.join(plain, "goggame-1512372112.info"),
      info("1512372112")
    );
    await writeFile(path.join(plain, "ColdWaters.exe"), "");

    const withSetup = await createTempDirectory(t);
    await writeFile(path.join(withSetup, "Galaxy64.dll"), buildPeFile());
    await writeFile(path.join(withSetup, "UniverseLAN.ini"), "");

    const plainFiles = await scanGogGameFiles(plain);
    assert.equal(plainFiles.isGogBuild, true);
    assert.deepEqual(plainFiles.components, []);

    const setupFiles = await scanGogGameFiles(withSetup);
    assert.equal(setupFiles.isGogBuild, false);
    assert.equal(
      setupFiles.userUniverseLanSetup,
      path.join(withSetup, "UniverseLAN.ini")
    );
  });
});
