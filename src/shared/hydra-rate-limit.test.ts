import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { isHydraRateLimitError } from "./hydra-rate-limit.ts";

describe("isHydraRateLimitError", () => {
  it("reads an HTTP 429 or its body as the rate limit", () => {
    assert.equal(isHydraRateLimitError({ response: { status: 429 } }), true);
    assert.equal(
      isHydraRateLimitError({
        response: { status: 400, data: { message: "request/rate-limited" } },
      }),
      true
    );
  });

  it("reads the message the IPC bridge passes to the renderer", () => {
    assert.equal(
      isHydraRateLimitError(
        new Error(
          "Error invoking remote method 'hydraApiCall': Error: request/rate-limited"
        )
      ),
      true
    );
    assert.equal(
      isHydraRateLimitError(new Error("Request failed with status code 429")),
      true
    );
  });

  it("leaves other failures alone", () => {
    assert.equal(isHydraRateLimitError(null), false);
    assert.equal(isHydraRateLimitError("request/rate-limited"), false);
    assert.equal(isHydraRateLimitError({ response: { status: 500 } }), false);
    assert.equal(isHydraRateLimitError(new Error("Network Error")), false);
    assert.equal(
      isHydraRateLimitError(new Error("Request failed with status code 4290")),
      false
    );
  });
});
