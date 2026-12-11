export interface PendingDeletionRecord {
  readonly local_resource_id: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly media_type: string;
  readonly byte_size: number;
  readonly sha256: string;
  readonly relative_path: string;
}
export interface CommittedResourceDeletionService {
  deleteAfterUserConfirmation(localResourceId: string): Promise<Readonly<{ localResourceId: string; state: "DELETED" | "QUARANTINED" }>>;
  recoverPendingDeletions(): Promise<Readonly<{ checked: number; deleted: number; quarantined: number; pending: number }>>;
}
export declare function createCommittedResourceDeletionService(options: {
  repository: {
    requestDeletion(localResourceId: string): Promise<unknown>;
    listPendingDeletions(): Promise<readonly PendingDeletionRecord[]>;
    completeDeletion(input: { localResourceId: string }): Promise<unknown>;
    quarantinePendingDeletion(input: { localResourceId: string; errorCode?: string }): Promise<unknown>;
  };
  storageClient: {
    deleteCommittedResource(input: {
      localResourceId: string;
      extension: PendingDeletionRecord["extension"];
      contentType: string;
      expectedByteCount: number;
      expectedSha256: string;
    }): Promise<{ state: "DELETED" | "IDENTITY_MISMATCH"; localResourceId: string }>;
  };
}): CommittedResourceDeletionService;
