import { migrateResourceStorage } from "./schema.mjs";
import { createResourceRepository } from "./resource-repository.mjs";
import { createLocalResourceRecoveryService } from "./local-resource-recovery-service.mjs";
import { createStorageQuotaManager } from "./storage-quota-manager.mjs";
import { createStagingCleanupService } from "./staging-cleanup-service.mjs";
import { createCommittedResourceDeletionService } from "./committed-resource-deletion-service.mjs";
import { createLocalResourceLookupService } from "./local-resource-lookup-service.mjs";
import { createLocalResourceAccessService } from "./local-resource-access-service.mjs";

/**
 * Initializes the persistent metadata store and replays interrupted COMMITTING
 * operations before the app exposes its local resource library.
 */
export async function initializeLocalResourceStorage({ database, storageClient } = {}) {
  if (!database || typeof database.withExclusiveTransactionAsync !== "function") {
    throw new TypeError("A compatible SQLite database is required.");
  }
  if (!storageClient || typeof storageClient.promoteTempFile !== "function") {
    throw new TypeError("A native resource storage client is required.");
  }

  await migrateResourceStorage(database);
  const quotaManager = createStorageQuotaManager({ database });
  await quotaManager.initialize();
  const repository = createResourceRepository({ database });
  const recovery = createLocalResourceRecoveryService({ repository, storageClient });
  const recoveryResult = await recovery.recover();
  const staleOperationRecovery = await repository.markStaleOperationsFailed();
  const deletionService = typeof storageClient.deleteCommittedResource === "function"
    ? createCommittedResourceDeletionService({ repository, storageClient })
    : null;
  const localResourceAccessService =
    typeof storageClient.verifyCommittedResource === "function" &&
    typeof storageClient.createResourceAccessGrant === "function" &&
    typeof storageClient.readResourceChunk === "function" &&
    typeof storageClient.revokeResourceAccessGrant === "function" &&
    typeof storageClient.createLocalHandleId === "function"
      ? createLocalResourceAccessService({
          lookupService: createLocalResourceLookupService({ repository, storageClient }),
          storageClient,
          handleIdFactory: () => storageClient.createLocalHandleId()
        })
      : null;
  const deletionRecovery = deletionService
    ? await deletionService.recoverPendingDeletions()
    : Object.freeze({ checked: 0, deleted: 0, quarantined: 0, pending: 0, available: false });
  const stagingCleanup = typeof storageClient.listStagingFiles === "function" &&
      typeof storageClient.deleteTempFile === "function"
    ? await createStagingCleanupService({ repository, storageClient }).cleanup()
    : Object.freeze({ available: false, reason: "NATIVE_STAGING_CLEANUP_UNAVAILABLE" });
  const quotaReconciliation = await quotaManager.reconcile();

  return Object.freeze({
    repository,
    deletionService,
    localResourceAccessService,
    quotaManager,
    recoveryResult,
    staleOperationRecovery,
    deletionRecovery,
    stagingCleanup,
    quotaReconciliation,
    ready: true
  });
}
