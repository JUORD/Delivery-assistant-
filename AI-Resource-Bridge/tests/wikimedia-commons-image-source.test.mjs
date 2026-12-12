import test from "node:test";
import assert from "node:assert/strict";
import { createWikimediaCommonsImageSource } from "../src/search/providers/wikimedia-commons-image-source.mjs";

function body(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}

const request = {
  resourceType: "image",
  description: "blue car",
  requirements: [],
  verificationLevel: "medium",
  maxResults: 10
};

test("Wikimedia source uses secure transport and returns validated image metadata", async () => {
  let captured;
  const source = createWikimediaCommonsImageSource({
    transport: {
      async request(url, options) {
        captured = { url, options };
        return {
          status: 200,
          body: body({
            query: {
              pages: [{
                pageid: 123,
                title: "File:Blue car.png",
                imageinfo: [{
                  url: "https://upload.wikimedia.org/example/blue-car.png",
                  mime: "image/png",
                  size: 2048,
                  extmetadata: {
                    LicenseShortName: { value: "CC BY-SA 4.0" },
                    Artist: { value: "Example artist" },
                    ImageDescription: { value: "A blue car" }
                  }
                }]
              }]
            }
          })
        };
      }
    }
  });
  const results = await source.search(request);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, "wikimedia-123");
  assert.equal(results[0].metadata.license, "CC BY-SA 4.0");
  assert.equal(results[0].downloadUrl, "https://upload.wikimedia.org/example/blue-car.png");
  assert.equal(captured.options.maxBytes, 2 * 1024 * 1024);
  assert.ok(captured.options.headers["user-agent"].startsWith("DeliveryAssistant/0.1 ("));
  assert.equal(captured.options.maxRedirects, 2);
  assert.equal(new URL(captured.url).hostname, "commons.wikimedia.org");
});

test("Wikimedia source skips unsupported formats and oversized files", async () => {
  const source = createWikimediaCommonsImageSource({
    transport: {
      async request() {
        return {
          status: 200,
          body: body({
            query: { pages: [
              { pageid: 1, title: "File:Vector.svg", imageinfo: [{ url: "https://upload.wikimedia.org/a.svg", mime: "image/svg+xml", size: 10 }] },
              { pageid: 2, title: "File:Huge.png", imageinfo: [{ url: "https://upload.wikimedia.org/huge.png", mime: "image/png", size: 60 * 1024 * 1024 }] }
            ] }
          })
        };
      }
    }
  });
  assert.deepEqual(await source.search(request), []);
});

test("Wikimedia source does not query for non-image resource types", async () => {
  let called = false;
  const source = createWikimediaCommonsImageSource({
    transport: { async request() { called = true; throw new Error("must not run"); } }
  });
  assert.deepEqual(await source.search({ ...request, resourceType: "3d_model" }), []);
  assert.equal(called, false);
});

test("Wikimedia source rejects malformed response envelopes", async () => {
  const source = createWikimediaCommonsImageSource({
    transport: { async request() { return { status: 200, body: new TextEncoder().encode("not-json") }; } }
  });
  await assert.rejects(source.search(request), /invalid JSON/);
});

test("Wikimedia source forwards cancellation to secure transport", async () => {
  const controller = new AbortController();
  let receivedSignal;
  const source = createWikimediaCommonsImageSource({
    transport: {
      async request(_url, options) {
        receivedSignal = options.signal;
        return { status: 200, body: body({ query: { pages: [] } }) };
      }
    }
  });
  await source.search(request, { signal: controller.signal });
  assert.equal(receivedSignal, controller.signal);
});
