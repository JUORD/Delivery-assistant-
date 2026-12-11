export type ResourceExtension = "glb" | "png" | "jpg" | "jpeg";
export interface ResourceOperationInput {
  readonly operationId: string;
  readonly candidateId: string;
  readonly expectedExtension: ResourceExtension;
  readonly maxBytes: number;
}
export interface CommittingResourceInput {
  readonly localResourceId: string;
  readonly candidateId: string;
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly extension: ResourceExtension;
  readonly byteSize: number;
  readonly sha256: string;
  readonly relativePath: string;
}
export interface AvailableResourceRecord {
  readonly local_resource_id: string;
  readonly candidate_id: string;
  readonly source_id: string;
  readonly source_url: string;
  readonly display_name: string;
  readonly media_type: string;
  readonly extension: ResourceExtension;
  readonly byte_size: number;
  readonly sha256: string;
  readonly relative_path: string;
  readonly created_at: number;
  readonly updated_at: number;
  readonly verified_at: number;
}
export interface AvailableLibraryResourceRecord {
  readonly local_resource_id: string;
  readonly candidate_id: string;
  readonly source_id: string;
  readonly display_name: string;
  readonly media_type: string;
  readonly extension: ResourceExtension;
  readonly byte_size: number;
  readonly sha256: string;
  readonly created_at: number;
  readonly updated_at: number;
  readonly verified_at: number;
}
export interface ResourceRepository {
  createOperation(input: ResourceOperationInput): Promise<{
    readonly operationId: string; readonly candidateId: string;
    readonly state: "AWAITING_APPROVAL"; readonly createdAt: number;
  }>;
  transitionOperation(input: {
    operationId: string; from: string; to: string;
    errorCode?: string | null; approvalConsumedAt?: number | null;
  }): Promise<{ readonly operationId: string; readonly state: string; readonly updatedAt: number }>;
  prepareCommit(input: { operationId: string; stagingFileToken: string; resource: CommittingResourceInput }): Promise<{
    readonly operationId: string; readonly localResourceId: string;
    readonly state: "COMMITTING"; readonly relativePath: string;
  }>;
  markAvailable(input: { operationId: string; localResourceId: string }): Promise<{
    readonly operationId: string; readonly localResourceId: string;
    readonly state: "AVAILABLE"; readonly updatedAt: number;
  }>;
  listAvailableResources(): Promise<readonly AvailableLibraryResourceRecord[]>;
  getAvailableResource(localResourceId: string): Promise<AvailableResourceRecord | null>;
  markUnavailable(input: {
    localResourceId: string;
    state: "MISSING" | "QUARANTINED";
    errorCode: string;
  }): Promise<{ readonly localResourceId: string; readonly state: "MISSING" | "QUARANTINED"; readonly updatedAt: number }>;
  markStaleOperationsFailed(options?: { olderThanMs?: number }): Promise<Readonly<{ failed: number; cutoff: number }>>;
  listProtectedStagingTokens(): Promise<readonly string[]>;
  listRecoverableCommits(): Promise<readonly Record<string, unknown>[]>;
  requestDeletion(localResourceId: string): Promise<{ readonly localResourceId: string; readonly state: "DELETE_PENDING"; readonly updatedAt: number }>;
  listPendingDeletions(): Promise<readonly Record<string, unknown>[]>;
  completeDeletion(input: { localResourceId: string }): Promise<{ readonly localResourceId: string; readonly state: "MISSING"; readonly updatedAt: number }>;
  quarantinePendingDeletion(input: { localResourceId: string; errorCode?: string }): Promise<{ readonly localResourceId: string; readonly state: "QUARANTINED"; readonly updatedAt: number }>;
}
export declare function createResourceRepository(options: {
  database: {
    runAsync(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
    getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null>;
    getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
    withExclusiveTransactionAsync(task: (transaction: {
      runAsync(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
    }) => Promise<void>): Promise<void>;
  };
  now?: () => number;
}): ResourceRepository;
