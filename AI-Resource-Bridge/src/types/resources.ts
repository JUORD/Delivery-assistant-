export type ResourceType =
  | "3d_model" | "image" | "audio" | "video"
  | "document" | "dataset" | "software" | "other";

export type VerificationLevel = "quick" | "medium" | "deep";
export type RequirementStatus = "required" | "preferred";
export type EvidenceStatus = "confirmed" | "unknown" | "not_met";

export interface ResourceRequirement {
  key: string;
  value: string | number | boolean;
  status: RequirementStatus;
}

export interface ResourceRequest {
  resourceType: ResourceType;
  description: string;
  requirements: ResourceRequirement[];
  preferredFormats?: string[];
  preferredSources?: string[];
  verificationLevel: VerificationLevel;
  maxResults: number;
}

export interface ResourceCandidate {
  id: string;
  sourceId: string;
  title: string;
  pageUrl: string;
  downloadUrl?: string;
  description?: string;
  format?: string;
  fileSizeBytes?: number;
  metadata: Record<string, string | number | boolean | null>;
  evidence: Array<{
    requirementKey: string;
    status: EvidenceStatus;
    detail?: string;
  }>;
  discoveredAt: string;
}

export interface LocalResource {
  id: string;
  candidateId: string;
  localUri: string;
  fileName: string;
  mimeType?: string;
  sizeBytes: number;
  sha256?: string;
  downloadedAt: string;
  integrity: "unchecked" | "valid" | "invalid";
}
