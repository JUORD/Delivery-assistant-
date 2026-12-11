import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultSearchCoordinator } from "../src/search/create-default-search-coordinator.mjs";

test("default coordinator requires native pinned networking", () => {
  assert.throws(() => createDefaultSearchCoordinator({}), /native single-hop HTTP client/);
  assert.throws(() => createDefaultSearchCoordinator({
    nativeHttpClient: { executeOnce: async () => ({}), cancel() {} }
  }), /native DNS resolver/);
});

test("default coordinator registers the real Wikimedia image source", async () => {
  let called = false;
  const coordinator = createDefaultSearchCoordinator({
    nativeDnsResolver: async hostname => {
      assert.equal(hostname, "commons.wikimedia.org");
      return ["8.8.8.8"];
    },
    nativeHttpClient: {
      async executeOnce(request) {
        called = true;
        assert.equal(request.hostname, "commons.wikimedia.org");
        assert.deepEqual(request.pinnedAddresses, ["8.8.8.8"]);
        assert.equal(request.automaticRedirects, false);
        return {
          status: 200,
          headers: {},
          body: new TextEncoder().encode(JSON.stringify({ query: { pages: [] } }))
        };
      },
      cancel() {}
    }
  });
  const result = await coordinator.search({
    resourceType: "image",
    description: "test image",
    requirements: [],
    verificationLevel: "medium",
    maxResults: 5
  });
  assert.equal(called, true);
  assert.deepEqual(result.sourcesAttempted, ["wikimedia-commons"]);
  assert.deepEqual(result.candidates, []);
});
