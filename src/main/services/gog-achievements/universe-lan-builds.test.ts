import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { selectGoldbergRelease } from "./goldberg-release.ts";
import {
  chooseNeighbourBuild,
  findNeighbourBuilds,
  missingExports,
  normalizeHeader,
  normalizeSdkVersion,
  parseCompatibilityTable,
  parseUniverseLanBuilds,
  virtualMethodNames,
  type GitHubRelease,
} from "./universe-lan-builds.ts";

const digest = (character: string) => `sha256:${character.repeat(64)}`;

const asset = (sdkVersion: string, build: string, sha = "a") => ({
  name: `UniverseLAN-${sdkVersion}-Build-${build}-x64_x86.zip`,
  browser_download_url: `https://github.com/grasmanek94/UniverseLAN/releases/download/${build}/UniverseLAN-${sdkVersion}-Build-${build}-x64_x86.zip`,
  digest: digest(sha),
});

const releases: GitHubRelease[] = [
  {
    tag_name: "813",
    assets: [
      asset("1.148.3", "813", "b"),
      asset("1.152.9", "813"),
      asset("1.152.11", "813"),
      asset("1.104.2", "813"),
      // No digest: cannot be verified, so skipped.
      { ...asset("1.150.0", "813"), digest: null },
      // Not from the official repository.
      {
        ...asset("1.151.0", "813"),
        browser_download_url: "https://example.com/UniverseLAN.zip",
      },
    ],
  },
  { tag_name: "808", assets: [] },
  { tag_name: "648", prerelease: true, assets: [asset("1.152.10", "648")] },
  {
    tag_name: "626",
    assets: [asset("1.148.3", "626"), asset("1.99.0", "626")],
  },
];

describe("parseUniverseLanBuilds", () => {
  it("keeps the newest stable, verifiable build of each SDK version", () => {
    const builds = parseUniverseLanBuilds(releases);

    assert.deepEqual([...builds.keys()].sort(), [
      "1.104.2",
      "1.148.3",
      "1.152.11",
      "1.152.9",
      "1.99.0",
    ]);
    assert.equal(builds.get("1.148.3")?.build, "813");
    assert.equal(builds.get("1.148.3")?.sha256, "b".repeat(64));
    assert.equal(builds.has("1.152.10"), false);
  });
});

describe("findNeighbourBuilds", () => {
  it("finds the nearest builds in the same major.minor series", () => {
    const builds = parseUniverseLanBuilds(releases);

    const around = findNeighbourBuilds(builds, "1.152.10");
    assert.equal(around.lower?.sdkVersion, "1.152.9");
    assert.equal(around.upper?.sdkVersion, "1.152.11");

    const newer = findNeighbourBuilds(builds, "1.152.12");
    assert.equal(newer.lower?.sdkVersion, "1.152.11");
    assert.equal(newer.upper, null);

    assert.deepEqual(findNeighbourBuilds(builds, "1.153.0"), {
      lower: null,
      upper: null,
    });
  });
});

describe("headers", () => {
  it("drops comments and layout, and lists virtual methods", () => {
    const text = normalizeHeader(`
      /** Doc */
      class IStats {
        virtual void SetAchievement(const char* name) = 0; // set it
        virtual uint32_t GetAchievementsNumber() = 0;
      };`);

    assert.equal(text.includes("Doc"), false);
    assert.deepEqual(
      [...virtualMethodNames(text)],
      ["SetAchievement", "GetAchievementsNumber"]
    );
  });
});

// The IStats change between UniverseLAN's 1.152.9 and 1.152.11 headers.
const statsBefore = `class IStats {
  virtual void RequestUserStatsAndAchievements(GalaxyID userID = GalaxyID()) = 0;
  /** Reads an achievement. */
  virtual void GetAchievement(const char* name, bool& unlocked, uint32_t& unlockTime) = 0;
};`;
const statsAfter = `class IStats {
  virtual void RequestUserStatsAndAchievements(GalaxyID userID = GalaxyID()) = 0;
  /** Returns a number of achievements. */
  virtual uint32_t GetAchievementsNumber() = 0;
  virtual const char* GetAchievementName(uint32_t index) = 0;
  virtual void GetAchievementNameCopy(uint32_t index, char* buffer, uint32_t bufferLength) = 0;
  /** Reads an achievement, documented differently. */
  virtual void GetAchievement(const char* name, bool& unlocked, uint32_t& unlockTime) = 0;
};`;

const choose = (
  dllStrings: string[],
  differingHeaders = [
    { file: "IStats.h", lower: statsBefore, upper: statsAfter },
  ]
) =>
  chooseNeighbourBuild({
    sdkVersion: "1.152.10",
    lower: "1.152.9",
    upper: "1.152.11",
    differingHeaders,
    dllStrings: new Set(dllStrings),
  });

