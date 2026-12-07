import { isHydraRateLimitError } from "../../shared/hydra-rate-limit.js";
import { getRetryAfterMs } from "./achievements/retry-after.js";

/** How long background jobs hold off when the reply names no delay. */
const DEFAULT_PAUSE_MS = 2 * 60 * 1000;
const MAX_PAUSE_MS = 6 * 60 * 60 * 1000;

let limitedUntil = 0;

/** The pause a rate-limit reply asks for: its Retry-After, at least `minimumMs`. */
export const getRateLimitPauseMs = (error: unknown, minimumMs: number) =>
  Math.min(Math.max(getRetryAfterMs(error), minimumMs), MAX_PAUSE_MS);

/**
 * Remembers a rate-limit reply from Hydra's API, so background jobs that fan
 * out over the search (facet counts, the recommender) skip their requests
 * until it has passed. Requests the user asks for are never held back.
 */
export const noteHydraRateLimit = (error: unknown, now = Date.now()) => {
  if (!isHydraRateLimitError(error)) return;
  limitedUntil = Math.max(
    limitedUntil,
    now + getRateLimitPauseMs(error, DEFAULT_PAUSE_MS)
  );
};

/** Until when background jobs should leave Hydra's search alone; null when they need not. */
export const getHydraRateLimitedUntil = (now = Date.now()) =>
  limitedUntil > now ? limitedUntil : null;

export const resetHydraRateLimit = () => {
  limitedUntil = 0;
};
