import type { ResourceRepository } from "./resource-repository.mjs";
import type { NativeResourceStorageClient } from "../security/native-http-client.mjs";

export interface VerifiedLocalResource {
  readonly localResourceId: string;
  readonly candidateId: string;
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly displayName: string;
  readonly contentType: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly byteSize: number;
  readonly sha256: string;
  readonly relativePath: string;
  readonly state: "AVAILABLE";
}
export interface LocalResourceLookupService {
  /** Returns null for unknown, missing, or quarantined resources. */
  getLocalResource(localResourceId: string): Promise<VerifiedLocalResource | null>;
}
export declare function createLocalResourceLookupService(options: {
  repository: Pick<ResourceRepository, "getAvailableResource" | "markUnavailable">;
  storageClient: Pick<NativeResourceStorageClient, "verifyCommittedResource">;
}): LocalResourceLookupService;
