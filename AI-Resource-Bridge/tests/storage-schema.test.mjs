import test from "node:test";
import assert from "node:assert/strict";
import {
  RESOURCE_STORAGE_SCHEMA_SQL,
  RESOURCE_STORAGE_SCHEMA_VERSION,
  migrateResourceStorage
} from "../src/storage/schema.mjs";

function fakeDatabase(version = 0) {
  const calls = [];
  const transaction = {
    async getFirstAsync(sql) {
      calls.push({ type: "getFirstAsync", sql });
      return { user_version: version };
    },
    async execAsync(sql) {
      calls.push({ type: "transaction.execAsync", sql });
    }
  };
  return {
    calls,
    async execAsync(sql) { calls.push({ type: "database.execAsync", sql }); },
    async withExclusiveTransactionAsync(callback) {
      calls.push({ type: "transaction.begin" });
      await callback(transaction);
      calls.push({ type: "transaction.commit" });
    }
  };
}

test("schema defines private resource metadata, lifecycle constraints, and no approval-token column", () => {
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS resources/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS download_operations/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /state IN \('STAGING'.*'AVAILABLE'.*'QUARANTINED'/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /state IN \('AWAITING_APPROVAL'.*'COMPLETED'.*'CANCELLED'/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /relative_path TEXT NOT NULL UNIQUE/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /staging_file_token TEXT/);
  assert.match(RESOURCE_STORAGE_SCHEMA_SQL, /sha256 TEXT NOT NULL CHECK/);
  assert.doesNotMatch(RESOURCE_STORAGE_SCHEMA_SQL, /approval_token|access_token|cookie|authorization/i);
});

test("first migration enables foreign keys and installs schema inside an exclusive transaction", async () => {
  const db = fakeDatabase(0);
  assert.equal(await migrateResourceStorage(db), RESOURCE_STORAGE_SCHEMA_VERSION);
  assert.equal(db.calls[0].sql, "PRAGMA foreign_keys = ON;");
  assert.equal(db.calls[1].type, "transaction.begin");
  assert.equal(db.calls[2].sql, "PRAGMA user_version");
  assert.equal(db.calls[3].sql, RESOURCE_STORAGE_SCHEMA_SQL);
  assert.equal(db.calls[4].sql, "PRAGMA user_version = 1;");
  assert.equal(db.calls.at(-1).type, "transaction.commit");
});

test("migration is idempotent for the current schema version", async () => {
  const db = fakeDatabase(1);
  assert.equal(await migrateResourceStorage(db), 1);
  assert.equal(db.calls.filter(call => call.type === "transaction.execAsync").length, 0);
});

test("migration refuses a database created by a newer app version", async () => {
  const db = fakeDatabase(2);
  await assert.rejects(migrateResourceStorage(db), /newer than this application supports/);
  assert.equal(db.calls.filter(call => call.type === "transaction.execAsync").length, 0);
});

test("migration rejects an invalid database adapter", async () => {
  await assert.rejects(migrateResourceStorage({}), /compatible Expo SQLite database/);
});
