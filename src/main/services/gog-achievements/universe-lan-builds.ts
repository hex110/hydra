/**
 * UniverseLAN (https://github.com/grasmanek94/UniverseLAN, MIT) ships one zip
 * per Galaxy SDK version in each release. Builds are not ABI compatible across
 * SDK versions: each implements the SDK's C++ interfaces, whose virtual method
 * order changes between versions. This module picks the build for a game's
 * SDK version, and decides from evidence whether a neighbouring build may
 * stand in when there is no exact one.
 */
export const UNIVERSE_LAN_REPOSITORY = "grasmanek94/UniverseLAN";
export const UNIVERSE_LAN_RELEASES_URL = `https://api.github.com/repos/${UNIVERSE_LAN_REPOSITORY}/releases?per_page=10`;
const DOWNLOAD_URL_PREFIX = `https://github.com/${UNIVERSE_LAN_REPOSITORY}/releases/download/`;

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
  digest?: string | null;
}

export interface GitHubRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export interface UniverseLanBuild {
  sdkVersion: string;
  /** The release tag, which is UniverseLAN's build number, e.g. "813". */
  build: string;
  assetName: string;
  downloadUrl: string;
  sha256: string;
}

export const SHA256_DIGEST_PATTERN = /^sha256:([a-f0-9]{64})$/i;
const ASSET_PATTERN = /^UniverseLAN-(\d+\.\d+\.\d+)-Build-(\d+)-x64_x86\.zip$/;

/**
 * The newest stable build for every SDK version. Assets without a sha256
 * digest are skipped: their download could not be verified.
 */
export const parseUniverseLanBuilds = (releases: GitHubRelease[]) => {
  const builds = new Map<string, UniverseLanBuild>();

  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    for (const asset of release.assets ?? []) {
      const nameMatch = ASSET_PATTERN.exec(asset.name);
      const digestMatch = SHA256_DIGEST_PATTERN.exec(asset.digest ?? "");
      if (!nameMatch || !digestMatch) continue;
      if (!asset.browser_download_url?.startsWith(DOWNLOAD_URL_PREFIX))
        continue;

      const candidate: UniverseLanBuild = {
        sdkVersion: nameMatch[1],
        build: nameMatch[2],
        assetName: asset.name,
        downloadUrl: asset.browser_download_url,
        sha256: digestMatch[1].toLowerCase(),
      };
      const existing = builds.get(candidate.sdkVersion);
      if (!existing || Number(candidate.build) > Number(existing.build)) {
        builds.set(candidate.sdkVersion, candidate);
      }
    }
  }
  return builds;
};

const versionParts = (version: string) => version.split(".").map(Number);

export const compareVersions = (left: string, right: string) => {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
};

/** The nearest builds below and above, in the same major.minor series. */
export const findNeighbourBuilds = (
  builds: Map<string, UniverseLanBuild>,
  sdkVersion: string
) => {
  const [major, minor] = versionParts(sdkVersion);
  const series = [...builds.values()]
    .filter((build) => {
      const [buildMajor, buildMinor] = versionParts(build.sdkVersion);
      return buildMajor === major && buildMinor === minor;
    })
    .sort((a, b) => compareVersions(a.sdkVersion, b.sdkVersion));

  return {
    lower:
      series
        .filter((build) => compareVersions(build.sdkVersion, sdkVersion) < 0)
        .at(-1) ?? null,
    upper:
      series.find(
        (build) => compareVersions(build.sdkVersion, sdkVersion) > 0
      ) ?? null,
  };
};

