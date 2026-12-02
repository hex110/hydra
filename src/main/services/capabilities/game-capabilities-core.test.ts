import { describe, it } from "node:test";
import assert from "node:assert";
import type {
  Game,
  GameGogAchievementsStatus,
  GameOptiScalerStatus,
  GameRenoDxStatus,
  GameWidescreenPatchStatus,
} from "@types";
import {
  resolveLaunchRuleCapability,
  resolveDiscreteGpu,
  resolveGogAchievements,
  resolveLaunchWrapper,
  resolveOnlineFix,
  resolveOptiScaler,
  resolveRenoDx,
  resolveWidescreenPatch,
} from "./game-capabilities-core.ts";

const game = (fields: Partial<Game> = {}) => fields as Game;

const renoDxStatus = (
  fields: Partial<GameRenoDxStatus> = {}
): GameRenoDxStatus => ({
  installDirectory: "/games/x",
  installation: null,
  reShade: null,
  canInstallReShade: true,
  mod: {
    title: "FromSoft",
    variant: null,
    status: "stable",
    notes: [],
    addonFile: "renodx-fromsoft.addon64",
  },
  unavailable: null,
  proxyDll: "dxgi.dll",
  conflict: null,
  externallyManaged: false,
  missingFiles: [],
  autoInstallDisabled: false,
  antiCheat: null,
  updateAvailable: false,
  latestReShadeVersion: null,
  ...fields,
});

const optiStatus = (
  fields: Partial<GameOptiScalerStatus> = {}
): GameOptiScalerStatus => ({
  installDirectory: "/games/x",
  installation: null,
  externallyManaged: false,
  missingFiles: [],
  conflictingWrappers: [],
  eligibility: {
    eligible: true,
    reasons: ["native-upscaler"],
    upscalerLibraries: ["nvngx_dlss.dll"],
    compatibility: null,
    blocked: false,
  },
  autoInstallDisabled: false,
  latestVersion: null,
  defaultProxyDll: null,
  ...fields,
});

describe("resolveOnlineFix", () => {
  it("offers only Auto and Off", () => {
    const result = resolveOnlineFix(
      game({ onlineFix: { proxyDlls: ["winmm"] } as Game["onlineFix"] }),
      null
    );
    assert.deepEqual(result.modes, ["auto", "off"]);
    assert.equal(result.active, true);
    assert.deepEqual(result.reason, {
      code: "online_fix_found",
      params: { dlls: "winmm.dll" },
    });
  });

  it("explains a global switch-off", () => {
    assert.equal(
      resolveOnlineFix(game(), { prepareOnlineFixGames: false } as never).reason
        .code,
      "online_fix_off_in_settings"
    );
  });
});

describe("resolveLaunchRuleCapability", () => {
  const rule = {
    id: "preset-hyprland-hdr",
    name: "HDR monitor",
    enabled: false,
    files: [],
    launchOptions: "hypr-hdr %command%",
  };

  it("follows the rule's global setting in Auto", () => {
    const result = resolveLaunchRuleCapability("hdr_monitor", game(), rule, {
      canSwitchMonitor: true,
    });
    assert.equal(result.mode, "auto");
    assert.equal(result.active, false);
    assert.equal(result.reason.code, "rule_off_for_every_game");
  });

  it("is blocked off Hyprland when wanted", () => {
    const result = resolveLaunchRuleCapability(
      "hdr_monitor",
      game({ launchRuleOverrides: { "preset-hyprland-hdr": true } }),
      rule,
      { canSwitchMonitor: false }
    );
    assert.equal(result.mode, "on");
    assert.equal(result.blocked, true);
    assert.equal(result.reason.code, "needs_hyprland");
  });

  it("has no modes when the rule was deleted", () => {
    const result = resolveLaunchRuleCapability("hdr", game(), undefined, {
      canSwitchMonitor: true,
    });
    assert.deepEqual(result.modes, []);
    assert.equal(result.reason.code, "rule_removed");
  });
});

