import type { LocalResourceLookupService } from "./local-resource-lookup-service.mjs";

export interface LocalResourceAccessHandle {
  readonly handleId: string;
  readonly displayName: string;
  readonly contentType: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly byteSize: number;
  readonly sha256: string;
  readonly expiresAt: number;
  readonly access: "read-only";
}
export interface LocalResourceChunk {
  readonly handleId: string;
  readonly offset: number;
  readonly byteCount: number;
  readonly dataBase64: string;
  readonly eof: boolean;
}
export interface NativeResourceAccessClient {
  createResourceAccessGrant(input: {
    localResourceId: string;
    extension: "glb" | "png" | "jpg" | "jpeg";
    contentType: string;
    expectedByteCount: number;
    expectedSha256: string;
    requestedTtlMs: number;
  }): Promise<{ readonly accessToken: string; readonly expiresAt: number }>;
  readResourceChunk(input: {
    accessToken: string; offset: number; maxBytes: number;
  }): Promise<{
    readonly offset: number;
    readonly byteCount: number;
    readonly dataBase64: string;
    readonly eof: boolean;
  }>;
  revokeResourceAccessGrant(input: { accessToken: string }): Promise<boolean>;
}
export interface LocalResourceAccessService {
  createHandle(localResourceId: string): Promise<LocalResourceAccessHandle | null>;
  readChunk(handleId: string, offset: number, requestedBytes?: number): Promise<LocalResourceChunk>;
  revokeHandle(handleId: string): Promise<boolean>;
  revokeAll(): Promise<number>;
}
export declare const LOCAL_RESOURCE_ACCESS_LIMITS: Readonly<{
  maxChunkBytes: number; maxResourceBytes: number; minTtlMs: number; maxTtlMs: number;
}>;
export declare function createLocalResourceAccessService(options: {
  lookupService: LocalResourceLookupService;
  storageClient: NativeResourceAccessClient;
  handleIdFactory: () => string;
  now?: () => number;
}): LocalResourceAccessService;
