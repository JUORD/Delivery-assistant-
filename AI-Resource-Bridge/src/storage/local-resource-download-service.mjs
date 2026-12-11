const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);
const OPERATION_ID = /^op-[A-Za-z0-9_-]{16,64}$/;
const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_BYTES = 50 * 1024 * 1024;

function validateInput(binding, metadata) {
  if (!binding || typeof binding !== "object" ||
      typeof binding.candidateId !== "string" || !binding.candidateId ||
      typeof binding.inspectedUrl !== "string" || !binding.inspectedUrl ||
      !EXTENSIONS.has(binding.expectedExtension) ||
      !Number.isSafeInteger(binding.maxBytes) || binding.maxBytes < 1 || binding.maxBytes > MAX_BYTES) {
    throw new TypeError("Inspected download binding is invalid.");
  }
  if (!metadata || typeof metadata !== "object" ||
      typeof metadata.sourceId !== "string" || !metadata.sourceId ||
      typeof metadata.displayName !== "string" || !metadata.displayName) {
    throw new TypeError("Inspected resource metadata is invalid.");
  }
}

function assertIdentifier(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new TypeError(label + " generator returned an invalid identifier.");
  }
  return value;
}

/**
 * Coordinates the trusted approval executor, SQLite operation state, native
 * verified promotion, and the final AVAILABLE transition. Invoke download()
 * only from the explicit user confirmation callback.
 */
export function createLocalResourceDownloadService({
  repository, executor, storageClient, cleanupTempFile, idFactory, quotaManager
} = {}) {
  if (!repository || typeof repository.createOperation !== "function" ||
      typeof repository.transitionOperation !== "function" ||
      typeof repository.prepareCommit !== "function" ||
      typeof repository.markAvailable !== "function") {
    throw new TypeError("A resource metadata repository is required.");
  }
  if (!executor || typeof executor.approveAndDownload !== "function") {
    throw new TypeError("A trusted approved-download executor is required.");
  }
  if (!storageClient || typeof storageClient.promoteTempFile !== "function") {
    throw new TypeError("A native resource storage client is required.");
  }
  if (!quotaManager || typeof quotaManager.reserve !== "function" ||
      typeof quotaManager.commit !== "function" || typeof quotaManager.release !== "function") {
    throw new TypeError("A storage quota manager is required.");
  }
  if (typeof cleanupTempFile !== "function") {
    throw new TypeError("A temporary-file cleanup function is required.");
  }
  if (typeof idFactory !== "function") throw new TypeError("An opaque identifier factory is required.");

  return Object.freeze({
    async download(binding, metadata) {
      validateInput(binding, metadata);
      const operationId = assertIdentifier(idFactory("operation"), OPERATION_ID, "Operation");
      await repository.createOperation({
        operationId,
        candidateId: binding.candidateId,
        expectedExtension: binding.expectedExtension,
        maxBytes: binding.maxBytes
      });

      let state = "AWAITING_APPROVAL";
      let temporary = null;
      let reservationCreated = false;
      try {
        await quotaManager.reserve({ operationId, bytes: binding.maxBytes });
        reservationCreated = true;
        temporary = await executor.approveAndDownload(binding, {
          onApprovalConsumed: async timestamp => {
            await repository.transitionOperation({
              operationId,
              from: "AWAITING_APPROVAL",
              to: "DOWNLOADING",
              approvalConsumedAt: timestamp
            });
            state = "DOWNLOADING";
          }
        });

        await repository.transitionOperation({
          operationId, from: "DOWNLOADING", to: "VERIFYING"
        });
        state = "VERIFYING";

        if (!temporary || temporary.candidateId !== binding.candidateId ||
            temporary.inspectedUrl !== binding.inspectedUrl ||
            temporary.validatedExtension !== binding.expectedExtension ||
            !Number.isSafeInteger(temporary.byteCount) || temporary.byteCount < 1 ||
            temporary.byteCount > binding.maxBytes ||
            typeof temporary.sha256 !== "string" || !SHA256.test(temporary.sha256) ||
            typeof temporary.tempFileToken !== "string" ||
            typeof temporary.contentType !== "string") {
          throw new Error("Verified temporary download does not match the inspected resource.");
        }

        const localResourceId = assertIdentifier(idFactory("resource"), RESOURCE_ID, "Resource");
        const relativePath = `resources/${localResourceId}.${binding.expectedExtension}`;
        const prepared = await repository.prepareCommit({
          operationId,
          stagingFileToken: temporary.tempFileToken,
          resource: {
            localResourceId,
            candidateId: binding.candidateId,
            sourceId: metadata.sourceId,
            sourceUrl: binding.inspectedUrl,
            displayName: metadata.displayName,
            mediaType: temporary.contentType,
            extension: binding.expectedExtension,
            byteSize: temporary.byteCount,
            sha256: temporary.sha256,
            relativePath
          }
        });
        state = "COMMITTING";

        const promoted = await storageClient.promoteTempFile({
          tempFileToken: temporary.tempFileToken,
          localResourceId,
          extension: binding.expectedExtension,
          contentType: temporary.contentType,
          expectedByteCount: temporary.byteCount,
          maxBytes: binding.maxBytes,
          expectedSha256: temporary.sha256
        });
        if (!promoted || promoted.localResourceId !== localResourceId ||
            promoted.relativePath !== relativePath ||
            promoted.byteCount !== temporary.byteCount ||
            promoted.sha256 !== temporary.sha256) {
          throw new Error("Native storage promotion did not match the committed metadata.");
        }

        await repository.markAvailable({ operationId, localResourceId });
        state = "AVAILABLE";
        let quotaReconciliationPending = false;
        try {
          // The resource is already durably AVAILABLE. If this ledger update
          // fails, retain the reservation and let startup reconciliation
          // repair it; releasing here could undercount committed disk usage.
          await quotaManager.commit({ operationId, actualBytes: temporary.byteCount });
        } catch {
          quotaReconciliationPending = true;
        }
        return Object.freeze({
          operationId,
          localResourceId,
          state: "AVAILABLE",
          displayName: metadata.displayName,
          extension: binding.expectedExtension,
          byteSize: temporary.byteCount,
          sha256: temporary.sha256,
          relativePath,
          quotaReconciliationPending
        });
      } catch (error) {
        // COMMITTING is deliberately retained for startup recovery: the file
        // may already have been atomically renamed before SQLite was updated.
        if (state !== "COMMITTING" && state !== "AVAILABLE") {
          if (reservationCreated) {
            try { await quotaManager.release({ operationId }); } catch { /* startup reconciliation can release terminal operations */ }
          }
          try {
            await repository.transitionOperation({
              operationId, from: state, to: "FAILED", errorCode: "DOWNLOAD_PIPELINE_FAILED"
            });
          } catch { /* preserve the original failure; recovery can inspect stale rows */ }
          if (temporary?.tempFileToken) {
            try { await cleanupTempFile(temporary.tempFileToken); } catch { /* best effort */ }
          }
        }
        throw error;
      }
    }
  });
}
