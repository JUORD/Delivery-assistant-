export interface DownloadApprovalBinding {
  readonly candidateId: string;
  readonly inspectedUrl: string;
  readonly expectedExtension: "glb" | "png" | "jpg" | "jpeg";
  readonly maxBytes: number;
}

export interface DownloadApproval {
  readonly token: string;
  readonly expiresAt: number;
}

export interface DownloadApprovalGate {
  /** Call only from a trusted, explicit UI confirmation handler. */
  issue(binding: DownloadApprovalBinding): DownloadApproval;
  /** Atomically consumes the token, even when a binding mismatch is detected. */
  consume(input: DownloadApprovalBinding & { readonly token: string }): boolean;
  revoke(token: string): boolean;
  clear(): number;
  readonly pendingCount: number;
}

export declare function createDownloadApprovalGate(options: {
  tokenFactory: () => string;
  now?: () => number;
  ttlMs?: number;
  maxPending?: number;
}): DownloadApprovalGate;
