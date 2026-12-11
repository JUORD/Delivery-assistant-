import test from "node:test";
import assert from "node:assert/strict";
import { createResourceRepository } from "../src/storage/resource-repository.mjs";

const operationId = "op-abcdefghijklmnop";
const localResourceId = "local-abcdefghijklmnop";
const resource = {
  localResourceId,
  candidateId: "candidate-1",
  sourceId: "demo-catalog",
  sourceUrl: "https://cdn.example/model.glb",
  displayName: "model.glb",
  mediaType: "model/gltf-binary",
  extension: "glb",
  byteSize: 512,
  sha256: "a".repeat(64),
  relativePath: "resources/local-abcdefghijklmnop.glb"
};

function harness({ changes = 1, firstRow = null, rows = [] } = {}) {
  const calls = [];
  const tx = {
    async runAsync(sql, ...params) {
      calls.push({ scope: "transaction", sql, params });
      return { changes };
    }
  };
  const database = {
    async runAsync(sql, ...params) {
      calls.push({ scope: "database", sql, params });
      return { changes };
    },
    async getFirstAsync(sql, ...params) {
      calls.push({ scope: "database", sql, params });
      return firstRow;
    },
    async getAllAsync(sql, ...params) {
      calls.push({ scope: "database", sql, params });
      return rows;
    },
    async withExclusiveTransactionAsync(task) {
      calls.push({ scope: "begin" });
      await task(tx);
      calls.push({ scope: "commit" });
    }
  };
  let clock = 1000;
  return { repository: createResourceRepository({ database, now: () => clock++ }), calls };
}

test("creates approval-waiting operations using bound SQL parameters", async () => {
  const h = harness();
  const result = await h.repository.createOperation({
    operationId, candidateId: resource.candidateId,
    expectedExtension: "glb", maxBytes: 4096
  });
  assert.equal(result.state, "AWAITING_APPROVAL");
  const insert = h.calls.find(call => call.sql?.includes("INSERT INTO download_operations"));
  assert.deepEqual(insert.params.slice(0, 4), [operationId, resource.candidateId, "glb", 4096]);
  assert.doesNotMatch(insert.sql, new RegExp(resource.candidateId));
});

test("rejects illegal state transitions before touching SQLite", async () => {
  const h = harness();
  await assert.rejects(h.repository.transitionOperation({
    operationId, from: "AWAITING_APPROVAL", to: "COMPLETED"
  }), /transition is not allowed/);
  assert.equal(h.calls.length, 0);
});

test("prepareCommit writes a COMMITTING row and conditionally binds the operation", async () => {
  const h = harness();
  const result = await h.repository.prepareCommit({ operationId, stagingFileToken: "resource-abc123.part", resource });
  assert.equal(result.state, "COMMITTING");
  assert.equal(h.calls[1].scope, "transaction");
  assert.match(h.calls[1].sql, /INSERT INTO resources/);
  assert.match(h.calls[2].sql, /staging_file_token = \?/);
  assert.deepEqual(h.calls[2].params.slice(0, 6), [localResourceId, "resource-abc123.part", 1000, operationId, resource.candidateId, "glb"]);
});

test("rejects path traversal and mismatched file extensions before opening a transaction", async () => {
  const h = harness();
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "resource-abc123.part", resource: { ...resource, relativePath: "resources/../../private.glb" }
  }), /relative path must match/i);
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "resource-abc123.part", resource: { ...resource, relativePath: "resources/abcdefghijklmnop.png" }
  }), /relative path must match/i);
  assert.equal(h.calls.length, 0);
});

test("availability transition is transactional and updates both resource and operation", async () => {
  const h = harness();
  const result = await h.repository.markAvailable({ operationId, localResourceId });
  assert.equal(result.state, "AVAILABLE");
  assert.equal(h.calls[1].scope, "transaction");
  assert.match(h.calls[1].sql, /UPDATE resources SET state = 'AVAILABLE'/);
  assert.match(h.calls[2].sql, /UPDATE download_operations SET state = 'COMPLETED'/);
  assert.equal(h.calls.at(-1).scope, "commit");
});

