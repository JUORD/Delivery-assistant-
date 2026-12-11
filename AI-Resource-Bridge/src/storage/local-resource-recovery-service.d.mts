import type { ResourceRepository } from "./resource-repository.mjs";
import type { NativeResourceStorageClient } from "../security/native-http-client.mjs";

export interface ResourceRecoveryResult {
  readonly checked: number;
  readonly recovered: number;
  readonly pending: readonly {
    readonly operationId: string | null;
    readonly code: "RECOVERY_METADATA_INVALID" | "RECOVERY_RETRY_REQUIRED";
  }[];
}
export interface LocalResourceRecoveryService {
  /** Replays COMMITTING rows; unresolved rows remain pending for a later retry. */
  recover(): Promise<ResourceRecoveryResult>;
}
export declare function createLocalResourceRecoveryService(options: {
  repository: Pick<ResourceRepository, "listRecoverableCommits" | "markAvailable">;
  storageClient: Pick<NativeResourceStorageClient, "promoteTempFile">;
}): LocalResourceRecoveryService;
