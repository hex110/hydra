import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AxiosError, AxiosHeaders } from "axios";
import type { FacetCounts } from "../../shared/catalogue-facets.ts";

import {
  FACET_COUNTS_COOLDOWN_MS,
  FACET_COUNTS_MAX_AGE_MS,
  isFacetCountRunDue,
  runFacetCounts,
  type FacetFilter,
} from "./catalogue-facet-count-run.ts";

const HOUR = 60 * 60 * 1000;
const NOW = 100 * 24 * HOUR;

const rateLimited = (headers: Record<string, string> = {}) =>
  new AxiosError(
    "Request failed with status code 429",
    "ERR_BAD_REQUEST",
    {
      headers: new AxiosHeaders(),
    },
    undefined,
    {
      status: 429,
      statusText: "Too Many Requests",
      data: { message: "request/rate-limited" },
      headers,
      config: { headers: new AxiosHeaders() },
    }
  );

const counts = (overrides: Partial<FacetCounts> = {}): FacetCounts => ({
  checkedAt: NOW - HOUR,
  tags: {},
  genres: {},
  total: 1000,
  pending: { tags: [], genres: [] },
  ...overrides,
});

const values = {
  tagIds: Array.from({ length: 20 }, (_, index) => String(index + 1)),
  genres: ["Action", "Indie"],
};

const run = (
  count: (filter: FacetFilter) => Promise<number | null>,
  previous?: FacetCounts
) => {
  const requests: FacetFilter[] = [];
  const result = runFacetCounts({
    previous,
    now: NOW,
    loadValues: async () => values,
    count: (filter) => {
      requests.push(filter);
      return count(filter);
    },
    pause: async () => undefined,
  });
  return { result, requests };
};

describe("isFacetCountRunDue", () => {
  it("runs with no counts, with day-old counts and with values pending", () => {
    assert.equal(isFacetCountRunDue(undefined, NOW, null), true);
    assert.equal(
      isFacetCountRunDue(
        counts({ checkedAt: NOW - FACET_COUNTS_MAX_AGE_MS }),
        NOW,
        null
      ),
      true
    );
    assert.equal(
      isFacetCountRunDue(
        counts({ pending: { tags: ["1"], genres: [] } }),
        NOW,
        null
      ),
      true
    );
    assert.equal(isFacetCountRunDue(counts(), NOW, null), false);
  });

  it("waits out its own cooldown and the shared rate limit", () => {
    const pending = { tags: ["1"], genres: [] };
    assert.equal(
      isFacetCountRunDue(
        counts({ pending, retryAfter: NOW + HOUR }),
        NOW,
        null
      ),
      false
    );
    assert.equal(
      isFacetCountRunDue(counts({ pending, retryAfter: NOW }), NOW, null),
      true
    );
    assert.equal(isFacetCountRunDue(undefined, NOW, NOW + 1), false);
  });
});

describe("runFacetCounts", () => {
  it("counts everything and sets no cooldown when all goes well", async () => {
    const { result, requests } = run(async (filter) =>
      filter.tags ? filter.tags[0] : filter.genres ? 7 : 1234
    );
    const { counts: stored, counted, rateLimited: limited } = await result;

    assert.equal(requests.length, 23);
    assert.equal(counted, 23);
    assert.equal(limited, false);
    assert.equal(stored.total, 1234);
    assert.equal(stored.tags["20"], 20);
    assert.equal(stored.genres.Action, 7);
    assert.deepEqual(stored.pending, { tags: [], genres: [] });
    assert.equal(stored.retryAfter, undefined);
    assert.equal(stored.checkedAt, NOW);
  });

  it("stops at the first rate-limit reply and keeps the rest pending", async () => {
    let answered = 0;
    const { result, requests } = run(async () => {
      answered++;
      if (answered === 4) throw rateLimited();
      return 5;
    });
    const { counts: stored, counted, rateLimited: limited } = await result;

    assert.equal(limited, true);
    // The two workers each finish the request they had sent, then stop.
    assert.ok(requests.length <= 5, `sent ${requests.length}`);
    assert.equal(counted, requests.length - 1);
    const kept =
      Object.keys(stored.tags).length + Object.keys(stored.genres).length;
    const left = stored.pending.tags.length + stored.pending.genres.length;
    assert.equal(kept + left, 22);
    assert.equal(stored.retryAfter, NOW + FACET_COUNTS_COOLDOWN_MS);
  });

  it("honours a Retry-After longer than the cooldown", async () => {
    const { result } = run(async () => {
      throw rateLimited({ "retry-after": String(2 * 60 * 60) });
    });
    const { counts: stored, asked } = await result;

    assert.equal(asked, 1);
    assert.equal(stored.retryAfter, NOW + 2 * HOUR);
    assert.equal(stored.pending.tags.length, 20);
    assert.equal(stored.pending.genres.length, 2);
  });

  it("keeps the last counts and retries only what is pending", async () => {
    const previous = counts({
      tags: { "1": 10, "2": 20 },
      genres: { Action: 30 },
      pending: { tags: ["2"], genres: ["Action"] },
      retryAfter: NOW - 1,
    });
    const { result, requests } = run(async () => 99, previous);
    const { counts: stored } = await result;

    assert.deepEqual(requests, [{ tags: [2] }, { genres: ["Action"] }]);
    assert.deepEqual(stored.tags, { "1": 10, "2": 99 });
    assert.deepEqual(stored.genres, { Action: 99 });
    assert.equal(stored.checkedAt, previous.checkedAt);
    assert.equal(stored.retryAfter, undefined);
  });

  it("gives up after failures in a row and cools down", async () => {
    const { result, requests } = run(async () => null);
    const { counts: stored, counted } = await result;

    assert.equal(counted, 0);
    assert.ok(requests.length < 10, `sent ${requests.length}`);
    assert.equal(stored.pending.tags.length + stored.pending.genres.length, 22);
    assert.equal(stored.retryAfter, NOW + FACET_COUNTS_COOLDOWN_MS);
  });
});