describe("resolveRenoDx", () => {
  it("names the mod when automatic installs are off", () => {
    const result = resolveRenoDx(game(), renoDxStatus(), false);
    assert.equal(result.active, false);
    assert.deepEqual(result.reason, {
      code: "renodx_auto_install_off",
      params: { mod: "FromSoft" },
    });
  });

  it("is blocked when forced on without a mod", () => {
    const result = resolveRenoDx(
      game({ capabilityOverrides: { renodx: true } }),
      renoDxStatus({ mod: null, unavailable: "no-mod" }),
      true
    );
    assert.equal(result.mode, "on");
    assert.equal(result.blocked, true);
    assert.equal(result.reason.code, "renodx_no_mod");
  });

  it("stays off in Auto when no display accepts HDR", () => {
    const result = resolveRenoDx(game(), renoDxStatus(), true, [], false);
    assert.equal(result.active, false);
    assert.equal(result.blocked, false);
    assert.equal(result.reason.code, "renodx_no_hdr_display");
  });

  it("explains an anti-cheat skip in Auto", () => {
    assert.equal(
      resolveRenoDx(game(), renoDxStatus({ antiCheat: "EasyAntiCheat" }), true)
        .reason.code,
      "renodx_anti_cheat"
    );
  });
});

describe("resolveOptiScaler", () => {
  it("lists the upscaler it found", () => {
    assert.deepEqual(resolveOptiScaler(game(), optiStatus(), true).reason, {
      code: "optiscaler_available",
      params: { found: "nvngx_dlss.dll" },
    });
  });

  it("reports games the list marks as not working", () => {
    const status = optiStatus();
    status.eligibility = {
      ...status.eligibility!,
      eligible: false,
      blocked: true,
    };
    assert.equal(
      resolveOptiScaler(game(), status, true).reason.code,
      "optiscaler_not_working"
    );
  });
});

describe("resolveLaunchWrapper", () => {
  it("names the rule that turns it on", () => {
    const result = resolveLaunchWrapper("mangohud", game(), {
      globallyOn: false,
      ruleName: "Benchmarks",
      available: true,
    });
    assert.equal(result.active, true);
    assert.deepEqual(result.reason, {
      code: "turned_on_by_rule",
      params: { rule: "Benchmarks" },
    });
  });

  it("is blocked when wanted but not installed", () => {
    const result = resolveLaunchWrapper(
      "gamemode",
      game({ capabilityOverrides: { gamemode: true } }),
      { globallyOn: false, ruleName: null, available: false }
    );
    assert.equal(result.blocked, true);
    assert.equal(result.reason.code, "not_installed_on_system");
  });
});

describe("dependencies", () => {
  const rule = {
    id: "hdr",
    enabled: false,
  } as Parameters<typeof resolveLaunchRuleCapability>[2];

  it("shows the HDR rule as needed by RenoDX when only RenoDX turns it on", () => {
    const result = resolveLaunchRuleCapability(
      "hdr",
      game({ renoDx: {} as Game["renoDx"] }),
      rule,
      { canSwitchMonitor: true, effectiveOverrides: { hdr: true } }
    );
    assert.strictEqual(result.active, true);
    assert.strictEqual(result.mode, "auto");
    assert.strictEqual(result.reason.code, "needed_by_renodx");
  });

  it("marks installed RenoDX blocked, with the missing need as the reason", () => {
    const installation = {
      modTitle: "FromSoft",
      addonVersion: "2026-10-01T00:00:00Z",
    } as NonNullable<GameRenoDxStatus["installation"]>;
    const result = resolveRenoDx(game(), renoDxStatus({ installation }), true, [
      {
        id: "proton_hdr",
        met: false,
        reason: { code: "need_proton_default" },
      },
    ]);
    assert.strictEqual(result.active, true);
    assert.strictEqual(result.blocked, true);
    assert.strictEqual(result.reason.code, "need_proton_default");
    assert.strictEqual(result.needs.length, 1);
  });
});