describe("chooseNeighbourBuild", () => {
  it("picks the build whose added methods the original DLL names (MOLE's 1.152.10)", () => {
    assert.deepEqual(
      choose([
        "GetAchievementsNumber",
        "GetAchievementName",
        "GetAchievementNameCopy",
        "GetAchievement",
      ]),
      {
        compatible: true,
        buildSdkVersion: "1.152.11",
        source: "interfaces",
        evidence: [
          "GetAchievementsNumber",
          "GetAchievementName",
          "GetAchievementNameCopy",
        ],
      }
    );
  });

  it("does not choose on the absence of methods alone", () => {
    assert.deepEqual(choose(["GetAchievement"]), {
      compatible: false,
      reason: "ambiguous",
    });
  });

  it("refuses mixed evidence", () => {
    assert.deepEqual(choose(["GetAchievementsNumber"]), {
      compatible: false,
      reason: "ambiguous",
    });
  });

  it("refuses a changed signature", () => {
    assert.deepEqual(
      choose(
        ["GetAchievement"],
        [
          {
            file: "IStats.h",
            lower: "virtual void GetAchievement(const char* name) = 0;",
            upper:
              "virtual void GetAchievement(const char* name, bool& x) = 0;",
          },
        ]
      ),
      { compatible: false, reason: "headers_differ" }
    );
  });

  it("refuses a changed listener the game implements", () => {
    assert.deepEqual(
      choose(
        ["OnUserStatsAndAchievementsRetrieveSuccess"],
        [
          {
            file: "IStats.h",
            lower: "class L { virtual void OnA() = 0; };",
            upper:
              "class L { virtual void OnA() = 0; virtual void OnUserStatsAndAchievementsRetrieveSuccess() = 0; };",
          },
        ]
      ),
      { compatible: false, reason: "listener_changed" }
    );
  });

  it("takes either neighbour when their interfaces are identical", () => {
    assert.deepEqual(
      chooseNeighbourBuild({
        sdkVersion: "1.148.4",
        lower: "1.148.3",
        upper: "1.148.7",
        differingHeaders: [],
        dllStrings: new Set(),
      }),
      {
        compatible: true,
        buildSdkVersion: "1.148.3",
        source: "interfaces",
        evidence: [],
      }
    );
  });

  it("needs a build on both sides", () => {
    assert.deepEqual(
      chooseNeighbourBuild({
        sdkVersion: "1.152.12",
        lower: "1.152.11",
        upper: null,
        differingHeaders: [],
        dllStrings: new Set(),
      }),
      { compatible: false, reason: "one_neighbour" }
    );
  });
});

describe("missingExports", () => {
  it("lists the original's exports the replacement lacks", () => {
    assert.deepEqual(missingExports(["a", "b", "c"], ["a", "c", "d"]), ["b"]);
    assert.deepEqual(missingExports(["a"], ["a", "extra"]), []);
  });
});

describe("selectGoldbergRelease", () => {
  const goldbergAsset = (name: string, sha: string | null = "c") => ({
    name,
    browser_download_url: `https://github.com/Detanup01/gbe_fork/releases/download/release-2026_09_27/${name}`,
    digest: sha ? digest(sha) : null,
  });

  it("takes the newest stable release's Windows archive", () => {
    assert.deepEqual(
      selectGoldbergRelease([
        {
          tag_name: "release-2026_10_01",
          prerelease: true,
          assets: [goldbergAsset("emu-win-release-vs22.7z")],
        },
        {
          tag_name: "release-2026_09_27",
          assets: [
            goldbergAsset("emu-linux-release.tar.bz2"),
            goldbergAsset("emu-win-release-vs26.7z", "d"),
            goldbergAsset("emu-win-release-vs22.7z"),
          ],
        },
      ]),
      {
        tag: "release-2026_09_27",
        assetName: "emu-win-release-vs22.7z",
        downloadUrl:
          "https://github.com/Detanup01/gbe_fork/releases/download/release-2026_09_27/emu-win-release-vs22.7z",
        sha256: "c".repeat(64),
      }
    );
  });

  it("skips archives without a digest", () => {
    assert.equal(
      selectGoldbergRelease([
        {
          tag_name: "x",
          assets: [goldbergAsset("emu-win-release-vs22.7z", null)],
        },
      ]),
      null
    );
  });
});

describe("parseCompatibilityTable", () => {
  const readme = `## Galaxy SDK Backwards Compatibility List
These GOG Galaxy SDK versions should work interchangeably.

| UniverseLAN Release       | Compatible Galaxy SDK Versions |
| :--------------------:    | :-------------------------------------------------------- |
|  1.60                     | 1.59 <br> 1.60                                            |
|  1.104.2                  | 1.103 <br> 1.103.1 <br> 1.104 <br> 1.104.1 <br> 1.104.2   |
|  1.149.0                  | 1.148.15 <br> 1.149.0 <br> 1.150.0? |
| -                         | 1.149.1                                                   |
|  1.152.11                 | 1.152.10 <br> 1.152.11                                    |

## Next section
| 9.9 | 9.8 |`;

  it("maps each listed SDK version to its build, leaving out unsure ones", () => {
    const table = parseCompatibilityTable(readme);

    assert.equal(table.get("1.152.10"), "1.152.11");
    assert.equal(table.get("1.104.0"), "1.104.2");
    assert.equal(table.get("1.59.0"), "1.60.0");
    assert.equal(table.has("1.150.0"), false);
    assert.equal(table.has("1.149.1"), false);
    assert.equal(table.has("9.8.0"), false);
  });

  it("pads versions to three numbers", () => {
    assert.equal(normalizeSdkVersion("1.60"), "1.60.0");
    assert.equal(normalizeSdkVersion("1.152.10"), "1.152.10");
  });
});
