import test from "node:test";
import assert from "node:assert/strict";
import { createStorageQuotaManager } from "../src/storage/storage-quota-manager.mjs";

function databaseHarness({ used = 0, reserved = 0, completedOperationIds = [], failedOperationIds = [], missingOperationIds = [] } = {}) {
  const reservations = new Map();
  const resources = used;
  const db = {
    async execAsync() {},
    async withExclusiveTransactionAsync(fn) {
      return fn({
        async getFirstAsync(sql, ...args) {
          if (sql.includes("WHERE operation_id")) {
            const r = reservations.get(args[0]);
            return r ? { ...r } : null;
          }
          if (sql.includes("FROM resources")) return { bytes: resources };
          if (sql.includes("FROM storage_quota_reservations")) {
            return { bytes: [...reservations.values()].filter(x => x.state === "RESERVED").reduce((n, x) => n + x.reserved_bytes, 0) + reserved };
          }
          return null;
        },
        async runAsync(sql, ...args) {
          if (sql.startsWith("INSERT")) {
            reservations.set(args[0], { reserved_bytes: args[1], state: "RESERVED" });
            return { changes: 1 };
          }
          if (sql.startsWith("UPDATE")) {
            if (sql.includes("r.state = 'MISSING'")) {
              let changes = 0;
              for (const id of missingOperationIds) {
                const r = reservations.get(id);
                if (r?.state === "RESERVED") { r.state = "RELEASED"; changes += 1; }
              }
              return { changes };
            }
            if (sql.includes("SELECT o.operation_id")) {
              let changes = 0;
              for (const id of completedOperationIds) {
                const r = reservations.get(id);
                if (r?.state === "RESERVED") { r.state = "COMMITTED"; changes += 1; }
              }
              return { changes };
            }
            if (sql.includes("SELECT operation_id FROM download_operations")) {
              let changes = 0;
              for (const id of failedOperationIds) {
                const r = reservations.get(id);
                if (r?.state === "RESERVED") { r.state = "RELEASED"; changes += 1; }
              }
              return { changes };
            }
            const r = reservations.get(args[1]);
            if (!r || r.state !== "RESERVED") return { changes: 0 };
            r.state = sql.includes("'COMMITTED'") ? "COMMITTED" : "RELEASED";
            return { changes: 1 };
          }
          return { changes: 0 };
        }
      });
    },
    async getFirstAsync(sql) {
      if (sql.includes("FROM resources")) return { bytes: resources };
      return { bytes: [...reservations.values()].filter(x => x.state === "RESERVED").reduce((n, x) => n + x.reserved_bytes, 0) + reserved };
    }
  };
  return { db, reservations };
}

test("reserves capacity atomically and reports remaining quota", async () => {
  const { db } = databaseHarness({ used: 100 });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.initialize();
  const result = await quota.reserve({ operationId: "operation-001", bytes: 300, now: 10 });
  assert.equal(result.availableBytes, 600);
  assert.deepEqual(await quota.getSnapshot(), {
    quotaBytes: 1000, usedBytes: 100, reservedBytes: 300, availableBytes: 600
  });
});

test("rejects reservations that exceed available quota", async () => {
  const { db } = databaseHarness({ used: 700 });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await assert.rejects(quota.reserve({ operationId: "operation-001", bytes: 301 }), /Insufficient/);
});

test("reservation is idempotent only for same active operation and size", async () => {
  const { db } = databaseHarness();
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-001", bytes: 300 });
  assert.equal((await quota.reserve({ operationId: "operation-001", bytes: 300 })).reused, true);
  await assert.rejects(quota.reserve({ operationId: "operation-001", bytes: 301 }), /already exists/);
});

test("commit rejects oversize files and releases unused reserved capacity", async () => {
  const { db, reservations } = databaseHarness();
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-001", bytes: 300 });
  await assert.rejects(quota.commit({ operationId: "operation-001", actualBytes: 301 }), /exceeds/);
  const result = await quota.commit({ operationId: "operation-001", actualBytes: 250 });
  assert.equal(result.releasedBytes, 50);
  assert.equal(reservations.get("operation-001").state, "COMMITTED");
});

test("release frees only an active reservation and is idempotent", async () => {
  const { db } = databaseHarness();
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-001", bytes: 300 });
  assert.equal((await quota.release({ operationId: "operation-001" })).released, true);
  assert.equal((await quota.release({ operationId: "operation-001" })).released, false);
});

test("rejects malformed identifiers and unsafe quota values", async () => {
  const { db } = databaseHarness();
  assert.throws(() => createStorageQuotaManager({ database: db, quotaBytes: -1 }), /quota/i);
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await assert.rejects(quota.reserve({ operationId: "../unsafe", bytes: 20 }), /Operation ID/);
});


test("quota snapshots read usage and reservations inside one exclusive transaction", async () => {
  const { db } = databaseHarness({ used: 125 });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  db.getFirstAsync = async () => {
    throw new Error("Snapshot must not issue independent database reads.");
  };
  const snapshot = await quota.getSnapshot();
  assert.deepEqual(snapshot, {
    quotaBytes: 1000, usedBytes: 125, reservedBytes: 0, availableBytes: 875
  });
});


test("rejects corrupted aggregate totals instead of trusting SQLite accounting", async () => {
  const { db } = databaseHarness({ used: Number.MAX_SAFE_INTEGER });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await assert.rejects(
    quota.reserve({ operationId: "operation-002", bytes: 1 }),
    /Insufficient local storage quota/
  );
  await assert.rejects(quota.getSnapshot(), /accounting is invalid/);
});


test("startup reconciliation commits reservations for AVAILABLE resources and releases terminal failures", async () => {
  const { db, reservations } = databaseHarness({
    completedOperationIds: ["operation-001"],
    failedOperationIds: ["operation-002"]
  });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-001", bytes: 200 });
  await quota.reserve({ operationId: "operation-002", bytes: 300 });
  const result = await quota.reconcile({ now: 99 });
  assert.deepEqual(result, { committed: 1, released: 1 });
  assert.equal(reservations.get("operation-001").state, "COMMITTED");
  assert.equal(reservations.get("operation-002").state, "RELEASED");
});

test("startup reconciliation leaves in-flight reservations untouched", async () => {
  const { db, reservations } = databaseHarness();
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-003", bytes: 200 });
  assert.deepEqual(await quota.reconcile({ now: 100 }), { committed: 0, released: 0 });
  assert.equal(reservations.get("operation-003").state, "RESERVED");
});


test("startup reconciliation releases reservations for completed resources already deleted before quota commit", async () => {
  const { db, reservations } = databaseHarness({ missingOperationIds: ["operation-004"] });
  const quota = createStorageQuotaManager({ database: db, quotaBytes: 1000 });
  await quota.reserve({ operationId: "operation-004", bytes: 200 });
  const result = await quota.reconcile({ now: 101 });
  assert.deepEqual(result, { committed: 0, released: 1 });
  assert.equal(reservations.get("operation-004").state, "RELEASED");
});

