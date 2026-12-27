import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { refreshByHost } from "./refresh-by-host.js";

const source = (host: string, name = "a") => ({
  url: `https://${host}/${name}.json`,
});

const failOnError = (_source: unknown, error: unknown) => {
  throw error;
};

describe("refreshByHost", () => {
  it("doesn't hold up other hosts while one is slow", async () => {
    let releaseSlow = () => {};
    const slow = new Promise<void>((resolve) => (releaseSlow = resolve));
    const done: string[] = [];

    const run = refreshByHost(
      [source("slow.example"), source("b.example"), source("c.example")],
      async ({ url }) => {
        if (url.includes("slow")) await slow;
        done.push(new URL(url).host);
      },
      failOnError
    );
    await nextTurn();
    assert.deepEqual(done, ["b.example", "c.example"]);

    releaseSlow();
    await run;
    assert.deepEqual(done, ["b.example", "c.example", "slow.example"]);
  });

  it("asks each host for one source at a time and at most four hosts", async () => {
    const perHost = new Map<string, number>();
    let running = 0;
    let mostRunning = 0;
    const seen: string[] = [];
    const sources = ["a", "b", "c", "d", "e", "f"].flatMap((host) => [
      source(`${host}.example`, "1"),
      source(`${host}.example`, "2"),
    ]);

    await refreshByHost(
      sources,
      async ({ url }) => {
        const { host } = new URL(url);
        const onHost = (perHost.get(host) ?? 0) + 1;
        assert.equal(onHost, 1);
        perHost.set(host, onHost);
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await nextTurn();
        running -= 1;
        perHost.set(host, 0);
        seen.push(url);
      },
      failOnError
    );

    assert.equal(mostRunning, 4);
    assert.deepEqual([...seen].sort(), sources.map(({ url }) => url).sort());
  });

  it("reports a source that throws and goes on", async () => {
    const failed: string[] = [];
    const done: string[] = [];

    await refreshByHost(
      [
        source("a.example", "1"),
        source("a.example", "2"),
        { url: "not a url" },
      ],
      async ({ url }) => {
        if (url.endsWith("1.json")) throw new Error("disk full");
        done.push(url);
      },
      ({ url }) => failed.push(url)
    );

    assert.deepEqual(failed, ["https://a.example/1.json"]);
    assert.deepEqual(done.sort(), ["https://a.example/2.json", "not a url"]);
  });
});
