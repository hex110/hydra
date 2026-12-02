import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

import axios from "axios";

import { readJson, writeJson } from "@main/services/cache-files";
import { SevenZip } from "@main/services/7zip";
import { achievementsLogger } from "@main/services/logger";
import { SystemPath } from "@main/services/system-path";

import { sha256 } from "./dll-swap";
import {
  GOLDBERG_ARCHIVE_FILES,
  GOLDBERG_RELEASES_URL,
  selectGoldbergRelease,
  type GoldbergRelease,
} from "./goldberg-release";
import { readIdentifierStrings } from "./pe-file";
import {
  UNIVERSE_LAN_RELEASES_URL,
  UNIVERSE_LAN_REPOSITORY,
  chooseNeighbourBuild,
  normalizeSdkVersion,
  parseCompatibilityTable,
  parseUniverseLanBuilds,
  type DifferingHeader,
  type GitHubRelease,
  type NeighbourVerdict,
  type UniverseLanBuild,
} from "./universe-lan-builds";
import { generateAuthenticationKey } from "./universe-lan-config";

/**
 * Downloads and caches what GOG achievements need under
 * `<userData>/gog-achievements/`: UniverseLAN builds per Galaxy SDK version,
 * gbe_fork's steam_api DLLs, and the release lists they come from. Every
 * download is checked against the sha256 digest GitHub lists for the asset.
 */
const RELEASES_TTL_IN_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_IN_MS = 15_000;
const DOWNLOAD_TIMEOUT_IN_MS = 120_000;
const MAX_ARCHIVE_SIZE_IN_BYTES = 64 * 1024 * 1024;
const PACKAGE_FILE = "hydra-package.json";
const REQUEST_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "HydraLauncher",
};

export const UNIVERSE_LAN_PACKAGE_FILES = [
  "Galaxy.dll",
  "Galaxy64.dll",
  "UniverseLANServer.exe",
  "UniverseLANServer64.exe",
  "UniverseLAN.ini",
  path.join("UniverseLANData", "Config.ini"),
  path.join("UniverseLANServerData", "Config.ini"),
];

export const getGogAchievementsPath = () =>
  path.join(SystemPath.getPath("userData"), "gog-achievements");

const universeLanPath = () =>
  path.join(getGogAchievementsPath(), "universelan");
const goldbergPath = () => path.join(getGogAchievementsPath(), "goldberg");

interface CachedReleases {
  fetchedAt: number;
  releases: GitHubRelease[];
}

const trimReleases = (releases: GitHubRelease[]): GitHubRelease[] =>
  releases.map((release) => ({
    tag_name: release.tag_name,
    draft: release.draft,
    prerelease: release.prerelease,
    assets: (release.assets ?? []).map((asset) => ({
      name: asset.name,
      browser_download_url: asset.browser_download_url,
      digest: asset.digest ?? null,
    })),
  }));

/**
 * A release list, fetched at most once a day. A stale list is used when
 * GitHub does not answer, so a game set up before keeps working offline.
 */
const getReleases = async (
  url: string,
  cachePath: string,
  allowNetwork: boolean
) => {
  const cached = await readJson<CachedReleases>(cachePath);
  if (cached && Date.now() - cached.fetchedAt < RELEASES_TTL_IN_MS)
    return cached.releases;
  if (!allowNetwork) return cached?.releases ?? null;

  try {
    const { data } = await axios.get<GitHubRelease[]>(url, {
      timeout: REQUEST_TIMEOUT_IN_MS,
      headers: REQUEST_HEADERS,
    });
    const releases = trimReleases(Array.isArray(data) ? data : []);
    await writeJson(cachePath, { fetchedAt: Date.now(), releases });
    return releases;
  } catch (error) {
    achievementsLogger.warn("Could not list releases", { url, error });
    return cached?.releases ?? null;
  }
};

export const getUniverseLanBuilds = async (allowNetwork = true) => {
  const releases = await getReleases(
    UNIVERSE_LAN_RELEASES_URL,
    path.join(universeLanPath(), "releases.json"),
    allowNetwork
  );
  return releases ? parseUniverseLanBuilds(releases) : null;
};

