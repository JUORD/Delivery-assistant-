import test from "node:test";
import assert from "node:assert/strict";
import { createStagingCleanupService } from "../src/storage/staging-cleanup-service.mjs";

const now = 50 * 24 * 60 * 60 * 1000;
const stale = token => ({
  token, kind: "staging-file", isRegularFile: true,
  modifiedAt: now - 10 * 24 * 60 * 60 * 1000
});

test("deletes only planned old regular files and protects active operation tokens", async () => {
  const deleted = [];
  const service = createStagingCleanupService({
    repository: { async listProtectedStagingTokens() { return ["resource-live123.part"]; } },
    storageClient: {
      async listStagingFiles() {
        return [
          stale("resource-old123.part"),
          stale("resource-live123.part"),
          { ...stale("resource-directory.part"), isRegularFile: false },
          { ...stale("resource-recent.part"), modifiedAt: now - 1000 }
        ];
      },
      deleteTempFile(token) { deleted.push(token); return true; }
    }
  });
  const result = await service.cleanup({ now });
  assert.deepEqual(deleted, ["resource-old123.part"]);
  assert.deepEqual(result, {
    inspected: 4, eligible: 1, deleted: 1, failed: 0,
    skippedEligible: 0, protected: 1
  });
});

test("bounds delete calls to the planner batch and reports failures", async () => {
  const deleted = [];
  const service = createStagingCleanupService({
    repository: { async listProtectedStagingTokens() { return []; } },
    storageClient: {
      async listStagingFiles() {
        return Array.from({ length: 5 }, (_, i) => stale(`resource-old00${i}.part`));
      },
      deleteTempFile(token) {
        deleted.push(token);
        return token !== "resource-old001.part";
      }
    }
  });
  const result = await service.cleanup({ now, maxItems: 2 });
  assert.equal(deleted.length, 2);
  assert.equal(result.deleted, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.skippedEligible, 3);
});

test("fails closed when native staging enumeration or protection fails", async () => {
  const service = createStagingCleanupService({
    repository: { async listProtectedStagingTokens() { throw new Error("db unavailable"); } },
    storageClient: { async listStagingFiles() { return []; }, deleteTempFile() { return true; } }
  });
  await assert.rejects(service.cleanup({ now }), /db unavailable/);
});

test("requires native list and delete capabilities", () => {
  assert.throws(() => createStagingCleanupService({
    repository: { async listProtectedStagingTokens() { return []; } },
    storageClient: {}
  }), /Native staging list and delete/);
});
