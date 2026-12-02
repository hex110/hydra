import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { BACKUP_SUFFIX, MARKER_SUFFIX } from "./gog-game-files.js";
import { readPeFile } from "./pe-file.js";

/**
 * Hydra keeps the game's original DLL next to it as `<name>.hydra-original`
 * and writes `<name>.hydra-gog-achievements.json` describing the swap. Only a
 * DLL with that marker is ever restored, and a restore never overwrites a DLL
 * the game (or the user) replaced in the meantime.
 */
export type SwapTool = "universelan" | "goldberg";

export interface SwapMarker {
  tool: SwapTool;
  /** The replacement's release, e.g. UniverseLAN build "813". */
  version: string;
  originalProductName: string;
  originalSha256: string;
  installedSha256: string;
  installedAt: string;
  /** Folders next to the DLL that Hydra created and removes on restore. */
  createdDirectories: string[];
}

export type RestoreResult = "restored" | "not-installed" | "replaced-by-game";

export const getBackupPath = (dllPath: string) => `${dllPath}${BACKUP_SUFFIX}`;
export const getMarkerPath = (dllPath: string) => `${dllPath}${MARKER_SUFFIX}`;

export const sha256 = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");

const fileSha256 = async (filePath: string) =>
  sha256(await fs.promises.readFile(filePath));

const isFile = async (filePath: string) => {
  try {
    return (await fs.promises.stat(filePath)).isFile();
  } catch {
    return false;
  }
};

/** Copies through a temporary file, so a failed copy never leaves half a DLL. */
const replaceFile = async (sourcePath: string, targetPath: string) => {
  const temporaryPath = `${targetPath}.hydra-tmp`;
  try {
    await fs.promises.copyFile(sourcePath, temporaryPath);
    await fs.promises.rename(temporaryPath, targetPath);
  } finally {
    await fs.promises.rm(temporaryPath, { force: true });
  }
};

export const readSwapMarker = async (
  dllPath: string
): Promise<SwapMarker | null> => {
  try {
    const marker = JSON.parse(
      await fs.promises.readFile(getMarkerPath(dllPath), "utf-8")
    );
    return typeof marker?.installedSha256 === "string" &&
      typeof marker?.originalSha256 === "string" &&
      (marker.tool === "universelan" || marker.tool === "goldberg")
      ? { createdDirectories: [], ...marker }
      : null;
  } catch {
    return null;
  }
};

/** The DLL on disk is still the copy Hydra put there. */
export const isSwapInPlace = async (dllPath: string) => {
  const marker = await readSwapMarker(dllPath);
  if (!marker || !(await isFile(getBackupPath(dllPath)))) return false;
  return (
    (await isFile(dllPath)) &&
    (await fileSha256(dllPath)) === marker.installedSha256
  );
};

export class SwapRefusedError extends Error {
  constructor(dllPath: string, productName: string | null) {
    super(
      `Refusing to replace ${dllPath}: its ProductName is ${JSON.stringify(productName)}`
    );
    this.name = "SwapRefusedError";
  }
}

export const swapDll = async ({
  dllPath,
  replacementPath,
  expectedProductName,
  tool,
  version,
}: {
  dllPath: string;
  replacementPath: string;
  /** The exact ProductName the original must have. */
  expectedProductName: string;
  tool: SwapTool;
  version: string;
}): Promise<SwapMarker> => {
  // Read again right before touching it: only a genuine original may become
  // the backup.
  const original = await fs.promises.readFile(dllPath);
  const { productName } = readPeFile(original);
  if (productName !== expectedProductName) {
    throw new SwapRefusedError(dllPath, productName);
  }

  // Read the replacement first, so a missing file fails before any change.
  const installedSha256 = await fileSha256(replacementPath);
  const backupPath = getBackupPath(dllPath);
  const markerPath = getMarkerPath(dllPath);

  // A rename keeps the original exactly as it was, timestamps included.
  await fs.promises.rename(dllPath, backupPath);
  const marker: SwapMarker = {
    tool,
    version,
    originalProductName: productName,
    originalSha256: sha256(original),
    installedSha256,
    installedAt: new Date().toISOString(),
    createdDirectories: [],
  };
  // The marker is written before the swap, so an interrupted swap can always
  // be undone.
  await fs.promises.writeFile(markerPath, JSON.stringify(marker, null, 2));

  try {
    await replaceFile(replacementPath, dllPath);
  } catch (error) {
    await fs.promises.rename(backupPath, dllPath);
    await fs.promises.rm(markerPath, { force: true });
    throw error;
  }
  return marker;
};

/** Notes a folder Hydra created next to the DLL, for the restore to remove. */
export const recordCreatedDirectory = async (
  dllPath: string,
  directoryName: string
) => {
  const marker = await readSwapMarker(dllPath);
  if (!marker || marker.createdDirectories.includes(directoryName)) return;
  marker.createdDirectories.push(directoryName);
  await fs.promises.writeFile(
    getMarkerPath(dllPath),
    JSON.stringify(marker, null, 2)
  );
};

const removeCreatedDirectories = async (
  dllPath: string,
  marker: SwapMarker
) => {
  const directory = path.dirname(dllPath);
  for (const name of marker.createdDirectories) {
    // Only plain names next to the DLL, never a path out of the game folder.
    if (!name || name !== path.basename(name) || name === "..") continue;
    await fs.promises.rm(path.join(directory, name), {
      recursive: true,
      force: true,
    });
  }
};

export const restoreDll = async (dllPath: string): Promise<RestoreResult> => {
  const marker = await readSwapMarker(dllPath);
  const backupPath = getBackupPath(dllPath);
  if (!marker || !(await isFile(backupPath))) return "not-installed";

  const cleanUp = async () => {
    await removeCreatedDirectories(dllPath, marker);
    await Promise.all([
      fs.promises.rm(backupPath, { force: true }),
      fs.promises.rm(getMarkerPath(dllPath), { force: true }),
    ]);
  };

  const currentSha256 = (await isFile(dllPath))
    ? await fileSha256(dllPath)
    : null;

  // The game (or the user) put another DLL there: keep it, drop the backup.
  if (currentSha256 !== null && currentSha256 !== marker.installedSha256) {
    await cleanUp();
    return currentSha256 === marker.originalSha256
      ? "restored"
      : "replaced-by-game";
  }

  if ((await fileSha256(backupPath)) !== marker.originalSha256) {
    throw new Error(`The backup of ${dllPath} is not the original DLL`);
  }

  await fs.promises.rename(backupPath, dllPath);
  await cleanUp();
  return "restored";
};
