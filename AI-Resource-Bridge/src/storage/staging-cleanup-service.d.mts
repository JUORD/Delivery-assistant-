export interface StagingCleanupResult {
  readonly inspected: number;
  readonly eligible: number;
  readonly deleted: number;
  readonly failed: number;
  readonly skippedEligible: number;
  readonly protected: number;
}
export interface StagingCleanupService {
  cleanup(options?: {
    now?: number;
    maxAgeMs?: number;
    maxItems?: number;
  }): Promise<StagingCleanupResult>;
}
export declare function createStagingCleanupService(options: {
  repository: {
    listProtectedStagingTokens(): Promise<readonly string[]>;
  };
  storageClient: {
    listStagingFiles(): Promise<readonly {
      token: string;
      kind: "staging-file";
      isRegularFile: boolean;
      modifiedAt: number;
    }[]>;
    deleteTempFile(token: string): boolean | Promise<boolean>;
  };
}): StagingCleanupService;
