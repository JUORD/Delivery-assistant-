import type { ResourceRepository } from "./resource-repository.mjs";
import type { ResourceRecoveryResult } from "./local-resource-recovery-service.mjs";
import type { NativeResourceStorageClient } from "../security/native-http-client.mjs";
import type { ExpoSQLiteDatabaseLike } from "./schema.mjs";
import type { StorageQuotaManager } from "./storage-quota-manager.mjs";

export interface InitializedLocalResourceStorage {
  readonly repository: ResourceRepository;
  readonly recoveryResult: ResourceRecoveryResult;
  readonly staleOperationRecovery: Readonly<{ failed: number; cutoff: number }>;
  readonly deletionRecovery: Readonly<{ checked: number; deleted: number; quarantined: number; pending: number }>;
  readonly stagingCleanup: Readonly<{
    available?: false;
    reason?: string;
    inspected?: number;
    eligible?: number;
    deleted?: number;
    failed?: number;
    skippedEligible?: number;
    protected?: number;
  }>;
  readonly quotaManager: StorageQuotaManager;
  readonly quotaReconciliation: Readonly<{ committed: number; released: number }>;
  readonly ready: true;
}
export declare function initializeLocalResourceStorage(options: {
  database: ExpoSQLiteDatabaseLike;
  storageClient: Pick<NativeResourceStorageClient, "promoteTempFile" | "deleteCommittedResource"> & Partial<Pick<NativeResourceStorageClient, "listStagingFiles" | "deleteTempFile">>;
}): Promise<InitializedLocalResourceStorage>;
