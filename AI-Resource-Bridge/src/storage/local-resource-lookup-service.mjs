const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const EXTENSION_MIME = Object.freeze({
  glb: "model/gltf-binary",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg"
});
const MAX_BYTES = 50 * 1024 * 1024;

/**
 * Returns only SQLite AVAILABLE resources whose private file has just been
 * rechecked natively for containment, signature, byte count, MIME, and SHA-256.
 */
export function createLocalResourceLookupService({ repository, storageClient } = {}) {
  if (!repository || typeof repository.getAvailableResource !== "function" ||
      typeof repository.markUnavailable !== "function") {
    throw new TypeError("A verified resource repository is required.");
  }
  if (!storageClient || typeof storageClient.verifyCommittedResource !== "function") {
    throw new TypeError("A native resource integrity verifier is required.");
  }

  return Object.freeze({
    async getLocalResource(localResourceId) {
      if (typeof localResourceId !== "string" || !RESOURCE_ID.test(localResourceId)) {
        throw new TypeError("Local resource ID format is invalid.");
      }
      const row = await repository.getAvailableResource(localResourceId);
      if (!row) return null;

      const expectedPath = `resources/${localResourceId}.${row.extension}`;
      const metadataValid = row.local_resource_id === localResourceId &&
        Object.prototype.hasOwnProperty.call(EXTENSION_MIME, row.extension) &&
        row.media_type === EXTENSION_MIME[row.extension] &&
        Number.isSafeInteger(row.byte_size) && row.byte_size > 0 && row.byte_size <= MAX_BYTES &&
        typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256) &&
        row.relative_path === expectedPath;
      if (!metadataValid) {
        await repository.markUnavailable({
          localResourceId, state: "QUARANTINED", errorCode: "RESOURCE_METADATA_INVALID"
        });
        return null;
      }

      const result = await storageClient.verifyCommittedResource({
        localResourceId,
        extension: row.extension,
        contentType: row.media_type,
        expectedByteCount: row.byte_size,
        expectedSha256: row.sha256
      });
      if (!result || result.localResourceId !== localResourceId ||
          !["AVAILABLE", "MISSING", "QUARANTINED"].includes(result.state)) {
        throw new Error("Native local resource verification returned an invalid result.");
      }

      if (result.state === "MISSING") {
        await repository.markUnavailable({
          localResourceId, state: "MISSING", errorCode: "RESOURCE_FILE_MISSING"
        });
        return null;
      }
      if (result.state === "QUARANTINED") {
        await repository.markUnavailable({
          localResourceId, state: "QUARANTINED", errorCode: "RESOURCE_INTEGRITY_FAILED"
        });
        return null;
      }

      if (result.relativePath !== expectedPath ||
          result.byteCount !== row.byte_size ||
          result.sha256 !== row.sha256 ||
          result.validatedExtension !== row.extension ||
          result.contentType !== row.media_type) {
        await repository.markUnavailable({
          localResourceId, state: "QUARANTINED", errorCode: "RESOURCE_METADATA_MISMATCH"
        });
        return null;
      }

      return Object.freeze({
        localResourceId,
        candidateId: row.candidate_id,
        sourceId: row.source_id,
        sourceUrl: row.source_url,
        displayName: row.display_name,
        contentType: row.media_type,
        extension: row.extension,
        byteSize: row.byte_size,
        sha256: row.sha256,
        relativePath: expectedPath,
        state: "AVAILABLE"
      });
    }
  });
}
