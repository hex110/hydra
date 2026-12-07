import type { FacetCounts } from "@shared";
import { catalogueFacetCountsSublevel } from "@main/level";
import {
  isFacetCountRunDue,
  runFacetCounts,
  type FacetFilter,
} from "./catalogue-facet-count-run";
import { HydraApi } from "./hydra-api";
import { getHydraRateLimitedUntil } from "./hydra-rate-limit";
import { logger } from "./logger";
import { getSteamTagNamesById } from "./steam-tags";
import { WindowManager } from "./window-manager";

const KEY = "counts";
const UPDATED_EVENT = "on-catalogue-facet-counts-updated";

let running: Promise<void> | null = null;

/** Throws on failure, so a rate-limit reply can end the run. */
const countGames = async (filter: FacetFilter): Promise<number | null> => {
  const response = await HydraApi.post<{ count?: number }>(
    "/catalogue/search",
    {
      title: "",
      sortBy: "popularity",
      sortOrder: "desc",
      downloadSourceFingerprints: [],
      downloadSourceIds: [],
      tags: filter.tags ?? [],
      publishers: [],
      genres: filter.genres ?? [],
      developers: [],
      protondbSupportBadges: [],
      deckCompatibility: [],
      take: 5,
      skip: 0,
    },
    { needsAuth: false }
  );
  return typeof response?.count === "number" ? response.count : null;
};

const loadValues = async () => {
  const [tagNames, genres] = await Promise.all([
    getSteamTagNamesById(),
    HydraApi.get<string[]>(
      "/catalogue/steam/genres",
      { language: "en" },
      { needsAuth: false }
    ).catch(() => [] as string[]),
  ]);
  return { tagIds: [...tagNames.keys()], genres };
};

const read = () => catalogueFacetCountsSublevel.get(KEY).catch(() => undefined);

/** The counts kept from the last run, or null before the first one finishes. */
export const getFacetCounts = async (): Promise<FacetCounts | null> =>
  (await read()) ?? null;

/** True when it counted anything. */
const run = async (): Promise<boolean> => {
  const previous = await read();
  const now = Date.now();
  if (!isFacetCountRunDue(previous, now, getHydraRateLimitedUntil(now))) {
    return false;
  }

  const { counts, asked, counted, rateLimited } = await runFacetCounts({
    previous,
    now,
    loadValues,
    count: countGames,
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

  await catalogueFacetCountsSublevel.put(KEY, counts);
  const left = counts.pending.tags.length + counts.pending.genres.length;
  const stop = rateLimited ? "stopped by Hydra's rate limit" : "failed";
  logger.log(
    `[FacetCounts] Counted ${counted} of ${asked} values asked, ${left} left for later` +
      (counts.retryAfter
        ? `; ${stop}, next run after ${new Date(counts.retryAfter).toISOString()}`
        : "")
  );
  return counted > 0;
};

/**
 * Counts the games per tag and genre with one search each (about 500
 * requests, two at a time and paced), at most once a day; values whose request
 * failed are asked for again the next time. A rate-limit reply ends the run
 * and starts a cooldown (see `runFacetCounts`). Says so when a run counted
 * anything.
 */
export const refreshFacetCounts = (): Promise<void> => {
  running ??= run()
    .then((counted) => {
      if (counted) WindowManager.sendToAppWindows(UPDATED_EVENT);
    })
    .catch((error) => logger.warn("[FacetCounts] Run failed", error))
    .finally(() => {
      running = null;
    });
  return running;
};
