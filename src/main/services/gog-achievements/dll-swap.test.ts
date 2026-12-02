import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import {
  SwapRefusedError,
  getBackupPath,
  getMarkerPath,
  isSwapInPlace,
  readSwapMarker,
  recordCreatedDirectory,
  restoreDll,
  swapDll,
} from "./dll-swap.ts";
import { buildPeFile } from "./pe-test-helpers.ts";

const createTempDirectory = async (t: TestContext) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hydra-swap-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
};

const exists = (target: string) =>
  fs.access(target).then(
    () => true,
    () => false
  );

const setUp = async (t: TestContext, productName = "GOG Galaxy") => {
  const root = await createTempDirectory(t);
  const dllPath = path.join(root, "Galaxy64.dll");
  const replacementPath = path.join(root, "replacement.dll");
  const original = buildPeFile({ productName });
  const replacement = buildPeFile({ productName: "UniverseLAN Client" });
  await fs.writeFile(dllPath, original);
  await fs.writeFile(replacementPath, replacement);
  return { root, dllPath, replacementPath, original, replacement };
};

const swap = (dllPath: string, replacementPath: string) =>
  swapDll({
    dllPath,
    replacementPath,
    expectedProductName: "GOG Galaxy",
    tool: "universelan",
    version: "813",
  });

describe("swapDll and restoreDll", () => {
  it("swaps a genuine DLL, keeps the original and puts it back", async (t) => {
    const { root, dllPath, replacementPath, original, replacement } =
      await setUp(t);
    const originalStat = await fs.stat(dllPath);

    const marker = await swap(dllPath, replacementPath);

    assert.equal(marker.tool, "universelan");
    assert.deepEqual(await fs.readFile(dllPath), replacement);
    assert.deepEqual(await fs.readFile(getBackupPath(dllPath)), original);
    assert.equal(await isSwapInPlace(dllPath), true);

    assert.equal(await restoreDll(dllPath), "restored");
    assert.deepEqual(await fs.readFile(dllPath), original);
    assert.equal((await fs.stat(dllPath)).mtimeMs, originalStat.mtimeMs);
    assert.deepEqual((await fs.readdir(root)).sort(), [
      "Galaxy64.dll",
      "replacement.dll",
    ]);
  });

  it("refuses a DLL whose ProductName is not the expected one", async (t) => {
    const { dllPath, replacementPath, original } = await setUp(
      t,
      "Some Other Emulator"
    );

    await assert.rejects(swap(dllPath, replacementPath), SwapRefusedError);
    assert.deepEqual(await fs.readFile(dllPath), original);
    assert.equal(await exists(getMarkerPath(dllPath)), false);
  });

  it("keeps a DLL the game put in place and drops the backup", async (t) => {
    const { dllPath, replacementPath } = await setUp(t);
    await swap(dllPath, replacementPath);
    const updated = buildPeFile({ fileVersion: [1, 149, 0, 0] });
    await fs.writeFile(dllPath, updated);

    assert.equal(await isSwapInPlace(dllPath), false);
    assert.equal(await restoreDll(dllPath), "replaced-by-game");
    assert.deepEqual(await fs.readFile(dllPath), updated);
    assert.equal(await exists(getBackupPath(dllPath)), false);
    assert.equal(await exists(getMarkerPath(dllPath)), false);
  });

  it("refuses to restore a backup that is not the original", async (t) => {
    const { dllPath, replacementPath } = await setUp(t);
    await swap(dllPath, replacementPath);
    await fs.writeFile(getBackupPath(dllPath), "tampered");

    await assert.rejects(restoreDll(dllPath));
  });

  it("removes the folders Hydra created next to the DLL", async (t) => {
    const { root, dllPath, replacementPath } = await setUp(t);
    await swap(dllPath, replacementPath);
    await fs.mkdir(path.join(root, "steam_settings"));
    await fs.writeFile(
      path.join(root, "steam_settings", "steam_appid.txt"),
      "1"
    );
    await recordCreatedDirectory(dllPath, "steam_settings");
    // Never anything outside the DLL's folder.
    const marker = await readSwapMarker(dllPath);
    await fs.writeFile(
      getMarkerPath(dllPath),
      JSON.stringify({
        ...marker,
        createdDirectories: [...marker!.createdDirectories, "../outside"],
      })
    );
    await fs.mkdir(path.join(path.dirname(root), "outside"), {
      recursive: true,
    });
    t.after(() =>
      fs.rm(path.join(path.dirname(root), "outside"), {
        recursive: true,
        force: true,
      })
    );

    assert.equal(await restoreDll(dllPath), "restored");
    assert.equal(await exists(path.join(root, "steam_settings")), false);
    assert.equal(await exists(path.join(path.dirname(root), "outside")), true);
  });

  it("swaps GOG's Steam wrapper only for its exact ProductName", async (t) => {
    const root = await createTempDirectory(t);
    const dllPath = path.join(root, "steam_api64.dll");
    const replacementPath = path.join(root, "goldberg.dll");
    await fs.writeFile(
      replacementPath,
      buildPeFile({ productName: "GSE Client API" })
    );
    const wrapperSwap = () =>
      swapDll({
        dllPath,
        replacementPath,
        expectedProductName: "GOG Galaxy Steam Wrapper",
        tool: "goldberg",
        version: "release-2026_09_27",
      });

    await fs.writeFile(
      dllPath,
      buildPeFile({ productName: "Steam Client API" })
    );
    await assert.rejects(wrapperSwap(), SwapRefusedError);

    await fs.writeFile(
      dllPath,
      buildPeFile({ productName: "GOG Galaxy Steam Wrapper" })
    );
    const marker = await wrapperSwap();
    assert.equal(marker.tool, "goldberg");
    assert.equal(marker.originalProductName, "GOG Galaxy Steam Wrapper");
    assert.equal(await restoreDll(dllPath), "restored");
  });

  it("does nothing for a DLL Hydra never replaced", async (t) => {
    const { dllPath, original } = await setUp(t);

    assert.equal(await restoreDll(dllPath), "not-installed");
    assert.deepEqual(await fs.readFile(dllPath), original);
  });
});
