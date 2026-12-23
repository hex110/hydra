import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import type { GogProduct } from "../gog-achievements/gog-game-files.ts";
import { buildPeFile } from "../gog-achievements/pe-test-helpers.ts";
import {
  readGogInstaller,
  selectGogDlc,
  type GogInstaller,
} from "./gog-dlc.ts";

const FOLDER = path.join("/games", "game-against.the.storm-(95023)");
const BUILD = "60184227814976095";

const installer = (
  file: string,
  name: string,
  buildId: string | null = BUILD
): GogInstaller => ({ filePath: path.join(FOLDER, file), name, buildId });

const game: GogProduct = {
  gameId: "1460447406",
  rootGameId: "1460447406",
  name: "Against the Storm",
  buildId: BUILD,
};
const keepers: GogProduct = {
  gameId: "1440688316",
  rootGameId: "1460447406",
  name: "Against the Storm - Keepers of the Stone",
  buildId: BUILD,
};

const gameInstaller = installer("setup.exe", "Against the Storm");
const keepersInstaller = installer(
  "DLC/setup_keepers.exe",
  "Against the Storm - Keepers of the Stone"
);
const nightwatchersInstaller = installer(
  "DLC/setup_nightwatchers.exe",
  "Against the Storm - Nightwatchers"
);

const names = (installers: GogInstaller[]) =>
  installers.map(({ name }) => name);

describe("selectGogDlc", () => {
  it("picks the DLC installers and leaves the game's own out", () => {
    const { missing, installed } = selectGogDlc(
      FOLDER,
      [nightwatchersInstaller, gameInstaller, keepersInstaller],
      [game]
    );

    assert.deepEqual(missing, [keepersInstaller, nightwatchersInstaller]);
    assert.deepEqual(installed, []);
  });

  it("does not install DLC again", () => {
    const { missing, installed } = selectGogDlc(
      FOLDER,
      [gameInstaller, keepersInstaller, nightwatchersInstaller],
      [game, keepers]
    );

    assert.deepEqual(missing, [nightwatchersInstaller]);
    assert.deepEqual(installed, [keepersInstaller]);
  });

  it("ignores another game that starts with the same name", () => {
    const hylics = { ...game, name: "Hylics" };
    const { missing } = selectGogDlc(
      FOLDER,
      [
        installer("setup_hylics.exe", "Hylics"),
        installer("setup_hylics_2.exe", "Hylics 2"),
        installer("setup_hylics_x.exe", "Hylics: Extra"),
      ],
      [hylics]
    );

    assert.deepEqual(names(missing), ["Hylics: Extra"]);
  });

  it("accepts DLC with a name of its own only from a DLC folder", () => {
    const { missing } = selectGogDlc(
      FOLDER,
      [
        installer("DLC/setup_a.exe", "Hearts of Stone"),
        installer("other/setup_b.exe", "Unrelated Game"),
      ],
      [game]
    );

    assert.deepEqual(names(missing), ["Hearts of Stone"]);
  });

  it("updates DLC of an older build when the installer matches the game", () => {
    const outdated = { ...keepers, buildId: "1" };

    assert.deepEqual(
      selectGogDlc(FOLDER, [keepersInstaller], [game, outdated]).missing,
      [keepersInstaller]
    );
  });

  it("never puts an older build over installed DLC", () => {
    const old = installer("DLC/setup.exe", keepers.name!, "1");
    const { missing, installed } = selectGogDlc(FOLDER, [old], [game, keepers]);

    assert.deepEqual(missing, []);
    assert.deepEqual(installed, [old]);
  });

  it("finds nothing without the game's own info file", () => {
    assert.deepEqual(selectGogDlc(FOLDER, [keepersInstaller], [keepers]), {
      missing: [],
      installed: [],
    });
  });
});

describe("readGogInstaller", () => {
  let root: string;

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "hydra-gog-dlc-"));
  });

  after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const write = async (
    name: string,
    companyName: string,
    extraData: string
  ) => {
    const filePath = path.join(root, name);
    await fs.writeFile(
      filePath,
      buildPeFile({
        machine: "x86",
        productName: "Against the Storm - Nightwatchers   ",
        versionStrings: {
          CompanyName: companyName,
          ProductVersion: `1.11.5R.[${BUILD}]`,
        },
        extraData,
      })
    );
    return filePath;
  };

  it("reads the name and build of a GOG installer", async () => {
    const filePath = await write(
      "gog.exe",
      "GOG.com    ",
      "Inno Setup Setup Data (5.6.2)"
    );

    assert.deepEqual(await readGogInstaller(filePath), {
      filePath,
      name: "Against the Storm - Nightwatchers",
      buildId: BUILD,
    });
  });

  it("rejects other publishers, other installers and missing files", async () => {
    const other = await write("other.exe", "Repacker", "Inno Setup Setup Data");
    const notInno = await write("galaxy.exe", "GOG.com", "Nullsoft");

    assert.equal(await readGogInstaller(other), null);
    assert.equal(await readGogInstaller(notInno), null);
    assert.equal(await readGogInstaller(path.join(root, "none.exe")), null);
  });
});