describe("first-run checks", () => {
  const checks = {
    renodx: { runId: "r1", at: "now", reason: { code: "check_early_exit" } },
  };
  const installation = {
    modTitle: "FromSoft",
    addonVersion: "2026-10-01T00:00:00Z",
  } as NonNullable<GameRenoDxStatus["installation"]>;

  it("marks an automatic install failed, with the check as the reason", () => {
    const result = resolveRenoDx(
      game({ capabilityChecks: checks }),
      renoDxStatus({ installation }),
      true
    );
    assert.strictEqual(result.failed, true);
    assert.strictEqual(result.active, true);
    assert.strictEqual(result.reason.code, "check_early_exit");
  });

  it("ignores a failure once the game has its own choice", () => {
    const result = resolveRenoDx(
      game({
        capabilityChecks: checks,
        capabilityOverrides: { renodx: true },
      }),
      renoDxStatus({ installation }),
      true
    );
    assert.strictEqual(result.failed, false);
  });
});

describe("resolveDiscreteGpu", () => {
  const nvidia = {
    card: "card0",
    vendor: "nvidia" as const,
    driver: "nvidia",
    bootDisplay: false,
    deviceId: null,
  };

  it("leaves the game on the screen's GPU in Auto and names the other one", () => {
    const result = resolveDiscreteGpu(game(), nvidia);
    assert.equal(result.active, false);
    assert.deepEqual(result.reason, {
      code: "discrete_gpu_auto",
      params: { vendor: "NVIDIA" },
    });
  });

  it("runs the game on it when set On", () => {
    const result = resolveDiscreteGpu(
      game({ capabilityOverrides: { discrete_gpu: true } }),
      nvidia
    );
    assert.equal(result.mode, "on");
    assert.equal(result.active, true);
  });
});

describe("resolveWidescreenPatch", () => {
  const status = (
    fields: Partial<GameWidescreenPatchStatus> = {}
  ): GameWidescreenPatchStatus => ({
    patch: { id: "p", name: "SUWSF", configFile: "SUWSF.ini" },
    installDirectory: "/games/x",
    installation: null,
    conflict: null,
    missingFiles: [],
    ...fields,
  });
  const installation = {
    directory: "/games/x",
    patchId: "p",
    version: "1",
    nativeDll: "winmm",
    installedAt: "",
  };

  it("is not listed for a game without a patch", () => {
    assert.strictEqual(
      resolveWidescreenPatch(game(), status({ patch: null })),
      null
    );
  });

  it("offers the patch in Auto without installing it", () => {
    const result = resolveWidescreenPatch(game(), status())!;
    assert.strictEqual(result.mode, "auto");
    assert.strictEqual(result.active, false);
    assert.strictEqual(result.blocked, false);
    assert.strictEqual(result.reason.code, "widescreen_patch_available");
  });

  it("is active once installed, and blocked when its files are gone", () => {
    const on = resolveWidescreenPatch(
      game({ capabilityOverrides: { widescreen_patch: true } }),
      status({ installation })
    )!;
    assert.strictEqual(on.mode, "on");
    assert.strictEqual(on.active, true);
    assert.strictEqual(on.reason.code, "widescreen_patch_installed");

    const broken = resolveWidescreenPatch(
      game(),
      status({ installation, missingFiles: ["winmm.dll"] })
    )!;
    assert.strictEqual(broken.blocked, true);
    assert.strictEqual(broken.reason.code, "widescreen_patch_files_missing");
  });

  it("blocks On when a foreign DLL is in the way, but only reports it in Auto", () => {
    const conflict = { fileName: "winmm.dll" };
    const wanted = resolveWidescreenPatch(
      game({ capabilityOverrides: { widescreen_patch: true } }),
      status({ conflict })
    )!;
    assert.strictEqual(wanted.blocked, true);
    assert.strictEqual(wanted.reason.code, "widescreen_patch_conflict");
    assert.strictEqual(
      resolveWidescreenPatch(game(), status({ conflict }))!.blocked,
      false
    );
  });

  it("says Off was chosen for the game", () => {
    const off = resolveWidescreenPatch(
      game({ capabilityOverrides: { widescreen_patch: false } }),
      status()
    )!;
    assert.strictEqual(off.mode, "off");
    assert.strictEqual(off.reason.code, "set_off_for_game");
  });
});

