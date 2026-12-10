import type { ResourceCandidate, ResourceRequest } from "../types/resources";
import type { ResourceSourceAdapter } from "./source-adapter.mjs";

export interface SearchCoordinatorResult {
  readonly candidates: readonly ResourceCandidate[];
  readonly sourcesAttempted: readonly string[];
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
}
export interface SearchCoordinatorOptions {
  sources: readonly ResourceSourceAdapter[];
  timeoutMs?: number;
  maxSources?: number;
}
export declare function createSearchCoordinator(options: SearchCoordinatorOptions): {
  search(request: ResourceRequest, options?: { signal?: AbortSignal }): Promise<SearchCoordinatorResult>;
};
