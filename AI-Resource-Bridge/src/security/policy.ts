export interface DownloadPolicy {
  maxFileSizeBytes: number;
  timeoutMs: number;
  allowedMimeTypes: string[];
  allowedExtensions: string[];
  allowedHosts: string[];
}

export interface PermissionDecision {
  allowed: boolean;
  requiresUserConfirmation: boolean;
  reason?: string;
}

/**
 * Contract only. A production implementation must validate DNS/IP results,
 * reject loopback/private/link-local/metadata addresses, re-check redirects,
 * and enforce byte/time limits while streaming.
 */
export interface SecurityPolicy {
  validateToolInput(toolName: string, input: unknown): void;
  authorizeDownload(url: string, policy: DownloadPolicy): Promise<PermissionDecision>;
}
