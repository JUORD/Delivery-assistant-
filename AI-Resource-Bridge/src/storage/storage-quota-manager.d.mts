export interface StorageQuotaSnapshot {
  readonly quotaBytes: number;
  readonly usedBytes: number;
  readonly reservedBytes: number;
  readonly availableBytes: number;
}
export interface StorageQuotaManager {
  initialize(): Promise<void>;
  reserve(input: { operationId: string; bytes: number; now?: number }): Promise<Readonly<Record<string, number | string | boolean>>>;
  commit(input: { operationId: string; actualBytes: number; now?: number }): Promise<Readonly<{ operationId: string; actualBytes: number; releasedBytes: number }>>;
  release(input: { operationId: string; now?: number }): Promise<Readonly<{ operationId: string; released: boolean }>>;
  reconcile(input?: { now?: number }): Promise<Readonly<{ committed: number; released: number }>>;
  getSnapshot(): Promise<StorageQuotaSnapshot>;
}
export declare function createStorageQuotaManager(options: {
  database: unknown;
  quotaBytes?: number;
}): StorageQuotaManager;
