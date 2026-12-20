import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DownloadSource } from "@types";
import {
  mergeSyncedDownloadSources,
  withDownloadSourcesWriteLock,
} from "./merge-synced-download-sources.js";

const source = (id: string, fingerprint: string) =>
  ({
    id,
    url: `https://${id}.example/source.json`,
    fingerprint,
  }) as unknown as DownloadSource;

const memoryStore = (sources: DownloadSource[]) => {
  const map = new Map(sources.map((item) => [item.id, item]));
  return {
    map,
    get: async (id: string) => map.get(id),
    put: async (id: string, value: DownloadSource) => {
      map.set(id, value);
    },
  };
};

describe("mergeSyncedDownloadSources", () => {
  it("updates stored sources with the API's fingerprint and keeps local fields", async () => {
    const stored = { ...source("a", "old"), isRemote: true } as DownloadSource;
    const store = memoryStore([stored]);

    const updated = await mergeSyncedDownloadSources(store, [
      source("a", "new"),
    ]);

    assert.equal(updated, 1);
    assert.equal(store.map.get("a")?.fingerprint, "new");
    assert.equal(store.map.get("a")?.isRemote, true);
  });

  it("does not bring back a source removed while the request ran", async () => {
    const store = memoryStore([source("a", "old")]);
    store.map.delete("a");

    const updated = await mergeSyncedDownloadSources(store, [
      source("a", "new"),
    ]);

    assert.equal(updated, 0);
    assert.equal(store.map.has("a"), false);
  });
});

describe("withDownloadSourcesWriteLock", () => {
  it("runs writes one at a time, in order, even after a failure", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withDownloadSourcesWriteLock(async () => {
      await gate;
      order.push("first");
    });
    const failing = withDownloadSourcesWriteLock(async () => {
      order.push("failing");
      throw new Error("boom");
    });
    const last = withDownloadSourcesWriteLock(async () => {
      order.push("last");
    });

    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(order, []);
    release();
    await first;
    await assert.rejects(failing, /boom/);
    await last;

    assert.deepEqual(order, ["first", "failing", "last"]);
  });
});
