import { migrateResourceStorage } from "./schema.mjs";
import { createResourceRepository } from "./resource-repository.mjs";
import { createLocalResourceRecoveryService } from "./local-resource-recovery-service.mjs";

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
  const repository = createResourceRepository({ database });
  const recovery = createLocalResourceRecoveryService({ repository, storageClient });
  const recoveryResult = await recovery.recover();

  return Object.freeze({
    repository,
    recoveryResult,
    ready: true
  });
}
