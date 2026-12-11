import test from "node:test";
import assert from "node:assert/strict";
import { createDownloadApprovalGate } from "../src/security/download-approval-gate.mjs";
import { createApprovedDownloadExecutor } from "../src/security/approved-download-executor.mjs";

const binding = Object.freeze({
  candidateId: "candidate-42",
  inspectedUrl: "https://cdn.example/assets/model.glb",
  expectedExtension: "glb",
  maxBytes: 1024 * 1024
});
const destination = Object.freeze({
  url: binding.inspectedUrl,
  hostname: "cdn.example",
  addresses: Object.freeze(["93.184.216.34"])
});
const goodResponse = Object.freeze({
  status: 200,
  headers: Object.freeze({ "content-type": "model/gltf-binary" }),
  tempFileToken: "resource-test-token.part",
  byteCount: 128,
  sha256: "a".repeat(64),
  contentType: "model/gltf-binary",
  validatedExtension: "glb"
});

function harness({ guardResult = destination, response = goodResponse } = {}) {
  let tokens = 0;
  let downloads = 0;
  const deleted = [];
  const gate = createDownloadApprovalGate({
    tokenFactory: () => "trusted-token-" + String(++tokens).padStart(32, "0")
  });
  const requests = [];
  const executor = createApprovedDownloadExecutor({
    gate,
    guard: { async validate(url) {
      assert.equal(url, binding.inspectedUrl);
      return guardResult;
    } },
    nativeClient: {
      async downloadToTempFile(request) {
        downloads += 1;
        requests.push(request);
        return response;
      },
      deleteTempFile(token) { deleted.push(token); return true; }
    }
  });
  return { executor, requests, downloads: () => downloads, deleted };
}

test("revalidates the inspected URL and performs a single pinned native GET after approval", async () => {
  const h = harness();
  const result = await h.executor.approveAndDownload(binding);
  assert.equal(h.downloads(), 1);
  assert.equal(result.candidateId, binding.candidateId);
  assert.equal(result.tempFileToken, goodResponse.tempFileToken);
  assert.equal(h.requests[0].url, binding.inspectedUrl);
  assert.deepEqual(h.requests[0].pinnedAddresses, ["93.184.216.34"]);
  assert.equal(h.requests[0].automaticRedirects, false);
  assert.equal(h.requests[0].expectedExtension, "glb");
});

test("rejects a changed URL or an unsafe revalidated destination before native I/O", async () => {
  const h = harness({ guardResult: { ...destination, url: "https://evil.example/model.glb" } });
  await assert.rejects(h.executor.approveAndDownload(binding), /safely revalidated/);
  assert.equal(h.downloads(), 0);
});

test("rejects redirects and never follows them automatically", async () => {
  const h = harness({ response: { status: 302, headers: { location: "https://other.example/model.glb" } } });
  await assert.rejects(h.executor.approveAndDownload(binding), /validated temporary file/);
  assert.equal(h.downloads(), 1);
  assert.equal(h.requests[0].automaticRedirects, false);
});

test("cleans a temporary file when native metadata violates the inspected binding", async () => {
  const h = harness({ response: { ...goodResponse, validatedExtension: "png" } });
  await assert.rejects(h.executor.approveAndDownload(binding), /validated temporary file/);
  assert.deepEqual(h.deleted, [goodResponse.tempFileToken]);
});

test("rejects an invalid binding before DNS or native calls", async () => {
  const h = harness();
  await assert.rejects(h.executor.approveAndDownload({ ...binding, maxBytes: 0 }), /binding is invalid/);
  assert.equal(h.downloads(), 0);
});
