const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);
const SHA256 = /^[a-f0-9]{64}$/;

function validRecord(row) {
  return row && RESOURCE_ID.test(row.local_resource_id ?? "") &&
    EXTENSIONS.has(row.extension) && typeof row.media_type === "string" &&
    row.media_type.length > 0 && Number.isSafeInteger(row.byte_size) &&
    row.byte_size > 0 && row.byte_size <= 50 * 1024 * 1024 &&
    typeof row.sha256 === "string" && SHA256.test(row.sha256) &&
    row.relative_path === `resources/${row.local_resource_id}.${row.extension}`;
}

/**
 * Delete only after an explicit user action. The durable DELETE_PENDING state
 * makes the operation retryable after process death; quota usage is released
 * only when the row leaves DELETE_PENDING.
 */
export function createCommittedResourceDeletionService({ repository, storageClient } = {}) {
  if (!repository || typeof repository.requestDeletion !== "function" ||
      typeof repository.listPendingDeletions !== "function" ||
      typeof repository.completeDeletion !== "function" ||
      typeof repository.quarantinePendingDeletion !== "function") {
    throw new TypeError("A committed-resource deletion repository is required.");
  }
  if (!storageClient || typeof storageClient.deleteCommittedResource !== "function") {
    throw new TypeError("A verified native resource deletion client is required.");
  }

  async function process(row) {
    if (!validRecord(row)) {
      if (RESOURCE_ID.test(row?.local_resource_id ?? "")) {
        await repository.quarantinePendingDeletion({ localResourceId: row.local_resource_id });
      }
      return Object.freeze({ localResourceId: row?.local_resource_id ?? null, state: RESOURCE_ID.test(row?.local_resource_id ?? "") ? "QUARANTINED" : "PENDING" });
    }
    const result = await storageClient.deleteCommittedResource({
      localResourceId: row.local_resource_id,
      extension: row.extension,
      contentType: row.media_type,
      expectedByteCount: row.byte_size,
      expectedSha256: row.sha256
    });
    if (!result || result.localResourceId !== row.local_resource_id ||
        !["DELETED", "IDENTITY_MISMATCH"].includes(result.state)) {
      throw new Error("Native deletion result does not match the pending resource.");
    }
    if (result.state === "IDENTITY_MISMATCH") {
      await repository.quarantinePendingDeletion({ localResourceId: row.local_resource_id });
      return Object.freeze({ localResourceId: row.local_resource_id, state: "QUARANTINED" });
    }
    await repository.completeDeletion({ localResourceId: row.local_resource_id });
    return Object.freeze({ localResourceId: row.local_resource_id, state: "DELETED" });
  }

  return Object.freeze({
    async deleteAfterUserConfirmation(localResourceId) {
      if (!RESOURCE_ID.test(localResourceId ?? "")) throw new TypeError("Local resource ID format is invalid.");
      await repository.requestDeletion(localResourceId);
      const rows = await repository.listPendingDeletions();
      const row = rows.find(item => item.local_resource_id === localResourceId);
      if (!row) throw new Error("Pending deletion metadata is unavailable.");
      return process(row);
    },
    async recoverPendingDeletions() {
      const rows = await repository.listPendingDeletions();
      let deleted = 0;
      let quarantined = 0;
      let pending = 0;
      for (const row of rows) {
        try {
          const result = await process(row);
          if (result.state === "DELETED") deleted += 1;
          else if (result.state === "QUARANTINED") quarantined += 1;
          else pending += 1;
        } catch {
          pending += 1;
        }
      }
      return Object.freeze({ checked: rows.length, deleted, quarantined, pending });
    }
  });
}