export const getGoldbergRelease = async (allowNetwork = true) => {
  const releases = await getReleases(
    GOLDBERG_RELEASES_URL,
    path.join(goldbergPath(), "releases.json"),
    allowNetwork
  );
  return releases ? selectGoldbergRelease(releases) : null;
};

const pathExists = (target: string) =>
  fs.promises.access(target).then(
    () => true,
    () => false
  );

const downloadVerified = async (url: string, expectedSha256: string) => {
  const { data } = await axios.get<ArrayBuffer>(url, {
    responseType: "arraybuffer",
    timeout: DOWNLOAD_TIMEOUT_IN_MS,
    maxContentLength: MAX_ARCHIVE_SIZE_IN_BYTES,
    headers: { "User-Agent": "HydraLauncher" },
  });
  const archive = Buffer.from(data);
  const actual = sha256(archive);
  if (actual !== expectedSha256) {
    throw new Error(
      `Checksum mismatch for ${url}: expected ${expectedSha256}, got ${actual}`
    );
  }
  return archive;
};

/**
 * Extracts a verified archive into a temporary folder and renames it into
 * place, so a half-extracted package is never used.
 */
const installPackage = async ({
  root,
  name,
  archive,
  archiveExtension,
  include,
  requiredFiles,
  metadata,
  arrange,
}: {
  root: string;
  name: string;
  archive: Buffer;
  archiveExtension: string;
  include?: string[];
  requiredFiles: string[];
  metadata: unknown;
  /** Moves the extracted files into the package's layout. */
  arrange?: (extractedPath: string, packagePath: string) => Promise<void>;
}) => {
  await fs.promises.mkdir(root, { recursive: true });
  const temporaryId = randomUUID();
  const archivePath = path.join(root, `${temporaryId}${archiveExtension}`);
  const extractedPath = path.join(root, `${temporaryId}.tmp`);
  const stagedPath = path.join(root, `${temporaryId}.staged`);
  const packagePath = path.join(root, name);

  try {
    await fs.promises.writeFile(archivePath, archive);
    await SevenZip.extractFile({
      filePath: archivePath,
      outputPath: extractedPath,
      include,
    });
    if (arrange) {
      await fs.promises.mkdir(stagedPath, { recursive: true });
      await arrange(extractedPath, stagedPath);
    } else {
      await fs.promises.rename(extractedPath, stagedPath);
    }
    for (const file of requiredFiles) {
      if (!(await pathExists(path.join(stagedPath, file))))
        throw new Error(`The package ${name} has no ${file}`);
    }
    await fs.promises.writeFile(
      path.join(stagedPath, PACKAGE_FILE),
      JSON.stringify(metadata, null, 2)
    );
    await fs.promises.rm(packagePath, { recursive: true, force: true });
    await fs.promises.rename(stagedPath, packagePath);
  } finally {
    await Promise.all(
      [archivePath, extractedPath, stagedPath].map((target) =>
        fs.promises.rm(target, { recursive: true, force: true })
      )
    );
  }
  return packagePath;
};

const isPackageReady = async (packagePath: string, files: string[]) =>
  (
    await Promise.all(
      [PACKAGE_FILE, ...files].map((file) =>
        pathExists(path.join(packagePath, file))
      )
    )
  ).every(Boolean);

const pendingPackages = new Map<string, Promise<string>>();

const once = (key: string, create: () => Promise<string>) => {
  const pending = pendingPackages.get(key);
  if (pending) return pending;
  const promise = create().finally(() => pendingPackages.delete(key));
  pendingPackages.set(key, promise);
  return promise;
};

export const getUniverseLanPackageName = (build: UniverseLanBuild) =>
  `${build.sdkVersion}-b${build.build}`;

/** The extracted UniverseLAN build, downloaded on first use. */
export const ensureUniverseLanPackage = (build: UniverseLanBuild) => {
  const name = getUniverseLanPackageName(build);
  return once(`universelan:${name}`, async () => {
    const packagePath = path.join(universeLanPath(), name);
    if (await isPackageReady(packagePath, UNIVERSE_LAN_PACKAGE_FILES))
      return packagePath;

    const archive = await downloadVerified(build.downloadUrl, build.sha256);
    const installed = await installPackage({
      root: universeLanPath(),
      name,
      archive,
      archiveExtension: ".zip",
      requiredFiles: UNIVERSE_LAN_PACKAGE_FILES,
      metadata: build,
    });
    achievementsLogger.info(
      `Downloaded UniverseLAN build ${build.build} for Galaxy SDK ${build.sdkVersion}`
    );
    return installed;
  });
};

