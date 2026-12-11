import type { ResourceRequest, ResourceCandidate } from "../types/resources";

export interface ResourceToolHandlerOptions {
  searchCoordinator: {
    search(request: ResourceRequest, options?: { signal?: AbortSignal }): Promise<{
      candidates: readonly ResourceCandidate[];
      sourcesAttempted: readonly string[];
      warnings: readonly string[];
      errors: readonly string[];
    }>;
  };
  inspectCandidate(candidate: ResourceCandidate, context: { signal?: AbortSignal }): Promise<{
    binding: { candidateId: string; inspectedUrl: string; expectedExtension: "glb" | "png" | "jpg" | "jpeg"; maxBytes: number };
    metadata: { sourceId: string; displayName: string; [key: string]: unknown };
    summary?: Record<string, unknown>;
  }>;
  downloadResource(binding: {
    candidateId: string; inspectedUrl: string; expectedExtension: string; maxBytes: number;
  }, metadata: Record<string, unknown>, context: Record<string, unknown>): Promise<unknown>;
  localResourceAccessService: {
    createHandle(localResourceId: string): Promise<null | {
      handleId: string; displayName: string; contentType: string; extension: string;
      byteSize: number; sha256: string; expiresAt: number; access: "read-only";
    }>;
    readChunk(handleId: string, offset: number, requestedBytes?: number): Promise<{
      handleId: string; offset: number; byteCount: number; dataBase64: string; eof: boolean;
    }>;
    revokeHandle(handleId: string): Promise<boolean>;
  };
  now?: () => number;
  cacheTtlMs?: number;
  maxCachedCandidates?: number;
}
export function createResourceToolHandlers(options: ResourceToolHandlerOptions): Readonly<{
  search_resources(request: ResourceRequest, context?: Record<string, unknown>): Promise<unknown>;
  inspect_resource(input: { candidateId: string }, context?: Record<string, unknown>): Promise<unknown>;
  download_resource(input: { candidateId: string }, context?: Record<string, unknown>): Promise<unknown>;
  get_local_resource(input: { localResourceId: string }): Promise<unknown>;
  read_local_resource(input: { handleId: string; offset: number; maxBytes?: number }): Promise<unknown>;
  release_local_resource(input: { handleId: string }): Promise<unknown>;
}>;
