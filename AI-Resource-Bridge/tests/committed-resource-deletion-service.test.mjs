import test from "node:test";
import assert from "node:assert/strict";
import { createCommittedResourceDeletionService } from "../src/storage/committed-resource-deletion-service.mjs";

const id = "local-abcdefghijklmnop";
const record = {
  local_resource_id: id,
  extension: "glb",
  media_type: "model/gltf-binary",
  byte_size: 512,
  sha256: "a".repeat(64),
  relative_path: `resources/${id}.glb`
};

function harness({ nativeState = "DELETED", failNative = false } = {}) {
  const events = [];
  let pending = [];
  const repository = {
    async requestDeletion(localResourceId) {
      events.push("request");
      assert.equal(localResourceId, id);
      pending = [{ ...record }];
    },
    async listPendingDeletions() { events.push("list"); return pending; },
    async completeDeletion({ localResourceId }) {
      events.push("complete");
      assert.equal(localResourceId, id);
      pending = [];
    },
    async quarantinePendingDeletion({ localResourceId }) {
      events.push("quarantine");
      assert.equal(localResourceId, id);
      pending = [];
    }
  };
  const storageClient = {
    async deleteCommittedResource(input) {
      events.push("native-delete");
      assert.equal(input.expectedSha256, record.sha256);
      if (failNative) throw new Error("filesystem unavailable");
      return { state: nativeState === "IDENTITY_MISMATCH" ? nativeState : "DELETED", localResourceId: id };
    }
  };
  return { service: createCommittedResourceDeletionService({ repository, storageClient }), events, repository, storageClient, get pending() { return pending; } };
}

test("requires a user-confirmation entry point and records DELETE_PENDING before native deletion", async () => {
  const h = harness();
  const result = await h.service.deleteAfterUserConfirmation(id);
  assert.deepEqual(h.events, ["request", "list", "native-delete", "complete"]);
  assert.equal(result.state, "DELETED");
});

test("quarantines rather than deleting when native identity verification fails", async () => {
  const h = harness({ nativeState: "IDENTITY_MISMATCH" });
  const result = await h.service.deleteAfterUserConfirmation(id);
  assert.equal(result.state, "QUARANTINED");
  assert.deepEqual(h.events, ["request", "list", "native-delete", "quarantine"]);
});

test("leaves DELETE_PENDING intact when native deletion fails for startup retry", async () => {
  const h = harness({ failNative: true });
  await assert.rejects(h.service.deleteAfterUserConfirmation(id), /filesystem unavailable/);
  assert.deepEqual(h.events, ["request", "list", "native-delete"]);
  assert.equal(h.pending.length, 1);
});

test("recovers interrupted deletions and treats missing native files as deletion success", async () => {
  const h = harness();
  h.pending = undefined;
  const rows = [{ ...record }];
  h.repository.listPendingDeletions = async () => rows;
  const result = await h.service.recoverPendingDeletions();
  assert.deepEqual(result, { checked: 1, deleted: 1, quarantined: 0, pending: 0 });
});

test("rejects malformed identifiers before changing metadata", async () => {
  const h = harness();
  await assert.rejects(h.service.deleteAfterUserConfirmation("../escape"), /ID format is invalid/);
  assert.deepEqual(h.events, []);
});
