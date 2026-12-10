export interface NativeSingleHopRequest {
  readonly url: string;
  readonly hostname: string;
  readonly pinnedAddresses: readonly string[];
  readonly method: "GET" | "HEAD";
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly automaticRedirects: false;
  readonly signal?: AbortSignal;
}
export interface NativeSingleHopResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}
export interface NativeSingleHopClient {
  executeOnce(request: NativeSingleHopRequest): Promise<NativeSingleHopResponse>;
}
export interface SecureHttpRequestOptions {
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}
export interface SecureHttpResponse {
  readonly status: number;
  readonly finalUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly redirectsFollowed: number;
}
export declare function createSecureHttpTransport(options: {
  guard: { validate(url: string): Promise<{ url: string; hostname: string; addresses: readonly string[] }> };
  nativeClient: NativeSingleHopClient;
}): {
  request(url: string, options?: SecureHttpRequestOptions): Promise<SecureHttpResponse>;
};
