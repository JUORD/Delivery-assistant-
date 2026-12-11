import test from "node:test";
import assert from "node:assert/strict";
import { createLocalResourceLookupService } from "../src/storage/local-resource-lookup-service.mjs";

const id = "local-abcdefghijklmnop";
const row = Object.freeze({
  local_resource_id: id,
  candidate_id: "candidate-1",
  source_id: "demo-catalog",
  source_url: "https://cdn.example/model.glb",
  display_name: "model.glb",
  media_type: "model/gltf-binary",
  extension: "glb",
  byte_size: 512,
  sha256: "a".repeat(64),
  relative_path: `resources/${id}.glb`,
  created_at: 1,
  updated_at: 2,
  verified_at: 2
});
const validFile = Object.freeze({
  state: "AVAILABLE",
  localResourceId: id,
  relativePath: row.relative_path,
  byteCount: row.byte_size,
  sha256: row.sha256,
  validatedExtension: row.extension,
  contentType: row.media_type
});

function harness({ rowValue = row, fileResult = validFile, failVerify = false } = {}) {
  const calls = [];
  const repository = {
    async getAvailableResource(localResourceId) {
      calls.push(["get", localResourceId]);
      return rowValue;
    },
    async markUnavailable(input) { calls.push(["unavailable", input]); }
  };
  const storageClient = {
    async verifyCommittedResource(input) {
      calls.push(["verify", input]);
      if (failVerify) throw new Error("native verification unavailable");
      return fileResult;
    }
  };
  return { service: createLocalResourceLookupService({ repository, storageClient }), calls };
}

test("returns only AVAILABLE metadata after native file integrity verification", async () => {
  const h = harness();
  const result = await h.service.getLocalResource(id);
  assert.equal(result.state, "AVAILABLE");
  assert.equal(result.localResourceId, id);
  assert.equal(result.sha256, row.sha256);
  assert.deepEqual(h.calls.map(call => call[0]), ["get", "verify"]);
  assert.equal(h.calls[1][1].expectedByteCount, row.byte_size);
});

test("returns null for missing file and moves the database row out of AVAILABLE", async () => {
  const h = harness({ fileResult: { state: "MISSING", localResourceId: id } });
  assert.equal(await h.service.getLocalResource(id), null);
  assert.deepEqual(h.calls[2], ["unavailable", {
    localResourceId: id, state: "MISSING", errorCode: "RESOURCE_FILE_MISSING"
  }]);
});

test("quarantines a file with invalid signature or digest", async () => {
  const h = harness({ fileResult: { state: "QUARANTINED", localResourceId: id } });
  assert.equal(await h.service.getLocalResource(id), null);
  assert.deepEqual(h.calls[2], ["unavailable", {
    localResourceId: id, state: "QUARANTINED", errorCode: "RESOURCE_INTEGRITY_FAILED"
  }]);
});

test("quarantines any mismatch between native verification and SQLite metadata", async () => {
  const h = harness({ fileResult: { ...validFile, sha256: "b".repeat(64) } });
  assert.equal(await h.service.getLocalResource(id), null);
  assert.equal(h.calls[2][1].errorCode, "RESOURCE_METADATA_MISMATCH");
});

test("does not return metadata when native integrity verification itself fails", async () => {
  const h = harness({ failVerify: true });
  await assert.rejects(h.service.getLocalResource(id), /native verification unavailable/);
  assert.equal(h.calls.some(call => call[0] === "unavailable"), false);
});

test("returns null without filesystem access when no AVAILABLE row exists", async () => {
  const h = harness({ rowValue: null });
  assert.equal(await h.service.getLocalResource(id), null);
  assert.deepEqual(h.calls, [["get", id]]);
});

test("rejects malformed opaque identifiers before SQLite access", async () => {
  const h = harness();
  await assert.rejects(h.service.getLocalResource("../escape"), /ID format is invalid/);
  assert.equal(h.calls.length, 0);
});

test("quarantines malformed SQLite metadata before invoking native storage", async () => {
  const h = harness({ rowValue: { ...row, relative_path: "resources/../../outside.glb" } });
  assert.equal(await h.service.getLocalResource(id), null);
  assert.equal(h.calls.some(call => call[0] === "verify"), false);
  assert.deepEqual(h.calls[1], ["unavailable", {
    localResourceId: id, state: "QUARANTINED", errorCode: "RESOURCE_METADATA_INVALID"
  }]);
});
