import type { FacetCounts } from "../../shared/catalogue-facets.js";
import { isHydraRateLimitError } from "../../shared/hydra-rate-limit.js";
import { getRateLimitPauseMs } from "./hydra-rate-limit.js";

export const FACET_COUNTS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Wait after a run that was rate-limited or failed, unless the API asks for longer. */
export const FACET_COUNTS_COOLDOWN_MS = 45 * 60 * 1000;
export const FACET_COUNTS_CONCURRENCY = 2;
/** Pause each worker takes between requests, so a full run stays gentle. */
export const FACET_COUNTS_PACE_MS = 250;
/** Failures in a row (other than the rate limit) that end a run: likely offline. */
const MAX_FAILURES_IN_A_ROW = 5;

export interface FacetFilter {
  tags?: number[];
  genres?: string[];
}

export interface FacetCountRunDeps {
  previous: FacetCounts | undefined;
  now: number;
  /** Every tag id and genre name to count on a full run. */
  loadValues: () => Promise<{ tagIds: string[]; genres: string[] }>;
  /** Games matching the filter; null or a throw is a failure. */
  count: (filter: FacetFilter) => Promise<number | null>;
  pause: (ms: number) => Promise<void>;
}

export interface FacetCountRunResult {
  counts: FacetCounts;
  /** Values a request was sent for. */
  asked: number;
  /** Values counted in this run. */
  counted: number;
  rateLimited: boolean;
}

/** Whether a run is due: counts missing, a day old, or with values left over, and no cooldown on. */
export const isFacetCountRunDue = (
  previous: FacetCounts | undefined,
  now: number,
  rateLimitedUntil: number | null
) => {
  if (rateLimitedUntil !== null && rateLimitedUntil > now) return false;
  if (!previous) return true;
  if (previous.retryAfter !== undefined && now < previous.retryAfter) {
    return false;
  }
  const isFresh = now - previous.checkedAt < FACET_COUNTS_MAX_AGE_MS;
  return (
    !isFresh ||
    previous.pending.tags.length > 0 ||
    previous.pending.genres.length > 0 ||
    previous.total === undefined
  );
};

/**
 * One run of the facet counts. A fresh set of counts only retries what is
 * pending; otherwise every value is counted again. The first rate-limit reply
 * ends the run: requests not yet sent are not sent, everything unfinished
 * stays pending, and the counts carry a `retryAfter` so no run starts before
 * it. Five failures in a row end it the same way.
 */
export const runFacetCounts = async ({
  previous,
  now,
  loadValues,
  count,
  pause,
}: FacetCountRunDeps): Promise<FacetCountRunResult> => {
  const isFresh =
    !!previous && now - previous.checkedAt < FACET_COUNTS_MAX_AGE_MS;
  let rateLimit: unknown = null;
  let failuresInARow = 0;
  let failed = false;
  let asked = 0;
  let counted = 0;
  const stopped = () =>
    rateLimit !== null || failuresInARow >= MAX_FAILURES_IN_A_ROW;

  const ask = async (filter: FacetFilter): Promise<number | null> => {
    asked++;
    try {
      const result = await count(filter);
      if (result === null) throw new Error("facet-count-missing");
      failuresInARow = 0;
      counted++;
      return result;
    } catch (error) {
      failed = true;
      if (isHydraRateLimitError(error)) rateLimit ??= error;
      else failuresInARow++;
      return null;
    }
  };

  const counts: FacetCounts = {
    checkedAt: isFresh ? previous.checkedAt : now,
    tags: { ...previous?.tags },
    genres: { ...previous?.genres },
    total: previous?.total,
    pending: { tags: [], genres: [] },
  };

  const values = isFresh
    ? { tagIds: previous.pending.tags, genres: previous.pending.genres }
    : await loadValues();

  const queue: ({ tag: string } | { genre: string })[] = [
    ...values.tagIds.map((tag) => ({ tag })),
    ...values.genres.map((genre) => ({ genre })),
  ];

  if (!isFresh || previous.total === undefined) {
    const total = await ask({});
    if (total !== null) counts.total = total;
  }

  const worker = async () => {
    while (!stopped()) {
      const item = queue.shift();
      if (!item) return;
      // A failed request keeps the last count and is asked for again later.
      if ("tag" in item) {
        const result = await ask({ tags: [Number(item.tag)] });
        if (result === null) counts.pending.tags.push(item.tag);
        else counts.tags[item.tag] = result;
      } else {
        const result = await ask({ genres: [item.genre] });
        if (result === null) counts.pending.genres.push(item.genre);
        else counts.genres[item.genre] = result;
      }
      if (queue.length > 0) await pause(FACET_COUNTS_PACE_MS);
    }
  };
  await Promise.all(Array.from({ length: FACET_COUNTS_CONCURRENCY }, worker));

  // Left unsent after the run stopped.
  for (const item of queue) {
    if ("tag" in item) counts.pending.tags.push(item.tag);
    else counts.pending.genres.push(item.genre);
  }

  if (failed) {
    counts.retryAfter =
      now +
      (rateLimit !== null
        ? getRateLimitPauseMs(rateLimit, FACET_COUNTS_COOLDOWN_MS, now)
        : FACET_COUNTS_COOLDOWN_MS);
  }

  return { counts, asked, counted, rateLimited: rateLimit !== null };
};
