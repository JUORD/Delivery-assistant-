import test from "node:test";
import assert from "node:assert/strict";
import { initializeLocalResourceStorage } from "../src/storage/initialize-local-resource-storage.mjs";

function databaseHarness({ version = 0, failMigration = false } = {}) {
  const calls = [];
  const transaction = {
    async getFirstAsync(sql) {
      calls.push(["transaction.getFirst", sql]);
      return { user_version: version };
    },
    async execAsync(sql) {
      calls.push(["transaction.exec", sql]);
      if (failMigration) throw new Error("migration failed");
    },
    async runAsync(sql, ...params) {
      calls.push(["transaction.run", sql, params]);
      return { changes: 0 };
    }
  };
  const database = {
    async execAsync(sql) { calls.push(["database.exec", sql]); },
    async withExclusiveTransactionAsync(task) {
      calls.push(["transaction.begin"]);
      const result = await task(transaction);
      calls.push(["transaction.commit"]);
      return result;
    },
    async runAsync(sql, ...params) {
      calls.push(["database.run", sql, params]);
      return { changes: 1 };
    },
    async getFirstAsync(sql, ...params) {
      calls.push(["database.getFirst", sql, params]);
      return null;
    },
    async getAllAsync(sql, ...params) {
      calls.push(["database.getAll", sql, params]);
      return [];
    }
  };
  return { database, calls };
}

test("migrates SQLite before constructing repository and replaying recovery", async () => {
  const h = databaseHarness();
  const result = await initializeLocalResourceStorage({
    database: h.database,
    storageClient: { async promoteTempFile() { throw new Error("no rows expected"); } }
  });
  assert.equal(result.ready, true);
  assert.equal(result.recoveryResult.checked, 0);
  assert.equal(result.staleOperationRecovery.failed, 0);
  assert.deepEqual(result.stagingCleanup, { available: false, reason: "NATIVE_STAGING_CLEANUP_UNAVAILABLE" });
  assert.deepEqual(result.quotaReconciliation, { committed: 0, released: 0 });
  assert.equal(typeof result.quotaManager.reserve, "function");
  assert.equal(typeof result.repository.createOperation, "function");
  const migrationIndex = h.calls.findIndex(call => call[0] === "transaction.exec" && call[1].includes("CREATE TABLE"));
  const recoveryIndex = h.calls.findIndex(call => call[0] === "database.getAll");
  const quotaInitIndex = h.calls.findIndex(call => call[0] === "database.exec" && call[1].includes("storage_quota_reservations"));
  const staleIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("STALE_OPERATION_EXPIRED"));
  const reconciliationIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("SELECT o.operation_id"));
  assert.ok(migrationIndex >= 0);
  assert.ok(quotaInitIndex > migrationIndex);
  assert.ok(recoveryIndex > quotaInitIndex);
  assert.ok(staleIndex > recoveryIndex);
  assert.ok(reconciliationIndex > staleIndex);
});

test("does not start recovery when schema migration fails", async () => {
  const h = databaseHarness({ failMigration: true });
  await assert.rejects(initializeLocalResourceStorage({
    database: h.database,
    storageClient: { async promoteTempFile() {} }
  }), /migration failed/);
  assert.equal(h.calls.some(call => call[0] === "database.getAll"), false);
});

test("requires a native storage client before touching the database", async () => {
  const h = databaseHarness();
  await assert.rejects(initializeLocalResourceStorage({
    database: h.database,
    storageClient: {}
  }), /native resource storage client is required/);
  assert.equal(h.calls.length, 0);
});

test("runs bounded staging cleanup after recovery and before quota reconciliation", async () => {
  const h = databaseHarness();
  const deleted = [];
  const result = await initializeLocalResourceStorage({
    database: h.database,
    storageClient: {
      async promoteTempFile() { throw new Error("no rows expected"); },
      async listStagingFiles() {
        return [{
          token: "resource-old123.part",
          kind: "staging-file",
          isRegularFile: true,
          modifiedAt: 1
        }];
      },
      deleteTempFile(token) { deleted.push(token); return true; }
    }
  });
  assert.deepEqual(deleted, ["resource-old123.part"]);
  assert.equal(result.stagingCleanup.deleted, 1);
  const recoveryIndex = h.calls.findIndex(call => call[0] === "database.getAll");
  const staleIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("STALE_OPERATION_EXPIRED"));
  const reconciliationIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("SELECT o.operation_id"));
  assert.ok(recoveryIndex >= 0);
  assert.ok(staleIndex > recoveryIndex);
  assert.ok(reconciliationIndex > staleIndex);
});


test("recovers DELETE_PENDING resources before quota reconciliation", async () => {
  const h = databaseHarness();
  const result = await initializeLocalResourceStorage({
    database: h.database,
    storageClient: {
      async promoteTempFile() { throw new Error("no commits expected"); },
      async deleteCommittedResource() { throw new Error("no pending deletions expected"); }
    }
  });
  assert.deepEqual(result.deletionRecovery, { checked: 0, deleted: 0, quarantined: 0, pending: 0 });
  const staleIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("STALE_OPERATION_EXPIRED"));
  const deletionIndex = h.calls.findIndex(call => call[0] === "database.getAll" && call[1].includes("DELETE_PENDING"));
  const reconciliationIndex = h.calls.findIndex(call => call[0] === "transaction.run" && call[1].includes("SELECT o.operation_id"));
  assert.ok(deletionIndex > staleIndex);
  assert.ok(reconciliationIndex > deletionIndex);
});



test("initializes local resource access only when every native read capability exists", async () => {
  const h = databaseHarness();
  const result = await initializeLocalResourceStorage({
    database: h.database,
    storageClient: {
      async promoteTempFile() {},
      async verifyCommittedResource() {},
      async createResourceAccessGrant() {},
      async readResourceChunk() {},
      async revokeResourceAccessGrant() {},
      createLocalHandleId() { return "handle-" + "A".repeat(43); }
    }
  });
  assert.ok(result.localResourceAccessService);
  assert.equal(typeof result.localResourceAccessService.createHandle, "function");
  assert.equal(typeof result.localResourceAccessService.readChunk, "function");
});

test("keeps local resource access disabled when native scoped grants are incomplete", async () => {
  const h = databaseHarness();
  const result = await initializeLocalResourceStorage({
    database: h.database,
    storageClient: {
      async promoteTempFile() {},
      async verifyCommittedResource() {},
      async createResourceAccessGrant() {},
      async readResourceChunk() {}
    }
  });
  assert.equal(result.localResourceAccessService, null);
});
