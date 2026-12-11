const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);
const OPERATION_STATES = new Set([
  "AWAITING_APPROVAL", "DOWNLOADING", "VERIFYING", "COMMITTING",
  "COMPLETED", "FAILED", "CANCELLED"
]);
const RESOURCE_STATES = new Set([
  "STAGING", "VERIFYING", "COMMITTING", "AVAILABLE",
  "MISSING", "QUARANTINED", "DELETE_PENDING"
]);
const TRANSITIONS = Object.freeze({
  AWAITING_APPROVAL: new Set(["DOWNLOADING", "FAILED", "CANCELLED"]),
  DOWNLOADING: new Set(["VERIFYING", "FAILED", "CANCELLED"]),
  VERIFYING: new Set(["COMMITTING", "FAILED", "CANCELLED"]),
  COMMITTING: new Set(["COMPLETED", "FAILED"]),
  COMPLETED: new Set(),
  FAILED: new Set(),
  CANCELLED: new Set()
});
const OPERATION_ID = /^op-[A-Za-z0-9_-]{16,64}$/;
const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const RELATIVE_PATH = /^resources\/[A-Za-z0-9_-]{16,64}\.(?:glb|png|jpg|jpeg)$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_BYTES = 50 * 1024 * 1024;

function requiredString(value, name, maxLength) {
  if (typeof value !== "string" || value.length < 1 || value.length > maxLength) {
    throw new TypeError(name + " is invalid.");
  }
  return value;
}
function validTime(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("Timestamp is invalid.");
  return value;
}
function assertChanges(result, message) {
  if (!result || result.changes !== 1) throw new Error(message);
}

/**
 * SQLite metadata repository. It deliberately does not perform filesystem
 * operations: a resource becomes AVAILABLE only after the storage service
 * has completed its verified same-volume promotion.
 */
