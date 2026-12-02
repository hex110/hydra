import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  UniverseLanServerManager,
  type ServerHandle,
  type ServerLaunch,
} from "./universe-lan-server.ts";

const fakeLaunch = (id: string, events: string[]) => {
  const handles: { alive: boolean }[] = [];
  const launch: ServerLaunch = {
    id,
    start: async () => {
      const state = { alive: true };
      handles.push(state);
      events.push(`start ${id}`);
      const handle: ServerHandle = {
        isAlive: () => state.alive,
        stop: async () => {
          state.alive = false;
          events.push(`stop ${id}`);
        },
      };
      return handle;
    },
  };
  return { launch, handles };
};

describe("UniverseLanServerManager", () => {
  it("runs one server while any game holds it", async () => {
    const events: string[] = [];
    const manager = new UniverseLanServerManager();
    const { launch } = fakeLaunch("1.148.3", events);

    assert.equal(await manager.acquire("game:a", launch), "started");
    assert.equal(await manager.acquire("game:b", launch), "shared");
    await manager.release("game:a");
    assert.deepEqual(events, ["start 1.148.3"]);
    await manager.release("game:b");
    assert.deepEqual(events, ["start 1.148.3", "stop 1.148.3"]);
    assert.equal(manager.runningId, null);
  });

  it("never replaces a server another running game uses", async () => {
    const events: string[] = [];
    const manager = new UniverseLanServerManager();

    await manager.acquire("game:a", fakeLaunch("1.148.3", events).launch);
    assert.equal(
      await manager.acquire("game:b", fakeLaunch("1.104.2", events).launch),
      "busy"
    );
    assert.deepEqual(manager.holderKeys, ["game:a"]);
    assert.deepEqual(events, ["start 1.148.3"]);
  });

  it("switches servers when the same game relaunches with another build", async () => {
    const events: string[] = [];
    const manager = new UniverseLanServerManager();

    await manager.acquire("game:a", fakeLaunch("old", events).launch);
    assert.equal(
      await manager.acquire("game:a", fakeLaunch("new", events).launch),
      "started"
    );
    assert.deepEqual(events, ["start old", "stop old", "start new"]);
  });

  it("starts a server again after it died", async () => {
    const events: string[] = [];
    const manager = new UniverseLanServerManager();
    const { launch, handles } = fakeLaunch("x", events);

    await manager.acquire("game:a", launch);
    handles[0].alive = false;
    assert.equal(await manager.acquire("game:b", launch), "started");
    assert.deepEqual(events, ["start x", "start x"]);
  });

  it("forgets the holder when the server cannot start", async () => {
    const manager = new UniverseLanServerManager();
    await assert.rejects(
      manager.acquire("game:a", {
        id: "x",
        start: async () => {
          throw new Error("no wine");
        },
      })
    );
    assert.deepEqual(manager.holderKeys, []);
  });

  it("stops everything when Hydra quits", async () => {
    const events: string[] = [];
    const manager = new UniverseLanServerManager();
    const { launch } = fakeLaunch("x", events);
    await manager.acquire("game:a", launch);
    await manager.acquire("game:b", launch);

    await manager.stopAll();
    assert.deepEqual(events, ["start x", "stop x"]);
    assert.deepEqual(manager.holderKeys, []);
  });
});
