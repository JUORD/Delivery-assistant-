export interface SafeUrlValidation {
  readonly url: string;
  readonly hostname: string;
  readonly addresses: readonly string[];
}
export interface SafeUrlGuardOptions {
  /** Must return every A/AAAA address; unsupported address families fail closed. */
  resolveHost(hostname: string): Promise<readonly string[]>;
  allowHttp?: boolean;
  maxRedirects?: number;
}
export declare function isPublicIPv4(address: string): boolean;
export declare function createSafeUrlGuard(options: SafeUrlGuardOptions): {
  validate(url: string): Promise<SafeUrlValidation>;
  validateRedirectChain(initialUrl: string, redirects?: string[]): Promise<readonly SafeUrlValidation[]>;
};