export function createResourceRepository({ database, now = () => Date.now() } = {}) {
  if (!database || typeof database.runAsync !== "function" ||
      typeof database.getFirstAsync !== "function" ||
      typeof database.getAllAsync !== "function" ||
      typeof database.withExclusiveTransactionAsync !== "function") {
    throw new TypeError("A compatible Expo SQLite database is required.");
  }
  if (typeof now !== "function") throw new TypeError("now must be a function.");

  async function transaction(task) {
    return database.withExclusiveTransactionAsync(task);
  }

  return Object.freeze({
    async createOperation(input) {
      const operationId = requiredString(input?.operationId, "Operation ID", 80);
      if (!OPERATION_ID.test(operationId)) throw new TypeError("Operation ID format is invalid.");
      const candidateId = requiredString(input?.candidateId, "Candidate ID", 128);
      const extension = input?.expectedExtension;
      if (!EXTENSIONS.has(extension)) throw new TypeError("Expected extension is not supported.");
      if (!Number.isSafeInteger(input?.maxBytes) || input.maxBytes < 1 || input.maxBytes > MAX_BYTES) {
        throw new RangeError("Maximum download size is invalid.");
      }
      const timestamp = validTime(now());
      await database.runAsync(
        `INSERT INTO download_operations
          (operation_id, candidate_id, local_resource_id, state, expected_extension,
           max_bytes, approval_consumed_at, created_at, updated_at, error_code)
         VALUES (?, ?, NULL, 'AWAITING_APPROVAL', ?, ?, NULL, ?, ?, NULL)`,
        operationId, candidateId, extension, input.maxBytes, timestamp, timestamp
      );
      return Object.freeze({ operationId, candidateId, state: "AWAITING_APPROVAL", createdAt: timestamp });
    },

    async transitionOperation({ operationId, from, to, errorCode = null, approvalConsumedAt = null }) {
      if (!OPERATION_ID.test(operationId ?? "") || !OPERATION_STATES.has(from) ||
          !TRANSITIONS[from]?.has(to)) {
        throw new TypeError("Download operation transition is not allowed.");
      }
      const timestamp = validTime(now());
      if (errorCode !== null) requiredString(errorCode, "Error code", 64);
      if (approvalConsumedAt !== null) validTime(approvalConsumedAt);
      if (from === "AWAITING_APPROVAL" && to === "DOWNLOADING" && approvalConsumedAt === null) {
        throw new TypeError("A consumed user approval timestamp is required before downloading.");
      }
      if (!(from === "AWAITING_APPROVAL" && to === "DOWNLOADING") && approvalConsumedAt !== null) {
        throw new TypeError("Approval consumption time is only valid when entering DOWNLOADING.");
      }
      const result = await database.runAsync(
        `UPDATE download_operations
         SET state = ?, updated_at = ?, error_code = ?,
             approval_consumed_at = COALESCE(?, approval_consumed_at)
         WHERE operation_id = ? AND state = ?`,
        to, timestamp, errorCode, approvalConsumedAt, operationId, from
      );
      assertChanges(result, "Download operation state changed concurrently or does not exist.");
      return Object.freeze({ operationId, state: to, updatedAt: timestamp });
    },

    async prepareCommit({ operationId, stagingFileToken, resource }) {
      if (!OPERATION_ID.test(operationId ?? "")) throw new TypeError("Operation ID format is invalid.");
      if (typeof stagingFileToken !== "string" ||
          !/^resource-[A-Za-z0-9_-]{3,80}\.part$/.test(stagingFileToken)) {
        throw new TypeError("Staging file token is invalid.");
      }
      const localResourceId = requiredString(resource?.localResourceId, "Local resource ID", 80);
      if (!RESOURCE_ID.test(localResourceId)) throw new TypeError("Local resource ID format is invalid.");
      const candidateId = requiredString(resource?.candidateId, "Candidate ID", 128);
      const sourceId = requiredString(resource?.sourceId, "Source ID", 128);
      const sourceUrl = requiredString(resource?.sourceUrl, "Source URL", 2048);
      const displayName = requiredString(resource?.displayName, "Display name", 256);
      if (displayName.includes("/") || displayName.includes(String.fromCharCode(92)) ||
          [...displayName].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
          displayName === "." || displayName === "..") {
        throw new TypeError("Display name contains unsafe characters.");
      }
      const mediaType = requiredString(resource?.mediaType, "Media type", 128);
      const extension = resource?.extension;
      if (!EXTENSIONS.has(extension)) throw new TypeError("Resource extension is not supported.");
      const expectedMediaTypes = {
        glb: new Set(["model/gltf-binary", "application/octet-stream"]),
        png: new Set(["image/png"]),
        jpg: new Set(["image/jpeg"]),
        jpeg: new Set(["image/jpeg"])
      };
      if (!expectedMediaTypes[extension].has(mediaType.toLowerCase())) {
        throw new TypeError("Resource media type does not match its extension.");
      }
      let parsedSourceUrl;
      try { parsedSourceUrl = new URL(sourceUrl); } catch {
        throw new TypeError("Source URL is invalid.");
      }
      if (parsedSourceUrl.protocol !== "https:" || parsedSourceUrl.username ||
          parsedSourceUrl.password || parsedSourceUrl.hash || parsedSourceUrl.port) {
        throw new TypeError("Source URL does not meet the secure provenance policy.");
      }
      if (!Number.isSafeInteger(resource?.byteSize) || resource.byteSize < 1 || resource.byteSize > MAX_BYTES) {
        throw new RangeError("Resource byte size is invalid.");
      }
      if (typeof resource?.sha256 !== "string" || !SHA256.test(resource.sha256)) {
        throw new TypeError("Resource SHA-256 digest is invalid.");
      }
      const relativePath = requiredString(resource?.relativePath, "Relative path", 128);
      const expectedRelativePath = `resources/${localResourceId}.${extension}`;
      if (!RELATIVE_PATH.test(relativePath) || relativePath !== expectedRelativePath) {
        throw new TypeError("Resource relative path must match its generated local identifier and extension.");
      }
      const timestamp = validTime(now());

      await transaction(async tx => {
        await tx.runAsync(
          `INSERT INTO resources
           (local_resource_id, candidate_id, source_id, source_url, display_name,
            media_type, extension, byte_size, sha256, relative_path, state,
            created_at, updated_at, verified_at, last_error_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMMITTING', ?, ?, ?, NULL)`,
          localResourceId, candidateId, sourceId, sourceUrl, displayName,
          mediaType, extension, resource.byteSize, resource.sha256, relativePath,
          timestamp, timestamp, timestamp
        );
        const updated = await tx.runAsync(
          `UPDATE download_operations
           SET state = 'COMMITTING', local_resource_id = ?, staging_file_token = ?, updated_at = ?
           WHERE operation_id = ? AND candidate_id = ? AND expected_extension = ?
             AND max_bytes >= ? AND state = 'VERIFYING'`,
          localResourceId, stagingFileToken, timestamp, operationId, candidateId, extension, resource.byteSize
        );
        assertChanges(updated, "Operation is not ready to commit or resource binding does not match.");
      });

      return Object.freeze({ operationId, localResourceId, state: "COMMITTING", relativePath });
    },

    async markAvailable({ operationId, localResourceId }) {
      if (!OPERATION_ID.test(operationId ?? "") || !RESOURCE_ID.test(localResourceId ?? "")) {
        throw new TypeError("Commit identifiers are invalid.");
      }
      const timestamp = validTime(now());
      await transaction(async tx => {
        const resourceUpdate = await tx.runAsync(
          `UPDATE resources SET state = 'AVAILABLE', updated_at = ?, verified_at = ?
           WHERE local_resource_id = ? AND state = 'COMMITTING'`,
          timestamp, timestamp, localResourceId
        );
        assertChanges(resourceUpdate, "Resource is not in COMMITTING state.");
        const operationUpdate = await tx.runAsync(
          `UPDATE download_operations SET state = 'COMPLETED', staging_file_token = NULL, updated_at = ?
           WHERE operation_id = ? AND local_resource_id = ? AND state = 'COMMITTING'`,
          timestamp, operationId, localResourceId
        );
        assertChanges(operationUpdate, "Download operation is not ready to complete.");
      });
      return Object.freeze({ operationId, localResourceId, state: "AVAILABLE", updatedAt: timestamp });
    },

    async listAvailableResources() {
      const rows = await database.getAllAsync(
        `SELECT local_resource_id, candidate_id, source_id, display_name,
                media_type, extension, byte_size, sha256, created_at,
                updated_at, verified_at
         FROM resources
         WHERE state = 'AVAILABLE'
         ORDER BY created_at DESC, local_resource_id ASC`
      );
      return Object.freeze(rows.map(row => Object.freeze({ ...row })));
    },

    async getAvailableResource(localResourceId) {
      if (!RESOURCE_ID.test(localResourceId ?? "")) throw new TypeError("Local resource ID format is invalid.");
      const row = await database.getFirstAsync(
        `SELECT local_resource_id, candidate_id, source_id, source_url, display_name,
                media_type, extension, byte_size, sha256, relative_path, created_at,
                updated_at, verified_at
         FROM resources
         WHERE local_resource_id = ? AND state = 'AVAILABLE'`,
        localResourceId
      );
      return row ? Object.freeze({ ...row }) : null;
    },

    async markUnavailable({ localResourceId, state, errorCode }) {
      if (!RESOURCE_ID.test(localResourceId ?? "") || !["MISSING", "QUARANTINED"].includes(state)) {
        throw new TypeError("Resource unavailable transition is invalid.");
      }
      requiredString(errorCode, "Error code", 64);
      const timestamp = validTime(now());
      const result = await database.runAsync(
        `UPDATE resources SET state = ?, updated_at = ?, last_error_code = ?
         WHERE local_resource_id = ? AND state = 'AVAILABLE'`,
        state, timestamp, errorCode, localResourceId
      );
      assertChanges(result, "Resource is not AVAILABLE or changed concurrently.");
      return Object.freeze({ localResourceId, state, updatedAt: timestamp });
    },

    async markStaleOperationsFailed({ olderThanMs = 7 * 24 * 60 * 60 * 1000 } = {}) {
      if (!Number.isSafeInteger(olderThanMs) || olderThanMs < 60 * 60 * 1000 ||
          olderThanMs > 30 * 24 * 60 * 60 * 1000) {
        throw new RangeError("Stale operation age is invalid.");
      }
      const timestamp = validTime(now());
      const cutoff = Math.max(0, timestamp - olderThanMs);
      let failed = 0;
      await transaction(async tx => {
        const result = await tx.runAsync(
          `UPDATE download_operations
           SET state = 'FAILED', error_code = 'STALE_OPERATION_EXPIRED', updated_at = ?
           WHERE state IN ('AWAITING_APPROVAL', 'DOWNLOADING', 'VERIFYING')
             AND updated_at <= ?`,
          timestamp, cutoff
        );
        failed = Number.isSafeInteger(result?.changes) && result.changes >= 0 ? result.changes : 0;
      });
      return Object.freeze({ failed, cutoff });
    },

    async listProtectedStagingTokens() {
      const rows = await database.getAllAsync(
        `SELECT staging_file_token
         FROM download_operations
         WHERE state IN ('AWAITING_APPROVAL', 'DOWNLOADING', 'VERIFYING', 'COMMITTING')
           AND staging_file_token IS NOT NULL
         ORDER BY staging_file_token ASC`
      );
      const tokens = [];
      const seen = new Set();
      for (const row of rows) {
        const token = row?.staging_file_token;
        if (typeof token !== "string" || !/^resource-[A-Za-z0-9_-]{3,80}\.part$/.test(token) || seen.has(token)) continue;
        seen.add(token);
        tokens.push(token);
      }
      return Object.freeze(tokens);
    },

    async listRecoverableCommits() {
      const rows = await database.getAllAsync(
        `SELECT r.local_resource_id, r.relative_path, r.byte_size, r.sha256,
                r.extension, r.media_type,
                o.operation_id, o.candidate_id, o.staging_file_token, o.max_bytes, o.updated_at
         FROM resources r
         INNER JOIN download_operations o
           ON o.local_resource_id = r.local_resource_id
         WHERE r.state = 'COMMITTING' AND o.state = 'COMMITTING'
         ORDER BY o.updated_at ASC`
      );
      return Object.freeze(rows.map(row => Object.freeze({ ...row })));
    },

    async requestDeletion(localResourceId) {
      if (!RESOURCE_ID.test(localResourceId ?? "")) throw new TypeError("Local resource ID format is invalid.");
      const timestamp = validTime(now());
      const result = await database.runAsync(
        `UPDATE resources SET state = 'DELETE_PENDING', updated_at = ?, last_error_code = NULL
         WHERE local_resource_id = ? AND state = 'AVAILABLE'`,
        timestamp, localResourceId
      );
      assertChanges(result, "Resource is not AVAILABLE or changed concurrently.");
      return Object.freeze({ localResourceId, state: "DELETE_PENDING", updatedAt: timestamp });
    },

    async listPendingDeletions() {
      const rows = await database.getAllAsync(
        `SELECT local_resource_id, extension, media_type, byte_size, sha256, relative_path
         FROM resources WHERE state = 'DELETE_PENDING' ORDER BY updated_at ASC`
      );
      return Object.freeze(rows.map(row => Object.freeze({ ...row })));
    },

    async completeDeletion({ localResourceId }) {
      if (!RESOURCE_ID.test(localResourceId ?? "")) throw new TypeError("Local resource ID format is invalid.");
      const timestamp = validTime(now());
      const result = await database.runAsync(
        `UPDATE resources SET state = 'MISSING', updated_at = ?, last_error_code = NULL
         WHERE local_resource_id = ? AND state = 'DELETE_PENDING'`,
        timestamp, localResourceId
      );
      assertChanges(result, "Resource is not DELETE_PENDING or changed concurrently.");
      return Object.freeze({ localResourceId, state: "MISSING", updatedAt: timestamp });
    },

    async quarantinePendingDeletion({ localResourceId, errorCode = "DELETE_IDENTITY_MISMATCH" }) {
      if (!RESOURCE_ID.test(localResourceId ?? "")) throw new TypeError("Local resource ID format is invalid.");
      requiredString(errorCode, "Error code", 64);
      const timestamp = validTime(now());
      const result = await database.runAsync(
        `UPDATE resources SET state = 'QUARANTINED', updated_at = ?, last_error_code = ?
         WHERE local_resource_id = ? AND state = 'DELETE_PENDING'`,
        timestamp, errorCode, localResourceId
      );
      assertChanges(result, "Resource is not DELETE_PENDING or changed concurrently.");
      return Object.freeze({ localResourceId, state: "QUARANTINED", updatedAt: timestamp });
    }
  });
}
