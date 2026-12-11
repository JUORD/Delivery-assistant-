export interface NativeSingleHopRequest {
  readonly requestId: string;
  readonly url: string;
  readonly hostname: string;
  readonly pinnedAddresses: readonly string[];
  readonly method: "GET" | "HEAD" | "POST";
  readonly credentialAlias?: string;
  readonly bodyBase64?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly automaticRedirects: false;
}
export interface NativeSingleHopResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}
export interface NativeSingleHopClient {
  /** Execute exactly one hop. Reject when the native call is cancelled. */
  executeOnce(request: NativeSingleHopRequest): Promise<NativeSingleHopResponse>;
  /** Cancel the active native call identified by requestId; safe to call repeatedly. */
  cancel(requestId: string): void;
}
export interface SecureHttpRequestOptions {
  method?: "GET" | "HEAD" | "POST";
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
