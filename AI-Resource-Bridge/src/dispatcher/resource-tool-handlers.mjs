const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_CANDIDATES = 500;
const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertFunction(value, name) {
  if (typeof value !== "function") throw new TypeError(name + " must be a function.");
}

function publicCandidate(candidate) {
  return Object.freeze({
    candidateId: candidate.id,
    sourceId: candidate.sourceId,
    title: candidate.title,
    pageUrl: candidate.pageUrl,
    ...(candidate.description ? { description: candidate.description } : {}),
    ...(candidate.format ? { format: candidate.format } : {}),
    ...(Number.isSafeInteger(candidate.fileSizeBytes) ? { fileSizeBytes: candidate.fileSizeBytes } : {}),
    evidence: candidate.evidence
  });
}

/**
 * Connects the four model-facing resource tools to trusted application services.
 * Candidate URLs and inspected download bindings remain in an app-owned cache;
 * the model receives only bounded metadata and opaque local access handles.
 */
export function createResourceToolHandlers({
  searchCoordinator,
  inspectCandidate,
  downloadResource,
  localResourceAccessService,
  now = () => Date.now(),
  cacheTtlMs = CACHE_TTL_MS,
  maxCachedCandidates = MAX_CACHED_CANDIDATES
} = {}) {
  if (!searchCoordinator || typeof searchCoordinator.search !== "function") {
    throw new TypeError("A resource search coordinator is required.");
  }
  assertFunction(inspectCandidate, "inspectCandidate");
  assertFunction(downloadResource, "downloadResource");
  if (!localResourceAccessService || typeof localResourceAccessService.createHandle !== "function") {
    throw new TypeError("A verified local resource access service is required.");
  }
  if (!Number.isSafeInteger(cacheTtlMs) || cacheTtlMs < 1000 || cacheTtlMs > 60 * 60 * 1000) {
    throw new RangeError("cacheTtlMs must be between one second and one hour.");
  }
  if (!Number.isSafeInteger(maxCachedCandidates) || maxCachedCandidates < 1 || maxCachedCandidates > 2000) {
    throw new RangeError("maxCachedCandidates must be between 1 and 2000.");
  }

  const candidates = new Map();
  const inspections = new Map();

  function prune() {
    const cutoff = now() - cacheTtlMs;
    for (const [id, entry] of candidates) {
      if (entry.cachedAt <= cutoff) {
        candidates.delete(id);
        inspections.delete(id);
      }
    }
    while (candidates.size > maxCachedCandidates) {
      const oldest = candidates.keys().next().value;
      candidates.delete(oldest);
      inspections.delete(oldest);
    }
  }

  return Object.freeze({
    async search_resources(request, context = {}) {
      prune();
      const result = await searchCoordinator.search(request, { signal: context.signal });
      const visible = [];
      for (const candidate of result.candidates) {
        if (!isRecord(candidate) || typeof candidate.id !== "string") continue;
        candidates.delete(candidate.id);
        inspections.delete(candidate.id);
        candidates.set(candidate.id, { candidate, cachedAt: now() });
        visible.push(publicCandidate(candidate));
      }
      prune();
      return Object.freeze({
        candidates: Object.freeze(visible),
        sourcesAttempted: result.sourcesAttempted,
        warnings: result.warnings,
        errors: result.errors
      });
    },

    async inspect_resource({ candidateId }, context = {}) {
      prune();
      const entry = candidates.get(candidateId);
      if (!entry) throw new Error("Candidate is unknown or expired; search again.");
      const inspected = await inspectCandidate(entry.candidate, { signal: context.signal });
      if (!isRecord(inspected) || !isRecord(inspected.binding) || !isRecord(inspected.metadata) ||
          inspected.binding.candidateId !== candidateId ||
          typeof inspected.binding.inspectedUrl !== "string" ||
          !["glb", "png", "jpg", "jpeg"].includes(inspected.binding.expectedExtension) ||
          !Number.isSafeInteger(inspected.binding.maxBytes) ||
          inspected.binding.maxBytes < 1 || inspected.binding.maxBytes > 50 * 1024 * 1024 ||
          typeof inspected.metadata.sourceId !== "string" ||
          typeof inspected.metadata.displayName !== "string") {
        throw new Error("Inspection did not produce a valid trusted download binding.");
      }
      const record = Object.freeze({
        binding: Object.freeze({ ...inspected.binding }),
        metadata: Object.freeze({ ...inspected.metadata }),
        cachedAt: now()
      });
      inspections.set(candidateId, record);
      return Object.freeze({
        candidateId,
        title: entry.candidate.title,
        sourceId: entry.candidate.sourceId,
        inspected: true,
        format: record.binding.expectedExtension,
        maxBytes: record.binding.maxBytes,
        ...(isRecord(inspected.summary) ? { summary: Object.freeze({ ...inspected.summary }) } : {})
      });
    },

    async download_resource({ candidateId }, context = {}) {
      prune();
      const entry = inspections.get(candidateId);
      if (!entry || entry.cachedAt <= now() - cacheTtlMs) {
        inspections.delete(candidateId);
        throw new Error("Resource must be inspected again before downloading.");
      }
      const result = await downloadResource(entry.binding, entry.metadata, context);
      inspections.delete(candidateId);
      return result;
    },

    async get_local_resource({ localResourceId }) {
      if (typeof localResourceId !== "string" || !RESOURCE_ID.test(localResourceId)) {
        throw new TypeError("Local resource identifier is invalid.");
      }
      const handle = await localResourceAccessService.createHandle(localResourceId);
      if (!handle) return Object.freeze({ found: false, localResourceId });
      return Object.freeze({
        found: true,
        localResourceId,
        handleId: handle.handleId,
        displayName: handle.displayName,
        contentType: handle.contentType,
        extension: handle.extension,
        byteSize: handle.byteSize,
        sha256: handle.sha256,
        expiresAt: handle.expiresAt,
        access: "read-only",
        transfer: "application-managed-chunks"
      });
    }
  });
}
