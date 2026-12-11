import type { DownloadApprovalBinding } from "../security/download-approval-gate.mjs";
import type { ApprovedDownloadExecutor } from "../security/approved-download-executor.mjs";
import type { ResourceRepository, ResourceExtension } from "./resource-repository.mjs";
import type { NativeResourceStorageClient } from "../security/native-http-client.mjs";
import type { StorageQuotaManager } from "./storage-quota-manager.mjs";

export interface InspectedLocalResourceMetadata {
  readonly sourceId: string;
  readonly displayName: string;
}
export interface LocalResourceDownloadResult {
  readonly operationId: string;
  readonly localResourceId: string;
  readonly state: "AVAILABLE";
  readonly displayName: string;
  readonly extension: ResourceExtension;
  readonly byteSize: number;
  readonly sha256: string;
  readonly relativePath: string;
  readonly quotaReconciliationPending: boolean;
}
export interface LocalResourceDownloadService {
  /** Invoke only from the explicit trusted user confirmation callback. */
  download(binding: DownloadApprovalBinding, metadata: InspectedLocalResourceMetadata): Promise<LocalResourceDownloadResult>;
}
export declare function createLocalResourceDownloadService(options: {
  repository: ResourceRepository;
  executor: ApprovedDownloadExecutor;
  storageClient: NativeResourceStorageClient;
  cleanupTempFile(token: string): void | Promise<void>;
  idFactory(kind: "operation" | "resource"): string;
  quotaManager: Pick<StorageQuotaManager, "reserve" | "commit" | "release">;
}): LocalResourceDownloadService;
