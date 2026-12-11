import type { DownloadApprovalGate, DownloadApprovalBinding } from "./download-approval-gate.mjs";
import type { NativeFileDownloadClient } from "./native-http-client.mjs";

export interface RevalidatedDownloadDestination {
  readonly url: string;
  readonly hostname: string;
  readonly addresses: readonly string[];
}

export interface DownloadUrlGuard {
  validate(url: string): Promise<RevalidatedDownloadDestination>;
}

export interface ApprovedTemporaryDownload {
  readonly candidateId: string;
  readonly inspectedUrl: string;
  readonly tempFileToken: string;
  readonly byteCount: number;
  readonly sha256: string;
  readonly contentType: string | null;
  readonly validatedExtension: DownloadApprovalBinding["expectedExtension"];
}

export interface ApprovedDownloadExecutor {
  /** Call only from the explicit trusted UI approval callback. Redirects fail closed. */
  approveAndDownload(binding: DownloadApprovalBinding, hooks?: { onApprovalConsumed?: (timestamp: number) => void | Promise<void> }): Promise<ApprovedTemporaryDownload>;
}

export declare function createApprovedDownloadExecutor(options: {
  gate: DownloadApprovalGate;
  guard: DownloadUrlGuard;
  nativeClient: NativeFileDownloadClient;
}): ApprovedDownloadExecutor;
