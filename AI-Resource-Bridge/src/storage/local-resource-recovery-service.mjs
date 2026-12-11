const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const OPERATION_ID = /^op-[A-Za-z0-9_-]{16,64}$/;
const TEMP_FILE_TOKEN = /^resource-[A-Za-z0-9_-]{3,80}\.part$/;
const SHA256 = /^[a-f0-9]{64}$/;
const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);
const MAX_BYTES = 50 * 1024 * 1024;

/**
 * Replays COMMITTING rows after process death. Native promotion is idempotent:
 * it either completes the staging rename or verifies the already-renamed
 * final file. Failures remain COMMITTING for a later retry; no row is marked
 * AVAILABLE merely because a file happens to exist.
 */
export function createLocalResourceRecoveryService({ repository, storageClient } = {}) {
  if (!repository || typeof repository.listRecoverableCommits !== "function" ||
      typeof repository.markAvailable !== "function") {
    throw new TypeError("A recoverable resource repository is required.");
  }
  if (!storageClient || typeof storageClient.promoteTempFile !== "function") {
    throw new TypeError("A native idempotent resource storage client is required.");
  }

  let recoveryPromise = null;

  async function runRecovery() {
      const rows = await repository.listRecoverableCommits();
      const pending = [];
      let recovered = 0;

      for (const row of rows) {
        const valid = row && OPERATION_ID.test(row.operation_id ?? "") &&
          RESOURCE_ID.test(row.local_resource_id ?? "") &&
          typeof row.staging_file_token === "string" && TEMP_FILE_TOKEN.test(row.staging_file_token) &&
          EXTENSIONS.has(row.extension) &&
          typeof row.media_type === "string" && row.media_type.length > 0 &&
          Number.isSafeInteger(row.byte_size) && row.byte_size > 0 &&
          Number.isSafeInteger(row.max_bytes) && row.max_bytes >= row.byte_size &&
          row.max_bytes <= MAX_BYTES &&
          typeof row.sha256 === "string" && SHA256.test(row.sha256) &&
          row.relative_path === `resources/${row.local_resource_id}.${row.extension}`;

        if (!valid) {
          pending.push(Object.freeze({
            operationId: typeof row?.operation_id === "string" ? row.operation_id : null,
            code: "RECOVERY_METADATA_INVALID"
          }));
          continue;
        }

        try {
          const promoted = await storageClient.promoteTempFile({
            tempFileToken: row.staging_file_token,
            localResourceId: row.local_resource_id,
            extension: row.extension,
            contentType: row.media_type,
            expectedByteCount: row.byte_size,
            maxBytes: row.max_bytes,
            expectedSha256: row.sha256
          });
          if (!promoted || promoted.localResourceId !== row.local_resource_id ||
              promoted.relativePath !== row.relative_path ||
              promoted.byteCount !== row.byte_size || promoted.sha256 !== row.sha256) {
            throw new Error("Native recovery result did not match committed metadata.");
          }
          await repository.markAvailable({
            operationId: row.operation_id,
            localResourceId: row.local_resource_id
          });
          recovered += 1;
        } catch {
          // Keep COMMITTING metadata and its staging token intact. A transient
          // filesystem/database error must not turn an uncertain file into an
          // AVAILABLE resource or destroy the only recoverable copy.
          pending.push(Object.freeze({
            operationId: row.operation_id,
            code: "RECOVERY_RETRY_REQUIRED"
          }));
        }
      }

      return Object.freeze({
        checked: rows.length,
        recovered,
        pending: Object.freeze(pending)
      });
  }

  return Object.freeze({
    recover() {
      if (recoveryPromise) return recoveryPromise;
      recoveryPromise = runRecovery().finally(() => {
        recoveryPromise = null;
      });
      return recoveryPromise;
    }
  });
}
