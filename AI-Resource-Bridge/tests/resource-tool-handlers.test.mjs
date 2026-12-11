import test from "node:test";
import assert from "node:assert/strict";
import { createResourceToolHandlers } from "../src/dispatcher/resource-tool-handlers.mjs";
import { createToolDispatcher } from "../src/dispatcher/tool-dispatcher.mjs";

const candidate = Object.freeze({
  id: "candidate-123", sourceId: "trusted-source", title: "Verified model",
  pageUrl: "https://catalog.example/item/123", downloadUrl: "https://cdn.example/files/model.glb",
  format: "glb", fileSizeBytes: 1024, metadata: Object.freeze({ license: "CC0" }),
  evidence: Object.freeze([{ requirementKey: "format", status: "confirmed" }]),
  discoveredAt: "2026-12-11T00:00:00.000Z"
});

function setup() {
  const calls = [];
  const handlers = createResourceToolHandlers({
    searchCoordinator: {
      async search(request) {
        calls.push(["search", request]);
        return { candidates: [candidate], sourcesAttempted: ["trusted-source"], warnings: [], errors: [] };
      }
    },
    async inspectCandidate(item) {
      calls.push(["inspect", item.id]);
      return {
        binding: { candidateId: item.id, inspectedUrl: "https://cdn.example/files/model.glb", expectedExtension: "glb", maxBytes: 1024 * 1024 },
        metadata: { sourceId: item.sourceId, displayName: "model.glb" },
        summary: { contentType: "model/gltf-binary" }
      };
    },
    async downloadResource(binding, metadata) {
      calls.push(["download", binding.candidateId, metadata.displayName]);
      return { localResourceId: "local-abcdefghijklmnop", state: "AVAILABLE" };
    },
    localResourceAccessService: {
      async createHandle(id) {
        calls.push(["handle", id]);
        return {
          handleId: "handle-abcdefghijklmnop", displayName: "model.glb",
          contentType: "model/gltf-binary", extension: "glb", byteSize: 1024,
          sha256: "a".repeat(64), expiresAt: 500000, access: "read-only"
        };
      },
      async readChunk(handleId, offset, maxBytes) {
        calls.push(["read", handleId, offset, maxBytes]);
        const byteCount = Math.min(maxBytes, 1024 - offset);
        const dataBase64 = Buffer.from(new Uint8Array(byteCount).fill(97)).toString("base64");
        return { handleId, offset, byteCount, dataBase64, eof: offset + byteCount === 1024 };
      },
      async revokeHandle(handleId) {
        calls.push(["revoke", handleId]);
        return true;
      }
    },
    now: () => 100000
  });
  return { handlers, calls };
}

test("search exposes safe candidate metadata but never the direct download URL", async () => {
  const { handlers } = setup();
  const result = await handlers.search_resources({ description: "model", maxResults: 5 });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].candidateId, candidate.id);
  assert.equal("downloadUrl" in result.candidates[0], false);
});

test("inspection only accepts candidates from the active search cache", async () => {
  const { handlers, calls } = setup();
  await assert.rejects(handlers.inspect_resource({ candidateId: candidate.id }), /unknown or expired/);
  await handlers.search_resources({ description: "model", maxResults: 5 });
  const result = await handlers.inspect_resource({ candidateId: candidate.id });
  assert.equal(result.inspected, true);
  assert.equal(result.format, "glb");
  assert.equal(calls.filter(call => call[0] === "inspect").length, 1);
});

test("download requires a fresh successful inspection and consumes its binding once", async () => {
  const { handlers, calls } = setup();
  await handlers.search_resources({ description: "model", maxResults: 5 });
  await assert.rejects(handlers.download_resource({ candidateId: candidate.id }), /inspected again/);
  await handlers.inspect_resource({ candidateId: candidate.id });
  const result = await handlers.download_resource({ candidateId: candidate.id });
  assert.equal(result.state, "AVAILABLE");
  await assert.rejects(handlers.download_resource({ candidateId: candidate.id }), /inspected again/);
  assert.equal(calls.filter(call => call[0] === "download").length, 1);
});

test("local lookup returns only a short-lived opaque read-only handle", async () => {
  const { handlers } = setup();
  const result = await handlers.get_local_resource({ localResourceId: "local-abcdefghijklmnop" });
  assert.equal(result.found, true);
  assert.equal(result.access, "read-only");
  assert.equal(result.transfer, "application-managed-chunks");
  assert.equal(result.maxChunkBytes, 64 * 1024);
  assert.equal("relativePath" in result, false);
  assert.equal("sourceUrl" in result, false);
});

test("local resource reads are sequential and bounded to at most 64 KiB", async () => {
  const { handlers, calls } = setup();
  const handle = await handlers.get_local_resource({ localResourceId: "local-abcdefghijklmnop" });
  const first = await handlers.read_local_resource({ handleId: handle.handleId, offset: 0, maxBytes: 16 });
  assert.equal(first.byteCount, 16);
  assert.equal(first.eof, false);
  assert.equal(Buffer.from(first.dataBase64, "base64").length, 16);
  await assert.rejects(handlers.read_local_resource({ handleId: handle.handleId, offset: 0, maxBytes: 16 }), /sequentially/);
  const final = await handlers.read_local_resource({ handleId: handle.handleId, offset: 16, maxBytes: 2048 });
  assert.equal(final.byteCount, 1008);
  assert.equal(final.eof, true);
  assert.equal(calls.filter(call => call[0] === "read").length, 2);
  assert.equal(calls[2][3], 16);
  assert.equal(calls[3][3], 1008);
  assert.equal("relativePath" in first, false);
});

test("local resource handles can be explicitly released", async () => {
  const { handlers, calls } = setup();
  const handle = await handlers.get_local_resource({ localResourceId: "local-abcdefghijklmnop" });
  const result = await handlers.release_local_resource({ handleId: handle.handleId });
  assert.equal(result.released, true);
  await assert.rejects(handlers.read_local_resource({ handleId: handle.handleId, offset: 0 }), /unknown or expired/);
  assert.equal(calls.some(call => call[0] === "revoke" && call[1] === handle.handleId), true);
});

test("dispatcher requires trusted user authorization before invoking download handler", async () => {
  const { handlers, calls } = setup();
  await handlers.search_resources({ description: "model", maxResults: 5 });
  await handlers.inspect_resource({ candidateId: candidate.id });
  const denied = createToolDispatcher({ handlers, authorizeDownload: async () => false });
  const deniedResult = await denied({ id: "call-1", name: "download_resource", arguments: { candidateId: candidate.id } });
  assert.equal(deniedResult.isError, true);
  assert.equal(deniedResult.result.error.code, "USER_CONFIRMATION_REQUIRED");
  assert.equal(calls.some(call => call[0] === "download"), false);
  const allowed = createToolDispatcher({ handlers, authorizeDownload: async () => true });
  const allowedResult = await allowed({ id: "call-2", name: "download_resource", arguments: { candidateId: candidate.id } });
  assert.equal(allowedResult.isError, false);
  assert.equal(calls.filter(call => call[0] === "download").length, 1);
});