test("lists only AVAILABLE resources without exposing relative filesystem paths", async () => {
  const row = {
    local_resource_id: localResourceId,
    candidate_id: resource.candidateId,
    source_id: resource.sourceId,
    display_name: resource.displayName,
    media_type: resource.mediaType,
    extension: resource.extension,
    byte_size: resource.byteSize,
    sha256: resource.sha256,
    created_at: 1000,
    updated_at: 1001,
    verified_at: 1001
  };
  const h = harness({ rows: [row] });
  assert.deepEqual(await h.repository.listAvailableResources(), [row]);
  assert.match(h.calls[0].sql, /WHERE state = 'AVAILABLE'/);
  assert.match(h.calls[0].sql, /ORDER BY created_at DESC/);
  assert.doesNotMatch(h.calls[0].sql, /relative_path|source_url/);
});

test("only AVAILABLE resources can be retrieved", async () => {
  const row = { local_resource_id: localResourceId, state: "AVAILABLE" };
  const h = harness({ firstRow: row });
  const result = await h.repository.getAvailableResource(localResourceId);
  assert.equal(result.local_resource_id, localResourceId);
  assert.match(h.calls[0].sql, /state = 'AVAILABLE'/);
});

test("concurrent state changes fail closed when the conditional update affects no row", async () => {
  const h = harness({ changes: 0 });
  await assert.rejects(h.repository.transitionOperation({
    operationId, from: "DOWNLOADING", to: "VERIFYING"
  }), /changed concurrently/);
});

test("requires valid opaque identifiers", async () => {
  const h = harness();
  await assert.rejects(h.repository.getAvailableResource("../other"), /ID format is invalid/);
  await assert.rejects(h.repository.createOperation({
    operationId: "bad", candidateId: "candidate-1",
    expectedExtension: "glb", maxBytes: 1024
  }), /ID format is invalid/);
});

test("requires a consumed approval timestamp before entering DOWNLOADING", async () => {
  const h = harness();
  await assert.rejects(h.repository.transitionOperation({
    operationId, from: "AWAITING_APPROVAL", to: "DOWNLOADING"
  }), /consumed user approval timestamp/);
  const result = await h.repository.transitionOperation({
    operationId, from: "AWAITING_APPROVAL", to: "DOWNLOADING", approvalConsumedAt: 999
  });
  assert.equal(result.state, "DOWNLOADING");
});

test("rejects unsafe display names, mismatched MIME, and non-HTTPS provenance", async () => {
  const h = harness();
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "resource-abc123.part", resource: { ...resource, displayName: "../model.glb" }
  }), /unsafe characters/);
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "resource-abc123.part", resource: { ...resource, mediaType: "image/png" }
  }), /does not match its extension/);
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "resource-abc123.part", resource: { ...resource, sourceUrl: "http://cdn.example/model.glb" }
  }), /secure provenance policy/);
  assert.equal(h.calls.length, 0);
});

test("rejects malformed staging tokens before opening a commit transaction", async () => {
  const h = harness();
  await assert.rejects(h.repository.prepareCommit({
    operationId, stagingFileToken: "../secret.part", resource
  }), /Staging file token is invalid/);
  assert.equal(h.calls.length, 0);
});

test("recovery query returns extension, MIME, byte cap, and opaque staging token", async () => {
  const expected = [{
    local_resource_id: localResourceId,
    relative_path: "resources/local-abcdefghijklmnop.glb",
    byte_size: 512,
    sha256: "a".repeat(64),
    extension: "glb",
    media_type: "model/gltf-binary",
    operation_id: operationId,
    candidate_id: resource.candidateId,
    staging_file_token: "resource-abc123.part",
    max_bytes: 4096,
    updated_at: 1000
  }];
  const h = harness({ rows: expected });
  const result = await h.repository.listRecoverableCommits();
  assert.deepEqual(result, expected);
  assert.match(h.calls[0].sql, /r\.extension, r\.media_type/);
  assert.match(h.calls[0].sql, /o\.max_bytes/);
});

