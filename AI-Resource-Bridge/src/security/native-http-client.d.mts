import type { NativeSingleHopClient, NativeSingleHopRequest } from "./secure-http-transport.mjs";

export interface ExpoSecureHttpModule {
  resolveHost(hostname: string): Promise<readonly string[]>;
  storeAiProviderCredential(request: { readonly providerId: string; readonly apiKey: string }): Promise<{ readonly stored: boolean }>;
  hasAiProviderCredential(providerId: string): { readonly configured: boolean } | Promise<{ readonly configured: boolean }>;
  deleteAiProviderCredential(providerId: string): { readonly deleted: boolean } | Promise<{ readonly deleted: boolean }>;
  executeOnce(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyBase64: string;
  }>;
  downloadToTempFile(request: NativeFileDownloadRequest): Promise<NativeFileDownloadResponse>;
  deleteTempFile(token: string): boolean;
  listStagingFiles(): Promise<readonly NativeStagingEntry[]>;
  cancel(requestId: string): void;
  createApprovalToken(): string;
  createResourceAccessGrant(request: NativeResourceAccessGrantRequest): Promise<NativeResourceAccessGrantResponse>;
  readResourceChunk(request: NativeResourceChunkRequest): Promise<NativeResourceChunkResponse>;
  revokeResourceAccessGrant(request: { readonly accessToken: string }): { readonly revoked: boolean };
  promoteTempFile(request: NativeResourcePromotionRequest): Promise<NativeResourcePromotionResponse>;
  verifyCommittedResource(request: NativeResourceVerificationRequest): Promise<NativeResourceVerificationResponse>;
  deleteCommittedResource(request: NativeResourceVerificationRequest): Promise<NativeResourceDeletionResponse>;
}

export interface NativeStagingEntry {
  readonly token: string;
  readonly kind: "staging-file";
  readonly isRegularFile: boolean;
  readonly modifiedAt: number;
}

export type NativeFileDownloadRequest = NativeSingleHopRequest & {
  readonly expectedExtension: string;
};

export interface NativeFileDownloadResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly tempFileToken?: string;
  readonly byteCount?: number;
  readonly sha256?: string;
  readonly contentType?: string | null;
  readonly validatedExtension?: string;
}

export interface NativeFileDownloadClient {
  downloadToTempFile(request: NativeFileDownloadRequest): Promise<NativeFileDownloadResponse>;
  deleteTempFile(token: string): boolean;
  cancel(requestId: string): void;
}

export declare function decodeBase64Bytes(value: string): Uint8Array;
export declare function createNativeHttpClient(nativeModule: ExpoSecureHttpModule): NativeSingleHopClient;
export declare function createNativeFileDownloadClient(nativeModule: ExpoSecureHttpModule): NativeFileDownloadClient;

export declare function createNativeApprovalTokenFactory(nativeModule: ExpoSecureHttpModule): () => string;

export interface NativeResourcePromotionRequest {
  readonly tempFileToken: string;
  readonly localResourceId: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly contentType: string;
  readonly expectedByteCount: number;
  readonly maxBytes: number;
  readonly expectedSha256: string;
}

export interface NativeResourcePromotionResponse {
  readonly localResourceId: string;
  readonly relativePath: string;
  readonly byteCount: number;
  readonly sha256: string;
  readonly validatedExtension: "glb" | "png" | "jpg" | "jpeg";
  readonly contentType: string;
}

export type NativeResourceDeletionResponse =
  | { readonly state: "DELETED" | "IDENTITY_MISMATCH"; readonly localResourceId: string };

export interface NativeResourceAccessGrantRequest {
  readonly localResourceId: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly contentType: string;
  readonly expectedByteCount: number;
  readonly expectedSha256: string;
  readonly requestedTtlMs: number;
}
export interface NativeResourceAccessGrantResponse {
  readonly accessToken: string;
  readonly expiresAt: number;
}
export interface NativeResourceChunkRequest {
  readonly accessToken: string;
  readonly offset: number;
  readonly maxBytes: number;
}
export interface NativeResourceChunkResponse {
  readonly offset: number;
  readonly byteCount: number;
  readonly dataBase64: string;
  readonly eof: boolean;
}

export interface NativeResourceStorageClient {
  createLocalHandleId(): string;
  promoteTempFile(request: NativeResourcePromotionRequest): Promise<NativeResourcePromotionResponse>;
  verifyCommittedResource(request: NativeResourceVerificationRequest): Promise<NativeResourceVerificationResponse>;
  deleteCommittedResource(request: NativeResourceVerificationRequest): Promise<NativeResourceDeletionResponse>;
  createResourceAccessGrant(request: NativeResourceAccessGrantRequest): Promise<NativeResourceAccessGrantResponse>;
  readResourceChunk(request: NativeResourceChunkRequest): Promise<NativeResourceChunkResponse>;
  revokeResourceAccessGrant(request: { readonly accessToken: string }): Promise<boolean>;
  listStagingFiles(): Promise<readonly NativeStagingEntry[]>;
  deleteTempFile(token: string): boolean;
}

export declare function createNativeResourceStorageClient(
  nativeModule: ExpoSecureHttpModule
): NativeResourceStorageClient;

export interface NativeResourceVerificationRequest {
  readonly localResourceId: string;
  readonly extension: "glb" | "png" | "jpg" | "jpeg";
  readonly contentType: string;
  readonly expectedByteCount: number;
  readonly expectedSha256: string;
}
export type NativeResourceVerificationResponse =
  | { readonly state: "MISSING" | "QUARANTINED"; readonly localResourceId: string }
  | {
      readonly state: "AVAILABLE";
      readonly localResourceId: string;
      readonly relativePath: string;
      readonly byteCount: number;
      readonly sha256: string;
      readonly validatedExtension: "glb" | "png" | "jpg" | "jpeg";
      readonly contentType: string;
    };


export declare function createNativeDnsResolver(
  nativeModule: ExpoSecureHttpModule
): (hostname: string) => Promise<readonly string[]>;
