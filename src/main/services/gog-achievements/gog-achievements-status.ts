import type { GameGogAchievementsStatus, GogAchievementsMethod } from "@types";

import type { GoldbergRelease } from "./goldberg-release.js";
import {
  GOG_GALAXY_PRODUCT_NAME,
  UNIVERSE_LAN_PRODUCT_NAME,
  type GogComponent,
  type GogGameFiles,
} from "./gog-game-files.js";
import {
  findNeighbourBuilds,
  type NeighbourVerdict,
  type UniverseLanBuild,
} from "./universe-lan-builds.js";

export interface GogAchievementsStatusDependencies {
  /** UniverseLAN's builds by SDK version; null when they cannot be listed. */
  getUniverseLanBuilds(): Promise<Map<string, UniverseLanBuild> | null>;
  /** Whether another build stands in; null when it cannot be checked now. */
  getNeighbourVerdict(options: {
    sdkVersion: string;
    builds: Map<string, UniverseLanBuild>;
    lower: UniverseLanBuild | null;
    upper: UniverseLanBuild | null;
    originalPath: string;
  }): Promise<NeighbourVerdict | null>;
  platform: NodeJS.Platform;
  getGoldbergRelease(): Promise<GoldbergRelease | null>;
  /** The tool and version a Hydra swap recorded, from its marker. */
  readInstalled(
    component: GogComponent
  ): Promise<{ method: GogAchievementsMethod; version: string } | null>;
}

const unavailable = (
  method: GogAchievementsMethod | null,
  installed: GameGogAchievementsStatus["installed"],
  code: NonNullable<GameGogAchievementsStatus["unavailable"]>["code"],
  params?: Record<string, string>
): GameGogAchievementsStatus => ({
  method,
  installed,
  plan: null,
  unavailable: params ? { code, params } : { code },
});

/** The genuine Galaxy SDK DLLs Hydra may replace, by SDK version. */
export const genuineGalaxyDlls = (files: GogGameFiles) =>
  files.components.filter(
    (component) =>
      component.kind === "galaxy" &&
      component.originalProductName === GOG_GALAXY_PRODUCT_NAME &&
      component.originalVersion
  );

export const gogSteamWrappers = (files: GogGameFiles) =>
  files.components.filter((component) => component.kind === "steam_wrapper");

/** The SDK version to set up: the 64-bit DLL's, as that is what a game loads. */
export const primarySdkVersion = (dlls: GogComponent[]) =>
  (dlls.find((dll) => dll.architecture === "x64") ?? dlls[0])
    ?.originalVersion ?? null;

/**
 * What Hydra would do for a game's achievements, or why it cannot, from the
 * files in its folder. Returns null for games that are not GOG builds.
 */
export const resolveGogAchievementsStatus = async (
  files: GogGameFiles,
  dependencies: GogAchievementsStatusDependencies
): Promise<GameGogAchievementsStatus | null> => {
  // Only GOG builds: a Steam build may ship a Galaxy DLL it never calls.
  // A swap Hydra made stays visible, so it can be turned off.
  if (
    !files.isGogBuild &&
    !files.components.some((component) => component.replacedByHydra)
  )
    return null;

  let installed: GameGogAchievementsStatus["installed"] = null;
  for (const component of files.components) {
    if (!component.replacedByHydra) continue;
    installed = await dependencies.readInstalled(component);
    if (installed) break;
  }

  if (files.userUniverseLanSetup)
    return unavailable("universelan", installed, "user_setup", {
      file: files.userUniverseLanSetup,
    });

  // GOG's Steam wrapper speaks the Steam API, so Goldberg can take its place
  // without any Galaxy SDK version to match.
  const wrappers = gogSteamWrappers(files);
  if (wrappers.length) {
    const release = await dependencies.getGoldbergRelease();
    if (!release)
      return unavailable("goldberg", installed, "not_checked", {
        tool: "Goldberg",
      });
    return {
      method: "goldberg",
      installed,
      plan: {
        method: "goldberg",
        wrapperVersion: wrappers[0].originalVersion,
        release: release.tag,
      },
      unavailable: null,
    };
  }

  const dlls = genuineGalaxyDlls(files);
  if (!dlls.length) {
    const other = files.components.find(
      (component) =>
        component.kind === "galaxy" &&
        component.originalProductName !== UNIVERSE_LAN_PRODUCT_NAME
    );
    return other
      ? unavailable("universelan", installed, "unknown_dll", {
          file: other.filePath,
          product: other.originalProductName ?? "-",
        })
      : unavailable(null, installed, "no_sdk");
  }

  const sdkVersion = primarySdkVersion(dlls)!;
  // Only Wine can swap in its own C++ runtime for the game's old one.
  if (files.oldCppRuntime && dependencies.platform === "win32")
    return unavailable("universelan", installed, "old_runtime", {
      file: files.oldCppRuntime.filePath,
      version: files.oldCppRuntime.version,
    });
  const cppRuntime = files.oldCppRuntime?.version ?? null;

  const builds = await dependencies.getUniverseLanBuilds();
  if (!builds)
    return unavailable("universelan", installed, "not_checked", {
      tool: "UniverseLAN",
    });

  const exact = builds.get(sdkVersion);
  if (exact)
    return {
      method: "universelan",
      installed,
      plan: {
        method: "universelan",
        sdkVersion,
        buildSdkVersion: sdkVersion,
        build: exact.build,
        cppRuntime,
      },
      unavailable: null,
    };

  const { lower, upper } = findNeighbourBuilds(builds, sdkVersion);
  const original = dlls.find((dll) => dll.originalVersion === sdkVersion)!;
  const verdict = await dependencies.getNeighbourVerdict({
    sdkVersion,
    builds,
    lower,
    upper,
    originalPath: original.originalPath,
  });
  if (!verdict)
    return unavailable("universelan", installed, "not_checked", {
      tool: "UniverseLAN",
    });
  const neighbour = verdict.compatible
    ? builds.get(verdict.buildSdkVersion)
    : undefined;
  if (!neighbour) {
    if (!lower && !upper)
      return unavailable("universelan", installed, "no_build", { sdkVersion });
    return unavailable("universelan", installed, "unsafe_fallback", {
      sdkVersion,
      neighbours: [lower?.sdkVersion, upper?.sdkVersion]
        .filter(Boolean)
        .join(", "),
    });
  }

  return {
    method: "universelan",
    installed,
    plan: {
      method: "universelan",
      sdkVersion,
      buildSdkVersion: neighbour.sdkVersion,
      build: neighbour.build,
      cppRuntime,
    },
    unavailable: null,
  };
};