test("marks only stale pre-commit operations FAILED using a bounded cutoff", async () => {
  const h = harness({ changes: 3 });
  const result = await h.repository.markStaleOperationsFailed({ olderThanMs: 60 * 60 * 1000 });
  assert.deepEqual(result, { failed: 3, cutoff: 0 });
  const update = h.calls.find(call => call.sql?.includes("STALE_OPERATION_EXPIRED"));
  assert.match(update.sql, /state IN \('AWAITING_APPROVAL', 'DOWNLOADING', 'VERIFYING'\)/);
  assert.doesNotMatch(update.sql, /COMMITTING/);
  assert.deepEqual(update.params, [1000, 0]);
});


test("records DELETE_PENDING only from AVAILABLE and completes by retaining a MISSING tombstone", async () => {
  const h = harness();
  const requested = await h.repository.requestDeletion(localResourceId);
  assert.equal(requested.state, "DELETE_PENDING");
  const request = h.calls.find(call => call.sql?.includes("DELETE_PENDING"));
  assert.match(request.sql, /WHERE local_resource_id = \? AND state = 'AVAILABLE'/);
  const completed = await h.repository.completeDeletion({ localResourceId });
  assert.equal(completed.state, "MISSING");
  const finish = h.calls.filter(call => call.sql?.includes("UPDATE resources SET state = 'MISSING'")).at(-1);
  assert.match(finish.sql, /state = 'DELETE_PENDING'/);
});

test("lists only pending deletion records with integrity metadata", async () => {
  const row = { local_resource_id: localResourceId, extension: "glb", media_type: "model/gltf-binary",
    byte_size: 512, sha256: "a".repeat(64), relative_path: resource.relativePath };
  const h = harness({ rows: [row] });
  assert.deepEqual(await h.repository.listPendingDeletions(), [row]);
  assert.match(h.calls[0].sql, /WHERE state = 'DELETE_PENDING'/);
  assert.match(h.calls[0].sql, /sha256/);
});

test("quarantines identity mismatches without marking the resource deleted", async () => {
  const h = harness();
  const result = await h.repository.quarantinePendingDeletion({ localResourceId });
  assert.equal(result.state, "QUARANTINED");
  const update = h.calls.find(call => call.sql?.includes("UPDATE resources SET state = 'QUARANTINED'"));
  assert.match(update.sql, /WHERE local_resource_id = \? AND state = 'DELETE_PENDING'/);
  assert.deepEqual(update.params, [1000, "DELETE_IDENTITY_MISMATCH", localResourceId]);
});


test("rejects unreasonable stale-operation retention windows", async () => {
  const h = harness();
  await assert.rejects(h.repository.markStaleOperationsFailed({ olderThanMs: 1 }), /age is invalid/);
  await assert.rejects(h.repository.markStaleOperationsFailed({ olderThanMs: 31 * 24 * 60 * 60 * 1000 }), /age is invalid/);
  assert.equal(h.calls.length, 0);
});

test("returns only valid opaque staging tokens for active and recoverable operations", async () => {
  const rows = [
    { staging_file_token: "resource-abc123.part" },
    { staging_file_token: "resource-abc123.part" },
    { staging_file_token: "../private.db" },
    { staging_file_token: null },
    { staging_file_token: "resource-live123.part" }
  ];
  const h = harness({ rows });
  const result = await h.repository.listProtectedStagingTokens();
  assert.deepEqual(result, ["resource-abc123.part", "resource-live123.part"]);
  assert.match(h.calls[0].sql, /AWAITING_APPROVAL.*DOWNLOADING.*VERIFYING.*COMMITTING/);
});
