import { createResourceSourceAdapter } from "../source-adapter.mjs";

/**
 * Offline fixture catalog for development and integration tests only.
 * The .invalid domain is reserved and cannot identify a real download host.
 */
const FIXTURES = Object.freeze([
  Object.freeze({
    id: "demo-cube-model",
    sourceId: "demo-catalog",
    title: "Demo low-poly cube (3D model)",
    pageUrl: "https://assets.example.invalid/models/demo-cube",
    downloadUrl: "https://assets.example.invalid/downloads/demo-cube.glb",
    description: "A small placeholder GLB model for testing the resource pipeline.",
    format: "glb",
    fileSizeBytes: 2048,
    metadata: Object.freeze({ resourceType: "3d_model", license: "demo-only" }),
    evidence: Object.freeze([{ requirementKey: "format", status: "confirmed", detail: "Fixture format is GLB." }]),
    discoveredAt: "2026-12-10T00:00:00.000Z"
  }),
  Object.freeze({
    id: "demo-texture-image",
    sourceId: "demo-catalog",
    title: "Demo checker texture (image)",
    pageUrl: "https://assets.example.invalid/images/checker-texture",
    downloadUrl: "https://assets.example.invalid/downloads/checker-texture.png",
    description: "A placeholder texture record for testing image resource discovery.",
    format: "png",
    fileSizeBytes: 1024,
    metadata: Object.freeze({ resourceType: "image", license: "demo-only" }),
    evidence: Object.freeze([{ requirementKey: "format", status: "confirmed", detail: "Fixture format is PNG." }]),
    discoveredAt: "2026-12-10T00:00:00.000Z"
  })
]);

function matchesRequest(candidate, request) {
  const resourceType = candidate.metadata.resourceType;
  if (resourceType !== request.resourceType) return false;
  const query = String(request.description ?? "").trim().toLowerCase();
  if (!query) return true;
  const searchable = `${candidate.title} ${candidate.description} ${candidate.format}`.toLowerCase();
  const terms = query.split(/\\s+/).filter(term => term.length > 2);
  return terms.length === 0 || terms.some(term => searchable.includes(term));
}

/** Returns a validated offline source; it performs no network access. */
export function createDemoResourceSource() {
  return createResourceSourceAdapter({
    id: "demo-catalog",
    displayName: "Offline demo catalog",
    async search(request, { signal } = {}) {
      if (signal?.aborted) {
        const error = new Error("Demo search aborted.");
        error.name = "AbortError";
        throw error;
      }
      return FIXTURES.filter(candidate => matchesRequest(candidate, request))
        .slice(0, request.maxResults)
        .map(candidate => ({ ...candidate, metadata: { ...candidate.metadata }, evidence: [...candidate.evidence] }));
    }
  });
}
