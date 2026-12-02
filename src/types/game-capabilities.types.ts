import type { GameRunOutcome } from "./game-runs.types";
import type { GameShop } from "./game.types";

/** Things Hydra applies to a game, each set to Auto, On or Off per game. */
export type GameCapabilityId =
  | "online_fix"
  | "hdr"
  | "hdr_monitor"
  | "renodx"
  | "optiscaler"
  | "widescreen_patch"
  | "mangohud"
  | "gamemode"
  | "discrete_gpu"
  | "gog_achievements";

export type GameCapabilityMode = "auto" | "on" | "off";

/**
 * How Hydra gets a GOG build's achievements: UniverseLAN in place of the
 * Galaxy SDK, or Goldberg in place of GOG's Steam wrapper.
 */
export type GogAchievementsMethod = "universelan" | "goldberg";

export type GogAchievementsUnavailableCode =
  /** A GOG build without the Galaxy SDK reports no achievements. */
  | "no_sdk"
  /** The game folder has the user's own UniverseLAN.ini. */
  | "user_setup"
  /** A Galaxy DLL that is neither GOG's nor UniverseLAN. */
  | "unknown_dll"
  /** No UniverseLAN build near this SDK version. */
  | "no_build"
  /** Builds exist around this SDK version, but none is shown compatible. */
  | "unsafe_fallback"
  /** The builds could not be listed (offline, GitHub not answering). */
  | "not_checked"
  /** The game ships a C++ runtime UniverseLAN crashes with (Windows only). */
  | "old_runtime";

export interface GameGogAchievementsStatus {
  method: GogAchievementsMethod | null;
  /** Hydra's replacement is in the game folder now. */
  installed: { method: GogAchievementsMethod; version: string } | null;
  /** What the next launch applies, when anything can be applied. */
  plan:
    | {
        method: "universelan";
        sdkVersion: string;
        /** The build's SDK version: another one when a neighbour stands in. */
        buildSdkVersion: string;
        build: string;
        /**
         * The game's own msvcp140.dll version, too old for UniverseLAN, that
         * Wine's runtime replaces for the game; null when there is none.
         */
        cppRuntime: string | null;
      }
    | { method: "goldberg"; wrapperVersion: string | null; release: string }
    | null;
  unavailable: {
    code: GogAchievementsUnavailableCode;
    params?: Record<string, string>;
  } | null;
}

export interface GameCapabilityReason {
  /** Translation key suffix: `capability_reason_<code>`. */
  code: string;
  params?: Record<string, string | number>;
}

/** Something a capability depends on for its effect, and whether it is there. */
export interface GameCapabilityNeed {
  id: "hdr_display" | "hdr" | "hdr_monitor" | "proton_hdr";
  met: boolean;
  /** Translation key suffix: `capability_reason_<code>`. */
  reason: GameCapabilityReason;
}

/**
 * What the check of a capability's first run found. Only failures are kept;
 * a pass just clears the pending check.
 */
export interface GameCapabilityCheck {
  runId: string;
  at: string;
  reason: GameCapabilityReason;
}

export interface GameCapability {
  id: GameCapabilityId;
  mode: GameCapabilityMode;
  /** The modes this game can choose; Auto is always one of them. */
  modes: GameCapabilityMode[];
  /** Applies at the next launch, or is installed. */
  active: boolean;
  /** Should apply but cannot; the reason says why. */
  blocked: boolean;
  reason: GameCapabilityReason;
  /** What it depends on; empty for capabilities that stand alone. */
  needs: GameCapabilityNeed[];
  /** Hydra turned it on by itself and the first run after that went wrong. */
  failed: boolean;
}

export type SetGameCapabilityModeResult =
  | { ok: true }
  | { ok: false; message: string };

/** One installed tool in a game, as the overview shows it. */
export interface CompatibilityToolState {
  mode: GameCapabilityMode;
  installed: boolean;
  /** Hydra installed it by itself and the first run went wrong. */
  failed: boolean;
}

export interface CompatibilityLastRun {
  id: string;
  startedAt: string;
  outcome: GameRunOutcome;
  /** Tools whose check failed on that run. */
  failedChecks: number;
}

/** A library game against the tools Hydra applies to it. */
export interface CompatibilityOverviewRow {
  shop: GameShop;
  objectId: string;
  title: string;
  iconUrl: string | null;
  isWindows: boolean;
  /** OnlineFix files are loaded; null when not a Proton launch. */
  onlineFix: { mode: GameCapabilityMode; active: boolean } | null;
  renodx: CompatibilityToolState | null;
  optiscaler: CompatibilityToolState | null;
  lastRun: CompatibilityLastRun | null;
  updateAvailable: boolean;
}

export type CompatibilityOverviewFilter =
  | "all"
  | "run_failed"
  | "tool_failed"
  | "renodx"
  | "optiscaler"
  | "opted_out"
  | "update";