export const GOLDBERG_PACKAGE_FILES = {
  x64: "steam_api64.dll",
  x86: "steam_api.dll",
} as const;

/** gbe_fork's steam_api DLLs, downloaded on first use. */
export const ensureGoldbergPackage = (release: GoldbergRelease) =>
  once(`goldberg:${release.tag}`, async () => {
    const files = Object.values(GOLDBERG_PACKAGE_FILES);
    const packagePath = path.join(goldbergPath(), release.tag);
    if (await isPackageReady(packagePath, files)) return packagePath;

    const archive = await downloadVerified(release.downloadUrl, release.sha256);
    const installed = await installPackage({
      root: goldbergPath(),
      name: release.tag,
      archive,
      archiveExtension: ".7z",
      include: Object.values(GOLDBERG_ARCHIVE_FILES),
      requiredFiles: files,
      metadata: release,
      arrange: async (extractedPath, stagedPath) => {
        for (const architecture of ["x64", "x86"] as const) {
          await fs.promises.rename(
            path.join(extractedPath, GOLDBERG_ARCHIVE_FILES[architecture]),
            path.join(stagedPath, GOLDBERG_PACKAGE_FILES[architecture])
          );
        }
      },
    });
    achievementsLogger.info(`Downloaded gbe_fork ${release.tag}`);
    return installed;
  });

/** Hydra's UniverseLAN key, made once, so every game's setup shares it. */
export const getAuthenticationKey = async () => {
  const keyPath = path.join(getGogAchievementsPath(), "key");
  try {
    const key = (await fs.promises.readFile(keyPath, "utf-8")).trim();
    if (key) return key;
  } catch {
    // Made below.
  }
  const key = generateAuthenticationKey();
  await fs.promises.mkdir(path.dirname(keyPath), { recursive: true });
  await fs.promises.writeFile(keyPath, key, { mode: 0o600 });
  return key;
};

interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

const getHeaderBlobs = async (build: string) => {
  const { data } = await axios.get<{ tree?: TreeEntry[] }>(
    `https://api.github.com/repos/${UNIVERSE_LAN_REPOSITORY}/git/trees/${encodeURIComponent(build)}:Source/DLLs?recursive=1`,
    { timeout: REQUEST_TIMEOUT_IN_MS, headers: REQUEST_HEADERS }
  );
  return data.tree ?? [];
};

const headersOf = (tree: TreeEntry[], sdkVersion: string) =>
  new Map(
    tree
      .filter(
        (entry) =>
          entry.type === "blob" &&
          entry.path.startsWith(`${sdkVersion}/galaxy/`) &&
          entry.path.endsWith(".h")
      )
      .map((entry) => [
        entry.path.slice(`${sdkVersion}/galaxy/`.length),
        entry.sha,
      ])
  );

const fetchHeader = async (build: string, sdkVersion: string, file: string) => {
  const { data } = await axios.get<string>(
    `https://raw.githubusercontent.com/${UNIVERSE_LAN_REPOSITORY}/${encodeURIComponent(build)}/Source/DLLs/${sdkVersion}/galaxy/${file}`,
    {
      timeout: REQUEST_TIMEOUT_IN_MS,
      responseType: "text",
      headers: { "User-Agent": "HydraLauncher" },
    }
  );
  return data;
};

/**
 * The Galaxy SDK interface headers UniverseLAN vendors for two SDK versions,
 * keeping only the files that differ (equal git blobs are equal files).
 */
