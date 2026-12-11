import type { NativeSingleHopClient, NativeSingleHopRequest } from "./secure-http-transport.mjs";

export interface ExpoSecureHttpModule {
  executeOnce(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyBase64: string;
  }>;
  downloadToTempFile(request: NativeFileDownloadRequest): Promise<NativeFileDownloadResponse>;
  deleteTempFile(token: string): boolean;
  cancel(requestId: string): void;
  createApprovalToken(): string;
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
