import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AxiosError, AxiosHeaders } from "axios";

import {
  getHydraRateLimitedUntil,
  noteHydraRateLimit,
  resetHydraRateLimit,
} from "./hydra-rate-limit.ts";

const MINUTE = 60_000;

const rateLimited = (headers: Record<string, string> = {}) =>
  new AxiosError(
    "Request failed with status code 429",
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      status: 429,
      statusText: "Too Many Requests",
      data: { message: "request/rate-limited" },
      headers,
      config: { headers: new AxiosHeaders() },
    }
  );

describe("Hydra rate limit state", () => {
  afterEach(resetHydraRateLimit);

  it("is off until a rate-limit reply is noted", () => {
    assert.equal(getHydraRateLimitedUntil(0), null);
    noteHydraRateLimit(new Error("Network Error"), 0);
    assert.equal(getHydraRateLimitedUntil(0), null);
  });

  it("holds background jobs off for two minutes by default", () => {
    noteHydraRateLimit(rateLimited(), 0);
    assert.equal(getHydraRateLimitedUntil(MINUTE), 2 * MINUTE);
    assert.equal(getHydraRateLimitedUntil(2 * MINUTE), null);
  });

  it("honours a longer Retry-After", () => {
    noteHydraRateLimit(rateLimited({ "retry-after": "600" }), 0);
    assert.equal(getHydraRateLimitedUntil(0), 10 * MINUTE);
  });

  it("never shortens a pause already on", () => {
    noteHydraRateLimit(rateLimited({ "retry-after": "600" }), 0);
    noteHydraRateLimit(rateLimited(), MINUTE);
    assert.equal(getHydraRateLimitedUntil(MINUTE), 10 * MINUTE);
  });
});
