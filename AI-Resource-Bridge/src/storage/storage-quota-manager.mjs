const MAX_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_RESERVATION_BYTES = 50 * 1024 * 1024;
const OPERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

function assertBytes(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) {
    throw new RangeError(`${label} is outside the permitted range.`);
  }
}

function assertOperationId(value) {
  if (typeof value !== "string" || !OPERATION_ID.test(value)) {
    throw new TypeError("Operation ID is invalid.");
  }
}

/**
 * SQLite-backed quota reservations. All capacity checks and reservation writes
 * occur in one exclusive transaction, preventing concurrent downloads from
 * spending the same free capacity.
 */
export function createStorageQuotaManager({ database, quotaBytes = 512 * 1024 * 1024 } = {}) {
  if (!database || typeof database.withExclusiveTransactionAsync !== "function" ||
      typeof database.execAsync !== "function") {
    throw new TypeError("A compatible SQLite database is required.");
  }
  assertBytes(quotaBytes, "Storage quota", MAX_QUOTA_BYTES);

  async function initialize() {
    await database.execAsync(`
      CREATE TABLE IF NOT EXISTS storage_quota_reservations (
        operation_id TEXT PRIMARY KEY NOT NULL,
        reserved_bytes INTEGER NOT NULL CHECK (reserved_bytes > 0 AND reserved_bytes <= 52428800),
        state TEXT NOT NULL CHECK (state IN ('RESERVED', 'COMMITTED', 'RELEASED')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_storage_quota_reservations_state
        ON storage_quota_reservations(state);
    `);
  }

  async function reserve({ operationId, bytes, now = Date.now() } = {}) {
    assertOperationId(operationId);
    assertBytes(bytes, "Reservation size", MAX_RESERVATION_BYTES);
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Timestamp is invalid.");

    return database.withExclusiveTransactionAsync(async tx => {
      const existing = await tx.getFirstAsync(
        "SELECT operation_id, reserved_bytes, state FROM storage_quota_reservations WHERE operation_id = ?",
        operationId
      );
      if (existing) {
        if (existing.state === "RESERVED" && existing.reserved_bytes === bytes) {
          return Object.freeze({ operationId, reservedBytes: bytes, reused: true });
        }
        throw new Error("A quota reservation already exists for this operation.");
      }

      const used = await tx.getFirstAsync(
        "SELECT COALESCE(SUM(byte_size), 0) AS bytes FROM resources WHERE state IN ('AVAILABLE', 'DELETE_PENDING', 'QUARANTINED')"
      );
      const reserved = await tx.getFirstAsync(
        "SELECT COALESCE(SUM(reserved_bytes), 0) AS bytes FROM storage_quota_reservations WHERE state = 'RESERVED'"
      );
      const usedBytes = Number(used?.bytes ?? 0);
      const reservedBytes = Number(reserved?.bytes ?? 0);
      if (!Number.isSafeInteger(usedBytes) || usedBytes < 0 ||
          !Number.isSafeInteger(reservedBytes) || reservedBytes < 0) {
        throw new Error("Stored quota accounting is invalid.");
      }
      // Subtraction-based checks avoid unsafe integer addition even if a
      // corrupted or unexpectedly large SQLite aggregate is returned.
      if (usedBytes > quotaBytes || reservedBytes > quotaBytes - usedBytes ||
          bytes > quotaBytes - usedBytes - reservedBytes) {
        throw new Error("Insufficient local storage quota.");
      }

      await tx.runAsync(
        "INSERT INTO storage_quota_reservations (operation_id, reserved_bytes, state, created_at, updated_at) VALUES (?, ?, 'RESERVED', ?, ?)",
        operationId, bytes, now, now
      );
      return Object.freeze({
        operationId, reservedBytes: bytes, usedBytes, totalReservedBytes: reservedBytes + bytes,
        availableBytes: quotaBytes - usedBytes - reservedBytes - bytes, reused: false
      });
    });
  }

  async function commit({ operationId, actualBytes, now = Date.now() } = {}) {
    assertOperationId(operationId);
    assertBytes(actualBytes, "Actual file size", MAX_RESERVATION_BYTES);
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Timestamp is invalid.");
    return database.withExclusiveTransactionAsync(async tx => {
      const row = await tx.getFirstAsync(
        "SELECT reserved_bytes, state FROM storage_quota_reservations WHERE operation_id = ?",
        operationId
      );
      if (!row || row.state !== "RESERVED") throw new Error("No active quota reservation exists.");
      if (actualBytes > row.reserved_bytes) throw new Error("Actual file size exceeds its reservation.");
      const result = await tx.runAsync(
        "UPDATE storage_quota_reservations SET state = 'COMMITTED', updated_at = ? WHERE operation_id = ? AND state = 'RESERVED'",
        now, operationId
      );
      if (result?.changes !== 1) throw new Error("Quota reservation changed concurrently.");
      return Object.freeze({ operationId, actualBytes, releasedBytes: row.reserved_bytes - actualBytes });
    });
  }

  async function release({ operationId, now = Date.now() } = {}) {
    assertOperationId(operationId);
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Timestamp is invalid.");
    return database.withExclusiveTransactionAsync(async tx => {
      const result = await tx.runAsync(
        "UPDATE storage_quota_reservations SET state = 'RELEASED', updated_at = ? WHERE operation_id = ? AND state = 'RESERVED'",
        now, operationId
      );
      return Object.freeze({ operationId, released: result?.changes === 1 });
    });
  }


  /**
   * Repairs the safe crash window after a resource became AVAILABLE but before
   * its reservation was committed, and releases reservations for terminal
   * failed/cancelled operations. In-flight operations are left untouched.
   */
  async function reconcile({ now = Date.now() } = {}) {
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Timestamp is invalid.");
    return database.withExclusiveTransactionAsync(async tx => {
      const committed = await tx.runAsync(
        `UPDATE storage_quota_reservations
         SET state = 'COMMITTED', updated_at = ?
         WHERE state = 'RESERVED' AND operation_id IN (
           SELECT o.operation_id
           FROM download_operations o
           INNER JOIN resources r ON r.local_resource_id = o.local_resource_id
           WHERE o.state = 'COMPLETED' AND r.state IN ('AVAILABLE', 'DELETE_PENDING', 'QUARANTINED')
         )`,
        now
      );
      const releasedTerminal = await tx.runAsync(
        `UPDATE storage_quota_reservations
         SET state = 'RELEASED', updated_at = ?
         WHERE state = 'RESERVED' AND operation_id IN (
           SELECT operation_id FROM download_operations WHERE state IN ('FAILED', 'CANCELLED')
         )`,
        now
      );
      // A completed resource may have been deleted (or found missing) before
      // the quota commit was durably written. Do not leave its reservation
      // charged forever: MISSING means no committed bytes remain to account.
      const releasedMissing = await tx.runAsync(
        `UPDATE storage_quota_reservations
         SET state = 'RELEASED', updated_at = ?
         WHERE state = 'RESERVED' AND operation_id IN (
           SELECT o.operation_id
           FROM download_operations o
           INNER JOIN resources r ON r.local_resource_id = o.local_resource_id
           WHERE o.state = 'COMPLETED' AND r.state = 'MISSING'
         )`,
        now
      );
      return Object.freeze({
        committed: Number(committed?.changes ?? 0),
        released: Number(releasedTerminal?.changes ?? 0) + Number(releasedMissing?.changes ?? 0)
      });
    });
  }

  async function getSnapshot() {
    // Read both totals under one exclusive transaction so the returned
    // snapshot cannot combine values from opposite sides of a reservation
    // or commit that happened between two independent SELECT statements.
    return database.withExclusiveTransactionAsync(async tx => {
      const used = await tx.getFirstAsync(
        "SELECT COALESCE(SUM(byte_size), 0) AS bytes FROM resources WHERE state IN ('AVAILABLE', 'DELETE_PENDING', 'QUARANTINED')"
      );
      const reserved = await tx.getFirstAsync(
        "SELECT COALESCE(SUM(reserved_bytes), 0) AS bytes FROM storage_quota_reservations WHERE state = 'RESERVED'"
      );
      const usedBytes = Number(used?.bytes ?? 0);
      const reservedBytes = Number(reserved?.bytes ?? 0);
      if (!Number.isSafeInteger(usedBytes) || usedBytes < 0 ||
          !Number.isSafeInteger(reservedBytes) || reservedBytes < 0 ||
          usedBytes > quotaBytes || reservedBytes > quotaBytes - usedBytes) {
        throw new Error("Stored quota accounting is invalid or exceeds configured capacity.");
      }
      return Object.freeze({
        quotaBytes, usedBytes, reservedBytes,
        availableBytes: quotaBytes - usedBytes - reservedBytes
      });
    });
  }

  return Object.freeze({ initialize, reserve, commit, release, reconcile, getSnapshot });
}
