import {
  SHA256_DIGEST_PATTERN,
  type GitHubRelease,
} from "./universe-lan-builds.js";

/**
 * Goldberg's Steam emulator, as maintained in gbe_fork
 * (https://github.com/Detanup01/gbe_fork, LGPL-3.0). Hydra takes the
 * `regular` steam_api DLLs from the Windows release archive.
 */
export const GOLDBERG_REPOSITORY = "Detanup01/gbe_fork";
export const GOLDBERG_RELEASES_URL = `https://api.github.com/repos/${GOLDBERG_REPOSITORY}/releases?per_page=5`;
const DOWNLOAD_URL_PREFIX = `https://github.com/${GOLDBERG_REPOSITORY}/releases/download/`;

/** Built with Visual Studio 2022 first; the 2026 build when it is missing. */
const ASSET_NAMES = ["emu-win-release-vs22.7z", "emu-win-release-vs26.7z"];

export const GOLDBERG_ARCHIVE_FILES = {
  x64: "release/regular/x64/steam_api64.dll",
  x86: "release/regular/x86/steam_api.dll",
} as const;

export interface GoldbergRelease {
  tag: string;
  assetName: string;
  downloadUrl: string;
  sha256: string;
}

/** The newest stable release with a verifiable Windows archive. */
export const selectGoldbergRelease = (
  releases: GitHubRelease[]
): GoldbergRelease | null => {
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    for (const assetName of ASSET_NAMES) {
      const asset = release.assets?.find((entry) => entry.name === assetName);
      const digest = SHA256_DIGEST_PATTERN.exec(asset?.digest ?? "");
      if (
        !asset ||
        !digest ||
        !asset.browser_download_url?.startsWith(DOWNLOAD_URL_PREFIX)
      )
        continue;
      return {
        tag: release.tag_name,
        assetName,
        downloadUrl: asset.browser_download_url,
        sha256: digest[1].toLowerCase(),
      };
    }
  }
  return null;
};