/** Header text without comments or layout, so only declarations compare. */
export const normalizeHeader = (text: string) =>
  text
    .replaceAll(/\/\*[\s\S]*?\*\//g, " ")
    .replaceAll(/\/\/[^\n]*/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

export const virtualMethodNames = (normalizedText: string) =>
  new Set(
    [
      ...normalizedText.matchAll(/virtual [^;{}()]*?\b([A-Za-z_]\w*)\s*\(/g),
    ].map((match) => match[1])
  );

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

const withoutMethods = (normalizedText: string, names: Iterable<string>) => {
  let text = normalizedText;
  for (const name of names) {
    text = text.replaceAll(
      new RegExp(
        String.raw`virtual [^;{}()]*?\b${escapeRegExp(name)}\s*\([^;{}]*\)[^;{}]*;`,
        "g"
      ),
      ""
    );
  }
  return text.replaceAll(/\s+/g, " ").trim();
};

/** One interface header that is not the same in the two neighbours. */
export interface DifferingHeader {
  file: string;
  lower: string | null;
  upper: string | null;
}

export type NeighbourVerdict =
  | {
      compatible: true;
      /** The SDK version of the build to use instead. */
      buildSdkVersion: string;
      /**
       * UniverseLAN's own compatibility table, or a comparison of the two
       * neighbours' interface headers against the original DLL.
       */
      source: "table" | "interfaces";
      /** Methods whose presence in the original DLL decided it. */
      evidence: string[];
    }
  | {
      compatible: false;
      reason:
        | "no_neighbours"
        | "one_neighbour"
        | "headers_differ"
        | "listener_changed"
        | "ambiguous";
    };

/**
 * Whether the build just below or just above a missing SDK version can stand
 * in for it. It can when the two neighbours' interfaces are identical (the
 * version in between then has them too), or when they differ only by whole
 * virtual methods the SDK itself implements and the original DLL names
 * exactly one side's methods: GOG's DLL writes its method names into its log
 * messages, so a method it implements shows up among its strings. Anything
 * else (a changed signature, a changed listener the game implements, mixed
 * evidence) is not shown to be safe.
 */
export const chooseNeighbourBuild = ({
  sdkVersion,
  lower,
  upper,
  differingHeaders,
  dllStrings,
}: {
  sdkVersion: string;
  lower: string | null;
  upper: string | null;
  differingHeaders: DifferingHeader[];
  dllStrings: Set<string>;
}): NeighbourVerdict => {
  if (!lower && !upper) return { compatible: false, reason: "no_neighbours" };
  if (!lower || !upper) return { compatible: false, reason: "one_neighbour" };

  if (!differingHeaders.length) {
    const target = versionParts(sdkVersion)[2];
    const below = target - versionParts(lower)[2];
    const above = versionParts(upper)[2] - target;
    return {
      compatible: true,
      buildSdkVersion: below < above ? lower : upper,
      source: "interfaces",
      evidence: [],
    };
  }

  const onlyLower = new Set<string>();
  const onlyUpper = new Set<string>();
  for (const header of differingHeaders) {
    const lowerText = normalizeHeader(header.lower ?? "");
    const upperText = normalizeHeader(header.upper ?? "");
    const lowerMethods = virtualMethodNames(lowerText);
    const upperMethods = virtualMethodNames(upperText);
    const added = [...upperMethods].filter((name) => !lowerMethods.has(name));
    const removed = [...lowerMethods].filter((name) => !upperMethods.has(name));

    // Everything but the added and removed methods must be identical.
    if (withoutMethods(lowerText, removed) !== withoutMethods(upperText, added))
      return { compatible: false, reason: "headers_differ" };

    added.forEach((name) => onlyUpper.add(name));
    removed.forEach((name) => onlyLower.add(name));
  }

  const changed = [...onlyLower, ...onlyUpper];
  if (!changed.length) return { compatible: false, reason: "headers_differ" };
  // Listener callbacks are implemented by the game, not the DLL, so the
  // DLL's strings say nothing about them.
  if (changed.some((name) => /^On[A-Z]/.test(name)))
    return { compatible: false, reason: "listener_changed" };

  const present = (names: Set<string>) =>
    [...names].filter((name) => dllStrings.has(name));
  const presentUpper = present(onlyUpper);
  const presentLower = present(onlyLower);

  if (
    onlyUpper.size &&
    presentUpper.length === onlyUpper.size &&
    !presentLower.length
  )
    return {
      compatible: true,
      buildSdkVersion: upper,
      source: "interfaces",
      evidence: presentUpper,
    };
  if (
    onlyLower.size &&
    presentLower.length === onlyLower.size &&
    !presentUpper.length
  )
    return {
      compatible: true,
      buildSdkVersion: lower,
      source: "interfaces",
      evidence: presentLower,
    };

  return { compatible: false, reason: "ambiguous" };
};

/**
 * The replacement must export every function the original does, or a game
 * importing one of them would not start.
 */
export const missingExports = (original: string[], replacement: string[]) => {
  const available = new Set(replacement);
  return original.filter((name) => !available.has(name));
};

/** "1.60" and "1.60.0" are the same SDK version. */
export const normalizeSdkVersion = (version: string) => {
  const parts = version.trim().split(".");
  while (parts.length < 3) parts.push("0");
  return parts.join(".");
};

/**
 * UniverseLAN's README lists, per release build, the Galaxy SDK versions it
 * works with ("Galaxy SDK Backwards Compatibility List"). Returns the build's
 * SDK version for each listed SDK version. Entries marked "?" are unsure and
 * left out, as are SDK versions with no build ("-").
 */
export const parseCompatibilityTable = (readme: string) => {
  const table = new Map<string, string>();
  const start = readme.indexOf("Galaxy SDK Backwards Compatibility List");
  if (start === -1) return table;

  for (const line of readme.slice(start).split("\n").slice(1)) {
    if (line.startsWith("#")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 4) continue;
    const build = cells[1];
    if (!/^\d+\.\d+(\.\d+)?$/.test(build)) continue;

    for (const entry of cells[2].split(/<br\s*\/?>/i)) {
      const version = entry.trim();
      if (!/^\d+\.\d+(\.\d+)?$/.test(version)) continue;
      table.set(normalizeSdkVersion(version), normalizeSdkVersion(build));
    }
  }
  return table;
};
