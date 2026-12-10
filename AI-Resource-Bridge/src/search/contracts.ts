import type { ResourceCandidate, ResourceRequest } from "../types/resources";

export interface ResourceSource {
  readonly id: string;
  readonly displayName: string;
  search(request: ResourceRequest): Promise<ResourceCandidate[]>;
  inspect?(candidate: ResourceCandidate): Promise<ResourceCandidate>;
}

export interface SearchCoordinator {
  search(request: ResourceRequest): Promise<{
    candidates: ResourceCandidate[];
    sourcesAttempted: string[];
    warnings: string[];
    errors: string[];
  }>;
}
