import type { ResourceCandidate, ResourceRequest } from "../types/resources";

export interface ResourceSourceProvider {
  readonly id: string;
  readonly displayName: string;
  search(request: ResourceRequest, context?: unknown): Promise<ResourceCandidate[]>;
  inspect?(candidate: ResourceCandidate, context?: unknown): Promise<ResourceCandidate>;
}

export interface ResourceSourceAdapter {
  readonly id: string;
  readonly displayName: string;
  search(request: ResourceRequest, context?: unknown): Promise<readonly ResourceCandidate[]>;
  inspect?(candidate: ResourceCandidate, context?: unknown): Promise<ResourceCandidate>;
}

/** Wraps an untrusted provider in bounded runtime validation. It does not fetch or download URLs. */
export declare function createResourceSourceAdapter(provider: ResourceSourceProvider): ResourceSourceAdapter;
