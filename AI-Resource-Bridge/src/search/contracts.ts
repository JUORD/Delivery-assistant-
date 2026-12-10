import type { ResourceCandidate, ResourceRequest } from "../types/resources";
import type { ResourceSourceAdapter } from "./source-adapter.mjs";

export type ResourceSource = ResourceSourceAdapter;

export interface SearchCoordinatorResult {
  readonly candidates: readonly ResourceCandidate[];
  readonly sourcesAttempted: readonly string[];
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
}

export interface SearchCoordinator {
  search(
    request: ResourceRequest,
    options?: { signal?: AbortSignal }
  ): Promise<SearchCoordinatorResult>;
}
