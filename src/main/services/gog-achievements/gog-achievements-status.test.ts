import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  resolveGogAchievementsStatus,
  type GogAchievementsStatusDependencies,
} from "./gog-achievements-status.ts";
import type { GogComponent, GogGameFiles } from "./gog-game-files.ts";
import {
  parseUniverseLanBuilds,
  type NeighbourVerdict,
} from "./universe-lan-builds.ts";

const component = (fields: Partial<GogComponent>): GogComponent => ({
  kind: "galaxy",
  filePath: "/games/x/Galaxy64.dll",
  architecture: "x64",
  productName: "GOG Galaxy",
  originalPath: "/games/x/Galaxy64.dll",
  originalProductName: "GOG Galaxy",
  originalVersion: "1.148.3",
  replacedByHydra: false,
  ...fields,
});

const files = (fields: Partial<GogGameFiles> = {}): GogGameFiles => ({
  searchRoot: "/games/x",
  isGogBuild: true,
  components: [],
  rootGameIds: ["1"],
  infoDirectories: ["/games/x"],
  userUniverseLanSetup: null,
  oldCppRuntime: null,
  ...fields,
});

const asset = (sdkVersion: string) => ({
  name: `UniverseLAN-${sdkVersion}-Build-813-x64_x86.zip`,
  browser_download_url: `https://github.com/grasmanek94/UniverseLAN/releases/download/813/UniverseLAN-${sdkVersion}-Build-813-x64_x86.zip`,
  digest: `sha256:${"a".repeat(64)}`,
});

const builds = parseUniverseLanBuilds([
  {
    tag_name: "813",
    assets: ["1.104.2", "1.148.3", "1.152.9", "1.152.11"].map(asset),
  },
]);

const dependencies = (
  overrides: Partial<GogAchievementsStatusDependencies> = {},
  verdict: NeighbourVerdict | null = null
): GogAchievementsStatusDependencies => ({
  getUniverseLanBuilds: async () => builds,
  getNeighbourVerdict: async () => verdict,
  getGoldbergRelease: async () => ({
    tag: "release-2026_09_27",
    assetName: "emu-win-release-vs22.7z",
    downloadUrl: "https://github.com/x",
    sha256: "c".repeat(64),
  }),
  readInstalled: async () => null,
  platform: "linux",
  ...overrides,
});

describe("resolveGogAchievementsStatus", () => {
  it("runs Battle Brothers with Wine's C++ runtime, and leaves it alone on Windows", async () => {
    const battleBrothers = files({
      components: [
        component({ architecture: "x86", originalVersion: "1.104.2" }),
      ],
      oldCppRuntime: {
        filePath: "/games/x/win32/msvcp140.dll",
        version: "14.0.23506.0",
      },
    });

    const linux = await resolveGogAchievementsStatus(
      battleBrothers,
      dependencies()
    );
    assert.equal(
      linux?.plan?.method === "universelan" && linux.plan.cppRuntime,
      "14.0.23506.0"
    );

    const windows = await resolveGogAchievementsStatus(
      battleBrothers,
      dependencies({ platform: "win32" })
    );
    assert.deepEqual(windows?.unavailable, {
      code: "old_runtime",
      params: {
        file: "/games/x/win32/msvcp140.dll",
        version: "14.0.23506.0",
      },
    });
  });

  it("ignores games that are not GOG builds, even with a Galaxy DLL", async () => {
    assert.equal(
      await resolveGogAchievementsStatus(
        files({ isGogBuild: false, components: [component({})] }),
        dependencies()
      ),
      null
    );
  });

  it("says a GOG build without the SDK has nothing to track (Cold Waters)", async () => {
    assert.deepEqual(
      await resolveGogAchievementsStatus(files(), dependencies()),
      {
        method: null,
        installed: null,
        plan: null,
        unavailable: { code: "no_sdk" },
      }
    );
  });

  it("uses the exact UniverseLAN build (UNSIGHTED, Battle Brothers)", async () => {
    const status = await resolveGogAchievementsStatus(
      files({
        components: [
          component({ architecture: "x86", originalVersion: "1.104.2" }),
        ],
      }),
      dependencies()
    );

    assert.deepEqual(status?.plan, {
      method: "universelan",
      sdkVersion: "1.104.2",
      buildSdkVersion: "1.104.2",
      build: "813",
      cppRuntime: null,
    });
  });

  it("prefers Goldberg for GOG's Steam wrapper (MOLE)", async () => {
    const status = await resolveGogAchievementsStatus(
      files({
        components: [
          component({ originalVersion: "1.152.10" }),
          component({
            kind: "steam_wrapper",
            filePath: "/games/x/steam_api64.dll",
            originalProductName: "GOG Galaxy Steam Wrapper",
            originalVersion: "1.2.24",
          }),
        ],
      }),
      dependencies()
    );

    assert.deepEqual(status?.plan, {
      method: "goldberg",
      wrapperVersion: "1.2.24",
      release: "release-2026_09_27",
    });
  });

  it("uses a neighbour only when it is shown compatible", async () => {
    const galaxy = files({
      components: [component({ originalVersion: "1.152.10" })],
    });

    const shown = await resolveGogAchievementsStatus(
      galaxy,
      dependencies(
        {},
        {
          compatible: true,
          buildSdkVersion: "1.152.11",
          source: "table",
          evidence: [],
        }
      )
    );
    assert.deepEqual(shown?.plan, {
      method: "universelan",
      sdkVersion: "1.152.10",
      buildSdkVersion: "1.152.11",
      build: "813",
      cppRuntime: null,
    });

    const notShown = await resolveGogAchievementsStatus(
      galaxy,
      dependencies({}, { compatible: false, reason: "headers_differ" })
    );
    assert.deepEqual(notShown?.unavailable, {
      code: "unsafe_fallback",
      params: { sdkVersion: "1.152.10", neighbours: "1.152.9, 1.152.11" },
    });
  });

  it("has no build for a series UniverseLAN never covered", async () => {
    const status = await resolveGogAchievementsStatus(
      files({ components: [component({ originalVersion: "1.40.0" })] }),
      dependencies({}, { compatible: false, reason: "no_neighbours" })
    );

    assert.deepEqual(status?.unavailable, {
      code: "no_build",
      params: { sdkVersion: "1.40.0" },
    });
  });

  it("leaves a user's own UniverseLAN setup and unknown DLLs alone", async () => {
    const own = await resolveGogAchievementsStatus(
      files({
        components: [component({})],
        userUniverseLanSetup: "/games/x/UniverseLAN.ini",
      }),
      dependencies()
    );
    assert.equal(own?.unavailable?.code, "user_setup");

    const unknown = await resolveGogAchievementsStatus(
      files({
        components: [component({ originalProductName: "Some Emulator" })],
      }),
      dependencies()
    );
    assert.equal(unknown?.unavailable?.code, "unknown_dll");
  });

  it("reports an install and builds that could not be listed", async () => {
    const status = await resolveGogAchievementsStatus(
      files({ components: [component({ replacedByHydra: true })] }),
      dependencies({
        getUniverseLanBuilds: async () => null,
        readInstalled: async () => ({
          method: "universelan",
          version: "1.148.3-b813",
        }),
      })
    );

    assert.deepEqual(status, {
      method: "universelan",
      installed: { method: "universelan", version: "1.148.3-b813" },
      plan: null,
      unavailable: { code: "not_checked", params: { tool: "UniverseLAN" } },
    });
  });
});
