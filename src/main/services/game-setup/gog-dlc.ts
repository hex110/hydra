import path from "node:path";

import { isInnoSetupInstaller } from "../../helpers/silent-installer.js";
import type { GogProduct } from "../gog-achievements/gog-game-files.js";
import {
  openFileSource,
  readPeVersionStrings,
} from "../gog-achievements/pe-file.js";

const GOG_COMPANY_NAME = "gog.com";
const DLC_DIRECTORY_PATTERN = /^(?:dlcs?|expansions?|add-?ons?)$/i;
// GOG writes "1.11.5R.[60184227814976095]" as the installer's ProductVersion.
const BUILD_ID_PATTERN = /\[(\d+)\]/;

/** One of GOG's offline installers, described by its version resource. */
export interface GogInstaller {
  filePath: string;
  /** The product's name, the same as in the `.info` file it installs. */
  name: string;
  buildId: string | null;
}

export const readGogInstaller = async (
  filePath: string
): Promise<GogInstaller | null> => {
  const file = await openFileSource(filePath).catch(() => null);
  if (!file) return null;

  try {
    const strings = await readPeVersionStrings(file.source, [
      "CompanyName",
      "ProductName",
      "ProductVersion",
    ]);
    if (strings.CompanyName?.toLowerCase() !== GOG_COMPANY_NAME) return null;
    if (!strings.ProductName) return null;
    if (!(await isInnoSetupInstaller(filePath))) return null;

    return {
      filePath,
      name: strings.ProductName,
      buildId: BUILD_ID_PATTERN.exec(strings.ProductVersion ?? "")?.[1] ?? null,
    };
  } catch {
    return null;
  } finally {
    await file.close().catch(() => {});
  }
};

const toKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * "Game - Expansion" and "Game: Expansion" belong to "Game"; "Game 2", which
 * a bundle can ship next to it, does not.
 */
const isNamedAfter = (gameName: string, name: string) =>
  name.toLowerCase().startsWith(gameName.toLowerCase()) &&
  /^\s*[-–—:]\s*\S/.test(name.slice(gameName.length));

const isInDlcDirectory = (folderPath: string, filePath: string) =>
  path
    .relative(folderPath, path.dirname(filePath))
    .split(path.sep)
    .some((segment) => DLC_DIRECTORY_PATTERN.test(segment));

export interface GogDlcSelection {
  missing: GogInstaller[];
  installed: GogInstaller[];
}

/**
 * The DLC installers in a download that belong to the installed game, split
 * by whether that DLC is installed already. DLC of an older build counts as
 * missing only when the installer matches the game's build, so an old
 * download never puts old files over a newer game.
 */
export const selectGogDlc = (
  folderPath: string,
  installers: GogInstaller[],
  products: GogProduct[]
): GogDlcSelection => {
  const selection: GogDlcSelection = { missing: [], installed: [] };
  const game = products.find(({ gameId, rootGameId }) => gameId === rootGameId);
  if (!game?.name) return selection;

  const gameName = game.name;
  const matchesGameBuild = (installer: GogInstaller) =>
    installer.buildId !== null && installer.buildId === game.buildId;

  const dlc = new Map<string, GogInstaller>();
  for (const installer of [...installers].sort((a, b) =>
    a.filePath.localeCompare(b.filePath)
  )) {
    const key = toKey(installer.name);
    if (key === toKey(gameName)) continue;
    if (
      !isNamedAfter(gameName, installer.name) &&
      !isInDlcDirectory(folderPath, installer.filePath)
    ) {
      continue;
    }
    if (!dlc.has(key) || matchesGameBuild(installer)) dlc.set(key, installer);
  }

  for (const [key, installer] of dlc) {
    const product = products.find(({ name }) => name && toKey(name) === key);
    const isOutdated =
      product &&
      product.buildId !== installer.buildId &&
      matchesGameBuild(installer);
    selection[product && !isOutdated ? "installed" : "missing"].push(installer);
  }
  return selection;
};
