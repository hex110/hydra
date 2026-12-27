import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveResumedProgress } from "./js-http-downloader-helpers.js";

const resumed = {
  progress: 0,
  bytesDownloaded: 40,
  fileSize: 0,
  savedFileSize: 100,
};

describe("resolveResumedProgress", () => {
  it("uses the saved size until the server gives one", () => {
    assert.equal(resolveResumedProgress(resumed), 0.4);
  });

  it("keeps the live progress once the size is known", () => {
    assert.equal(
      resolveResumedProgress({ ...resumed, progress: 0.2, fileSize: 200 }),
      0.2
    );
    assert.equal(resolveResumedProgress({ ...resumed, fileSize: 200 }), 0);
  });

  it("stays at 0 without a saved size", () => {
    for (const savedFileSize of [0, null, undefined]) {
      assert.equal(resolveResumedProgress({ ...resumed, savedFileSize }), 0);
    }
  });

  it("never reports an unconfirmed download as complete", () => {
    for (const bytesDownloaded of [100, 150]) {
      assert.ok(resolveResumedProgress({ ...resumed, bytesDownloaded }) < 1);
    }
  });

  it("keeps a completed download at 100%", () => {
    assert.equal(resolveResumedProgress({ ...resumed, progress: 1 }), 1);
  });
});
