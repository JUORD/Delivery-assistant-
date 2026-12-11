import test from "node:test";
import assert from "node:assert/strict";
import { createLocalResourceRecoveryService } from "../src/storage/local-resource-recovery-service.mjs";

const row = Object.freeze({
  operation_id: "op-abcdefghijklmnop",
  local_resource_id: "local-abcdefghijklmnop",
  candidate_id: "candidate-1",
  staging_file_token: "resource-abc123.part",
  extension: "glb",
  media_type: "model/gltf-binary",
  byte_size: 512,
  max_bytes: 4096,
  sha256: "a".repeat(64),
  relative_path: "resources/local-abcdefghijklmnop.glb"
});
const promotion = Object.freeze({
  localResourceId: row.local_resource_id,
  relativePath: row.relative_path,
  byteCount: row.byte_size,
  sha256: row.sha256
});

function harness({ rows = [row], promotionResult = promotion, failPromotion = false, failMarkAvailable = false } = {}) {
  const calls = [];
  const repository = {
    async listRecoverableCommits() { calls.push("list"); return rows; },
    async markAvailable(input) {
      calls.push(["available", input]);
      if (failMarkAvailable) throw new Error("database busy");
    }
  };
  const storageClient = {
    async promoteTempFile(input) {
      calls.push(["promote", input]);
      if (failPromotion) throw new Error("staging file temporarily unavailable");
      return promotionResult;
    }
  };
  return { service: createLocalResourceRecoveryService({ repository, storageClient }), calls };
}

test("recovers each COMMITTING row and marks it AVAILABLE only after native verification", async () => {
  const h = harness();
  const result = await h.service.recover();
  assert.deepEqual(result, { checked: 1, recovered: 1, pending: [] });
  assert.equal(h.calls[0], "list");
  assert.equal(h.calls[1][0], "promote");
  assert.deepEqual(h.calls[2], ["available", {
    operationId: row.operation_id,
    localResourceId: row.local_resource_id
  }]);
  assert.equal(h.calls[1][1].tempFileToken, row.staging_file_token);
  assert.equal(h.calls[1][1].expectedSha256, row.sha256);
});

test("keeps uncertain operations pending when the file promotion cannot be verified", async () => {
  const h = harness({ failPromotion: true });
  const result = await h.service.recover();
  assert.deepEqual(result, {
    checked: 1,
    recovered: 0,
    pending: [{ operationId: row.operation_id, code: "RECOVERY_RETRY_REQUIRED" }]
  });
  assert.equal(h.calls.some(call => Array.isArray(call) && call[0] === "available"), false);
});

test("keeps a promoted file pending when the SQLite AVAILABLE transaction fails", async () => {
  const h = harness({ failMarkAvailable: true });
  const result = await h.service.recover();
  assert.equal(result.recovered, 0);
  assert.equal(result.pending[0].code, "RECOVERY_RETRY_REQUIRED");
  assert.equal(h.calls.filter(call => Array.isArray(call) && call[0] === "promote").length, 1);
});

test("rejects malformed recovery metadata without touching native storage", async () => {
  const h = harness({ rows: [{ ...row, relative_path: "resources/../../escape.glb" }] });
  const result = await h.service.recover();
  assert.equal(result.pending[0].code, "RECOVERY_METADATA_INVALID");
  assert.equal(h.calls.some(call => Array.isArray(call) && call[0] === "promote"), false);
});

test("continues recovering independent rows after one operation fails", async () => {
  const second = {
    ...row,
    operation_id: "op-qrstuvwxyzabcdef",
    local_resource_id: "local-qrstuvwxyzabcdef",
    staging_file_token: "resource-def456.part",
    relative_path: "resources/local-qrstuvwxyzabcdef.glb"
  };
  let calls = 0;
  const repository = {
    async listRecoverableCommits() { return [row, second]; },
    async markAvailable() {}
  };
  const storageClient = {
    async promoteTempFile(input) {
      calls += 1;
      if (calls === 1) throw new Error("temporary error");
      return {
        localResourceId: input.localResourceId,
        relativePath: `resources/${input.localResourceId}.${input.extension}`,
        byteCount: input.expectedByteCount,
        sha256: input.expectedSha256
      };
    }
  };
  const service = createLocalResourceRecoveryService({ repository, storageClient });
  const result = await service.recover();
  assert.equal(result.checked, 2);
  assert.equal(result.recovered, 1);
  assert.equal(result.pending[0].operationId, row.operation_id);
});

test("coalesces concurrent recovery calls to prevent duplicate filesystem promotion", async () => {
  let releaseList;
  let listCalls = 0;
  const listBarrier = new Promise(resolve => { releaseList = resolve; });
  const calls = [];
  const repository = {
    async listRecoverableCommits() {
      listCalls += 1;
      await listBarrier;
      return [row];
    },
    async markAvailable(input) { calls.push(["available", input]); }
  };
  const storageClient = {
    async promoteTempFile() {
      calls.push(["promote"]);
      return promotion;
    }
  };
  const service = createLocalResourceRecoveryService({ repository, storageClient });
  const first = service.recover();
  const second = service.recover();
  assert.equal(first, second);
  releaseList();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(listCalls, 1);
  assert.equal(calls.filter(call => call[0] === "promote").length, 1);
  assert.equal(a, b);
});
