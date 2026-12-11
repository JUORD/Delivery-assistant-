import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultSearchCoordinator, createDefaultWikimediaImageInspector } from "../src/search/create-default-search-coordinator.mjs";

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


test("default Wikimedia inspector uses the native DNS-pinned transport", async () => {
  let requestSeen = false;
  const inspector = createDefaultWikimediaImageInspector({
    nativeDnsResolver: async hostname => {
      assert.equal(hostname, "upload.wikimedia.org");
      return ["8.8.8.8"];
    },
    nativeHttpClient: {
      async executeOnce(request) {
        requestSeen = true;
        assert.equal(request.hostname, "upload.wikimedia.org");
        assert.deepEqual(request.pinnedAddresses, ["8.8.8.8"]);
        assert.equal(request.method, "HEAD");
        return {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": "1024" },
          body: new Uint8Array(0)
        };
      },
      cancel() {}
    }
  });
  const result = await inspector.inspect({
    id: "wikimedia-77",
    sourceId: "wikimedia-commons",
    title: "test photo.jpg",
    downloadUrl: "https://upload.wikimedia.org/example/photo.jpg",
    format: "jpg",
    fileSizeBytes: 1024,
    metadata: {}
  });
  assert.equal(requestSeen, true);
  assert.equal(result.binding.expectedExtension, "jpg");
});
