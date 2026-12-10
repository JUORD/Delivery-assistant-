import type { NativeSingleHopClient, NativeSingleHopRequest } from "./secure-http-transport.mjs";

export interface ExpoSecureHttpModule {
  executeOnce(request: NativeSingleHopRequest): Promise<{
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyBase64: string;
  }>;
  cancel(requestId: string): void;
}

export declare function decodeBase64Bytes(value: string): Uint8Array;
export declare function createNativeHttpClient(nativeModule: ExpoSecureHttpModule): NativeSingleHopClient;
