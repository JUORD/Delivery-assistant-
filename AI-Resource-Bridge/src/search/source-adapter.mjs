/**
 * Runtime boundary for third-party resource providers.
 * Providers return metadata only; downloading is handled by a separate trusted pipeline.
 */
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_CANDIDATES = 100;
const MAX_TEXT = 4000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value, max = MAX_TEXT) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function isWebUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function validateCandidate(candidate, sourceId, index) {
  if (!isRecord(candidate)) throw new TypeError(`Candidate ${index} must be an object.`);
  if (!nonEmpty(candidate.id, 128) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(candidate.id)) {
    throw new TypeError(`Candidate ${index} has an invalid id.`);
  }
  if (candidate.sourceId !== sourceId) throw new TypeError(`Candidate ${index} sourceId does not match its adapter.`);
  if (!nonEmpty(candidate.title, 300)) throw new TypeError(`Candidate ${index} has an invalid title.`);
  if (!isWebUrl(candidate.pageUrl)) throw new TypeError(`Candidate ${index} has an invalid pageUrl.`);
  if (candidate.downloadUrl !== undefined && !isWebUrl(candidate.downloadUrl)) {
    throw new TypeError(`Candidate ${index} has an invalid downloadUrl.`);
  }
  if (candidate.description !== undefined && !nonEmpty(candidate.description, 4000)) {
    throw new TypeError(`Candidate ${index} has an invalid description.`);
  }
  if (candidate.format !== undefined && !nonEmpty(candidate.format, 40)) {
    throw new TypeError(`Candidate ${index} has an invalid format.`);
  }
  if (candidate.fileSizeBytes !== undefined &&
      (!Number.isSafeInteger(candidate.fileSizeBytes) || candidate.fileSizeBytes < 0)) {
    throw new TypeError(`Candidate ${index} has an invalid fileSizeBytes.`);
  }
  if (!isRecord(candidate.metadata)) throw new TypeError(`Candidate ${index} metadata must be an object.`);
  if (!Array.isArray(candidate.evidence)) throw new TypeError(`Candidate ${index} evidence must be an array.`);
  if (!nonEmpty(candidate.discoveredAt, 64) || Number.isNaN(Date.parse(candidate.discoveredAt))) {
    throw new TypeError(`Candidate ${index} has an invalid discoveredAt timestamp.`);
  }
  return Object.freeze({ ...candidate, metadata: Object.freeze({ ...candidate.metadata }), evidence: Object.freeze([...candidate.evidence]) });
}

/**
 * Wraps a provider implementation in a fail-closed, bounded adapter.
 * The adapter never fetches URLs and never downloads files itself.
 */
export function createResourceSourceAdapter(provider) {
  if (!isRecord(provider)) throw new TypeError("Provider must be an object.");
  if (!nonEmpty(provider.id, 64) || !ID_PATTERN.test(provider.id)) throw new TypeError("Provider id is invalid.");
  if (!nonEmpty(provider.displayName, 120)) throw new TypeError("Provider displayName is invalid.");
  if (typeof provider.search !== "function") throw new TypeError("Provider search must be a function.");
  if (provider.inspect !== undefined && typeof provider.inspect !== "function") {
    throw new TypeError("Provider inspect must be a function when supplied.");
  }

  const id = provider.id;
  return Object.freeze({
    id,
    displayName: provider.displayName,
    async search(request, context = {}) {
      if (!isRecord(request) || !Number.isInteger(request.maxResults) ||
          request.maxResults < 1 || request.maxResults > 30) {
        throw new TypeError("Search request is invalid or exceeds the result limit.");
      }
      const raw = await provider.search(request, context);
      if (!Array.isArray(raw)) throw new TypeError("Provider search must return an array.");
      if (raw.length > Math.min(request.maxResults, MAX_CANDIDATES)) {
        throw new RangeError("Provider returned more results than requested.");
      }
      return Object.freeze(raw.map((item, index) => validateCandidate(item, id, index)));
    },
    ...(provider.inspect ? {
      async inspect(candidate, context = {}) {
        if (!isRecord(candidate) || candidate.sourceId !== id) {
          throw new TypeError("Candidate does not belong to this provider.");
        }
        const inspected = await provider.inspect(candidate, context);
        return validateCandidate(inspected, id, 0);
      }
    } : {})
  });
}