describe("resolveGogAchievements", () => {
  const status = (
    fields: Partial<GameGogAchievementsStatus> = {}
  ): GameGogAchievementsStatus => ({
    method: "universelan",
    installed: null,
    plan: {
      method: "universelan",
      sdkVersion: "1.148.3",
      buildSdkVersion: "1.148.3",
      build: "813",
      cppRuntime: null,
    },
    unavailable: null,
    ...fields,
  });

  it("is not shown for games that are not GOG builds", () => {
    assert.equal(resolveGogAchievements(game(), null), null);
  });

  it("is active on Auto when a build exists", () => {
    const capability = resolveGogAchievements(game(), status())!;
    assert.equal(capability.mode, "auto");
    assert.equal(capability.active, true);
    assert.deepEqual(capability.reason, {
      code: "gog_achievements_universelan",
      params: { sdk: "1.148.3", build: "813", used: "1.148.3", runtime: "-" },
    });
  });

  it("names the neighbour build that stands in", () => {
    const capability = resolveGogAchievements(
      game(),
      status({
        plan: {
          method: "universelan",
          sdkVersion: "1.152.10",
          buildSdkVersion: "1.152.11",
          build: "813",
          cppRuntime: null,
        },
      })
    )!;
    assert.equal(
      capability.reason.code,
      "gog_achievements_universelan_fallback"
    );
    assert.equal(capability.reason.params?.used, "1.152.11");
  });

  it("says when Wine's C++ runtime stands in for the game's", () => {
    const capability = resolveGogAchievements(
      game(),
      status({
        plan: {
          method: "universelan",
          sdkVersion: "1.104.2",
          buildSdkVersion: "1.104.2",
          build: "813",
          cppRuntime: "14.0.23506.0",
        },
      })
    )!;
    assert.equal(
      capability.reason.code,
      "gog_achievements_universelan_runtime"
    );
    assert.equal(capability.reason.params?.runtime, "14.0.23506.0");
  });

  it("is not applicable, not failed, for a GOG build without the SDK", () => {
    const capability = resolveGogAchievements(
      game({ capabilityOverrides: { gog_achievements: true } }),
      status({ method: null, plan: null, unavailable: { code: "no_sdk" } })
    )!;
    assert.equal(capability.active, false);
    assert.equal(capability.blocked, false);
    assert.equal(capability.reason.code, "gog_achievements_no_sdk");
  });

  it("is blocked when set to On and no build fits", () => {
    const capability = resolveGogAchievements(
      game({ capabilityOverrides: { gog_achievements: true } }),
      status({
        plan: null,
        unavailable: { code: "no_build", params: { sdkVersion: "1.40.0" } },
      })
    )!;
    assert.equal(capability.blocked, true);
    assert.equal(capability.reason.code, "gog_achievements_no_build");
  });

  it("says Off puts the DLL back at the next launch while it is installed", () => {
    const capability = resolveGogAchievements(
      game({ capabilityOverrides: { gog_achievements: false } }),
      status({ installed: { method: "universelan", version: "1.148.3-b813" } })
    )!;
    assert.equal(capability.mode, "off");
    assert.equal(capability.active, false);
    assert.equal(capability.reason.code, "gog_achievements_off_restore");
  });

  it("describes Goldberg in place of GOG's Steam wrapper", () => {
    const capability = resolveGogAchievements(
      game(),
      status({
        method: "goldberg",
        installed: { method: "goldberg", version: "release-2026_09_27" },
        plan: {
          method: "goldberg",
          wrapperVersion: "1.2.24",
          release: "release-2026_09_27",
        },
      })
    )!;
    assert.deepEqual(capability.reason, {
      code: "gog_achievements_goldberg_installed",
      params: { version: "release-2026_09_27", wrapper: "1.2.24" },
    });
  });
});
