import type { NativeSingleHopClient, NativeSingleHopRequest } from "./secure-http-transport.mjs";

export interface ExpoSecureHttpModule {
  executeOnce(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyBase64: string;
  }>;
  downloadToTempFile(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly tempFileToken?: string;
    readonly byteCount?: number;
    readonly sha256?: string;
    readonly contentType?: string | null;
  }>;
  deleteTempFile(token: string): boolean;
  cancel(requestId: string): void;
}

export interface NativeFileDownloadClient {
  downloadToTempFile(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly tempFileToken?: string;
    readonly byteCount?: number;
    readonly sha256?: string;
    readonly contentType?: string | null;
  }>;
  deleteTempFile(token: string): boolean;
  cancel(requestId: string): void;
}

export declare function decodeBase64Bytes(value: string): Uint8Array;
export declare function createNativeHttpClient(nativeModule: ExpoSecureHttpModule): NativeSingleHopClient;
export declare function createNativeFileDownloadClient(nativeModule: ExpoSecureHttpModule): NativeFileDownloadClient;
