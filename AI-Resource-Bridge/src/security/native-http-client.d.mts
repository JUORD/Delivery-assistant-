import type { NativeSingleHopClient, NativeSingleHopRequest } from "./secure-http-transport.mjs";

export interface ExpoSecureHttpModule {
  resolvePublicAddresses(hostname: string): Promise<string[]>;
  executeOnce(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyBase64: string;
  }>;
  cancel(requestId: string): void;
}

export interface NativeHttpClient extends NativeSingleHopClient {
  resolveHost(hostname: string): Promise<readonly string[]>;
}

export declare function decodeBase64Bytes(value: string): Uint8Array;
export declare function createNativeHttpClient(nativeModule: ExpoSecureHttpModule): NativeHttpClient;
