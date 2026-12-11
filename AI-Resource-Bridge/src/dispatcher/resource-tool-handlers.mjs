const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_CANDIDATES = 500;
const RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const HANDLE_ID = /^handle-[A-Za-z0-9_-]{16,64}$/;
const MAX_CHUNK_BYTES = 64 * 1024;

function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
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
function decodedBase64Length(value) {
  if (typeof value !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return -1;
  return Math.floor(value.length * 3 / 4) -
    (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);
}

/** Connects model tools to trusted search, inspection, download and local-access services. */
export function createResourceToolHandlers({
  searchCoordinator, inspectCandidate, downloadResource, localResourceAccessService,
  now = () => Date.now(), cacheTtlMs = CACHE_TTL_MS, maxCachedCandidates = MAX_CACHED_CANDIDATES
} = {}) {
  if (!searchCoordinator || typeof searchCoordinator.search !== "function") throw new TypeError("A resource search coordinator is required.");
  assertFunction(inspectCandidate, "inspectCandidate");
  assertFunction(downloadResource, "downloadResource");
  if (!localResourceAccessService || typeof localResourceAccessService.createHandle !== "function" ||
      typeof localResourceAccessService.readChunk !== "function" || typeof localResourceAccessService.revokeHandle !== "function") {
    throw new TypeError("A verified local resource access service is required.");
  }
  if (!Number.isSafeInteger(cacheTtlMs) || cacheTtlMs < 1000 || cacheTtlMs > 60 * 60 * 1000) throw new RangeError("cacheTtlMs must be between one second and one hour.");
  if (!Number.isSafeInteger(maxCachedCandidates) || maxCachedCandidates < 1 || maxCachedCandidates > 2000) throw new RangeError("maxCachedCandidates must be between 1 and 2000.");

  const candidates = new Map();
  const inspections = new Map();
  const handles = new Map();

  function prune() {
    const cutoff = now() - cacheTtlMs;
    for (const [id, entry] of candidates) {
      if (entry.cachedAt <= cutoff) { candidates.delete(id); inspections.delete(id); }
    }
    while (candidates.size > maxCachedCandidates) {
      const oldest = candidates.keys().next().value;
      candidates.delete(oldest);
      inspections.delete(oldest);
    }
    const current = now();
    for (const [id, entry] of handles) {
      if (entry.expiresAt <= current) handles.delete(id);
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
          inspected.binding.candidateId !== candidateId || typeof inspected.binding.inspectedUrl !== "string" ||
          !["glb", "png", "jpg", "jpeg"].includes(inspected.binding.expectedExtension) ||
          !Number.isSafeInteger(inspected.binding.maxBytes) || inspected.binding.maxBytes < 1 ||
          inspected.binding.maxBytes > 50 * 1024 * 1024 || typeof inspected.metadata.sourceId !== "string" ||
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
        candidateId, title: entry.candidate.title, sourceId: entry.candidate.sourceId,
        inspected: true, format: record.binding.expectedExtension, maxBytes: record.binding.maxBytes,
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
      if (typeof localResourceId !== "string" || !RESOURCE_ID.test(localResourceId)) throw new TypeError("Local resource identifier is invalid.");
      prune();
      const handle = await localResourceAccessService.createHandle(localResourceId);
      if (!handle) return Object.freeze({ found: false, localResourceId });
      if (!HANDLE_ID.test(handle.handleId) || !Number.isSafeInteger(handle.byteSize) ||
          handle.byteSize < 1 || handle.byteSize > 50 * 1024 * 1024 ||
          !Number.isSafeInteger(handle.expiresAt) || handle.expiresAt <= now()) {
        if (typeof handle.handleId === "string") await localResourceAccessService.revokeHandle(handle.handleId).catch(() => false);
        throw new Error("Local resource access handle metadata is invalid.");
      }
      if (handles.has(handle.handleId)) {
        await localResourceAccessService.revokeHandle(handle.handleId).catch(() => false);
        throw new Error("Local resource handle collision.");
      }
      handles.set(handle.handleId, { byteSize: handle.byteSize, expiresAt: handle.expiresAt, nextOffset: 0, reading: false });
      return Object.freeze({
        found: true, localResourceId, handleId: handle.handleId,
        displayName: handle.displayName, contentType: handle.contentType, extension: handle.extension,
        byteSize: handle.byteSize, sha256: handle.sha256, expiresAt: handle.expiresAt,
        access: "read-only", transfer: "application-managed-chunks", maxChunkBytes: MAX_CHUNK_BYTES
      });
    },

    async read_local_resource({ handleId, offset, maxBytes = MAX_CHUNK_BYTES }) {
      if (typeof handleId !== "string" || !HANDLE_ID.test(handleId)) throw new TypeError("Resource handle is invalid.");
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(maxBytes) ||
          maxBytes < 1 || maxBytes > MAX_CHUNK_BYTES) throw new RangeError("Resource chunk range is invalid.");
      prune();
      const entry = handles.get(handleId);
      if (!entry || entry.expiresAt <= now()) {
        handles.delete(handleId);
        throw new Error("Resource handle is unknown or expired.");
      }
      if (entry.reading) throw new Error("A resource chunk read is already in progress.");
      if (offset !== entry.nextOffset || offset > entry.byteSize) throw new RangeError("Resource chunks must be read sequentially.");
      if (offset === entry.byteSize) {
        handles.delete(handleId);
        await localResourceAccessService.revokeHandle(handleId);
        return Object.freeze({ handleId, offset, byteCount: 0, dataBase64: "", eof: true });
      }
      entry.reading = true;
      try {
        const limit = Math.min(maxBytes, entry.byteSize - offset);
        const chunk = await localResourceAccessService.readChunk(handleId, offset, limit);
        if (handles.get(handleId) !== entry) throw new Error("Resource handle was released during the read.");
        const decodedLength = decodedBase64Length(chunk?.dataBase64);
        if (!isRecord(chunk) || chunk.handleId !== handleId || chunk.offset !== offset ||
            !Number.isSafeInteger(chunk.byteCount) || chunk.byteCount < 1 || chunk.byteCount > limit ||
            decodedLength !== chunk.byteCount || typeof chunk.eof !== "boolean" ||
            chunk.eof !== (offset + chunk.byteCount === entry.byteSize)) {
          handles.delete(handleId);
          await localResourceAccessService.revokeHandle(handleId).catch(() => false);
          throw new Error("Local resource chunk failed validation.");
        }
        entry.nextOffset += chunk.byteCount;
        const result = Object.freeze({
          handleId, offset, byteCount: chunk.byteCount, dataBase64: chunk.dataBase64, eof: chunk.eof
        });
        if (chunk.eof) handles.delete(handleId);
        return result;
      } catch (error) {
        if (handles.get(handleId) === entry) {
          handles.delete(handleId);
          await localResourceAccessService.revokeHandle(handleId).catch(() => false);
        }
        throw error;
      } finally {
        entry.reading = false;
      }
    },

    async release_local_resource({ handleId }) {
      if (typeof handleId !== "string" || !HANDLE_ID.test(handleId)) throw new TypeError("Resource handle is invalid.");
      const existed = handles.delete(handleId);
      const released = await localResourceAccessService.revokeHandle(handleId);
      return Object.freeze({ handleId, released: existed && released });
    }
  });
}
