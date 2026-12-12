import test from "node:test";
import assert from "node:assert/strict";
import { createWikimediaImageInspector } from "../src/search/providers/wikimedia-image-inspector.mjs";

const candidate = {
  id: "wikimedia-123",
  sourceId: "wikimedia-commons",
  title: "Blue car.png",
  downloadUrl: "https://upload.wikimedia.org/example/blue-car.png",
  format: "png",
  fileSizeBytes: 2048,
  metadata: { resourceType: "image", license: "CC BY-SA 4.0" }
};

function inspector(response, capture) {
  return createWikimediaImageInspector({
    transport: {
      async request(url, options) {
        capture?.(url, options);
        return response;
      }
    }
  });
}

test("inspector uses bounded secure HEAD and returns a trusted binding", async () => {
  let captured;
  const service = inspector({
    status: 200,
    finalUrl: candidate.downloadUrl,
    headers: { "content-type": "image/png", "content-length": "2048" },
    body: new Uint8Array(0)
  }, (url, options) => { captured = { url, options }; });
  const result = await service.inspect(candidate);
  assert.equal(captured.url, candidate.downloadUrl);
  assert.equal(captured.options.method, "HEAD");
  assert.equal(captured.options.maxBytes, 1);
  assert.ok(captured.options.headers["user-agent"].startsWith("DeliveryAssistant/0.1 ("));
  assert.equal(result.binding.expectedExtension, "png");
  assert.equal(result.binding.maxBytes, 2048);
  assert.equal(result.metadata.license, "CC BY-SA 4.0");
});

test("inspector rejects mismatched sizes and unsupported MIME", async () => {
  const mismatch = inspector({
    status: 200, finalUrl: candidate.downloadUrl,
    headers: { "content-type": "image/png", "content-length": "2049" },
    body: new Uint8Array(0)
  });
  await assert.rejects(mismatch.inspect(candidate), /does not match/);

  const unsupported = inspector({
    status: 200, finalUrl: candidate.downloadUrl,
    headers: { "content-type": "image/svg+xml", "content-length": "2048" },
    body: new Uint8Array(0)
  });
  await assert.rejects(unsupported.inspect(candidate), /MIME type is not supported/);
});

test("inspector rejects redirects that are not successfully resolved by secure transport", async () => {
  const service = inspector({
    status: 302, finalUrl: candidate.downloadUrl,
    headers: { location: "https://other.example/file.png" },
    body: new Uint8Array(0)
  });
  await assert.rejects(service.inspect(candidate), /valid HEAD response/);
});

test("inspector rejects candidates with an invalid source or size", async () => {
  const service = inspector({ status: 200, finalUrl: candidate.downloadUrl, headers: {}, body: new Uint8Array(0) });
  await assert.rejects(service.inspect({ ...candidate, sourceId: "other" }), /candidate is invalid/);
  await assert.rejects(service.inspect({ ...candidate, fileSizeBytes: 80 * 1024 * 1024 }), /candidate is invalid/);
});