const getDifferingHeaders = async (
  lower: UniverseLanBuild,
  upper: UniverseLanBuild
): Promise<DifferingHeader[]> => {
  const lowerTree = await getHeaderBlobs(lower.build);
  const upperTree =
    upper.build === lower.build ? lowerTree : await getHeaderBlobs(upper.build);
  const lowerHeaders = headersOf(lowerTree, lower.sdkVersion);
  const upperHeaders = headersOf(upperTree, upper.sdkVersion);
  if (!lowerHeaders.size || !upperHeaders.size)
    throw new Error("UniverseLAN's interface headers were not found");

  const files = [...new Set([...lowerHeaders.keys(), ...upperHeaders.keys()])];
  const differing: DifferingHeader[] = [];
  for (const file of files) {
    if (lowerHeaders.get(file) === upperHeaders.get(file)) continue;
    differing.push({
      file,
      lower: lowerHeaders.has(file)
        ? await fetchHeader(lower.build, lower.sdkVersion, file)
        : null,
      upper: upperHeaders.has(file)
        ? await fetchHeader(upper.build, upper.sdkVersion, file)
        : null,
    });
  }
  return differing;
};

type VerdictCache = Record<string, NeighbourVerdict>;

/** UniverseLAN's compatibility table, from its README at a release. */
const getCompatibilityTable = async (build: string, allowNetwork: boolean) => {
  const cachePath = path.join(universeLanPath(), `compatibility-${build}.json`);
  const cached = await readJson<[string, string][]>(cachePath);
  if (cached) return new Map(cached);
  if (!allowNetwork) return null;
  try {
    const { data } = await axios.get<string>(
      `https://raw.githubusercontent.com/${UNIVERSE_LAN_REPOSITORY}/${encodeURIComponent(build)}/README.MD`,
      {
        timeout: REQUEST_TIMEOUT_IN_MS,
        responseType: "text",
        headers: { "User-Agent": "HydraLauncher" },
      }
    );
    const table = parseCompatibilityTable(data);
    await writeJson(cachePath, [...table]);
    return table;
  } catch (error) {
    achievementsLogger.warn("Could not read UniverseLAN's README", error);
    return null;
  }
};

/**
 * Whether another build may stand in for an SDK version UniverseLAN has no
 * build for: when UniverseLAN's own compatibility table lists it under a
 * build, or when UniverseLAN's headers and the original DLL's strings show
 * which neighbour it matches. Kept per original DLL.
 */
export const getNeighbourVerdict = async ({
  sdkVersion,
  builds,
  lower,
  upper,
  originalPath,
  allowNetwork = true,
}: {
  sdkVersion: string;
  builds: Map<string, UniverseLanBuild>;
  lower: UniverseLanBuild | null;
  upper: UniverseLanBuild | null;
  originalPath: string;
  allowNetwork?: boolean;
}): Promise<NeighbourVerdict | null> => {
  const releaseBuild = [...builds.values()]
    .map((build) => build.build)
    .sort((a, b) => Number(b) - Number(a))[0];
  if (releaseBuild) {
    const table = await getCompatibilityTable(releaseBuild, allowNetwork);
    const listed = table?.get(normalizeSdkVersion(sdkVersion));
    if (listed && builds.has(listed))
      return {
        compatible: true,
        buildSdkVersion: listed,
        source: "table",
        evidence: [],
      };
  }

  if (!lower || !upper)
    return chooseNeighbourBuild({
      sdkVersion,
      lower: lower?.sdkVersion ?? null,
      upper: upper?.sdkVersion ?? null,
      differingHeaders: [],
      dllStrings: new Set(),
    });

  const original = await fs.promises.readFile(originalPath);
  const cachePath = path.join(universeLanPath(), "fallbacks.json");
  const key = [
    sdkVersion,
    sha256(original),
    `${lower.sdkVersion}@${lower.build}`,
    `${upper.sdkVersion}@${upper.build}`,
  ].join("|");
  const cache = (await readJson<VerdictCache>(cachePath)) ?? {};
  if (cache[key]) return cache[key];
  if (!allowNetwork) return null;

  try {
    const verdict = chooseNeighbourBuild({
      sdkVersion,
      lower: lower.sdkVersion,
      upper: upper.sdkVersion,
      differingHeaders: await getDifferingHeaders(lower, upper),
      dllStrings: readIdentifierStrings(original),
    });
    await writeJson(cachePath, { ...cache, [key]: verdict });
    achievementsLogger.info("Checked a UniverseLAN build for a missing SDK", {
      sdkVersion,
      lower: lower.sdkVersion,
      upper: upper.sdkVersion,
      verdict,
    });
    return verdict;
  } catch (error) {
    achievementsLogger.warn("Could not compare UniverseLAN's headers", error);
    return null;
  }
};
