import { isHydraRateLimitError } from "../../shared/hydra-rate-limit.js";

/** How long background jobs hold off when the reply names no delay. */
const DEFAULT_PAUSE_MS = 2 * 60 * 1000;
const MAX_PAUSE_MS = 6 * 60 * 60 * 1000;

let limitedUntil = 0;

/** Retry-After in ms (seconds or an HTTP date); 0 when absent. No axios import: tests stub it. */
const getRetryAfterMs = (error: unknown, now: number) => {
  const headers = (error as { response?: { headers?: unknown } } | null)
    ?.response?.headers as Record<string, unknown> | undefined;
  const value = headers?.["retry-after"];
  if (typeof value === "number") return value * 1000;
  if (typeof value !== "string") return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date - now : 0;
};

/** The pause a rate-limit reply asks for: its Retry-After, at least `minimumMs`. */
export const getRateLimitPauseMs = (
  error: unknown,
  minimumMs: number,
  now = Date.now()
) => Math.min(Math.max(getRetryAfterMs(error, now), minimumMs), MAX_PAUSE_MS);

/**
 * Remembers a rate-limit reply from Hydra's API, so background jobs that fan
 * out over the search (facet counts, the recommender) skip their requests
 * until it has passed. Requests the user asks for are never held back.
 */
export const noteHydraRateLimit = (error: unknown, now = Date.now()) => {
  if (!isHydraRateLimitError(error)) return;
  limitedUntil = Math.max(
    limitedUntil,
    now + getRateLimitPauseMs(error, DEFAULT_PAUSE_MS, now)
  );
};

/** Until when background jobs should leave Hydra's search alone; null when they need not. */
export const getHydraRateLimitedUntil = (now = Date.now()) =>
  limitedUntil > now ? limitedUntil : null;

export const resetHydraRateLimit = () => {
  limitedUntil = 0;
};
