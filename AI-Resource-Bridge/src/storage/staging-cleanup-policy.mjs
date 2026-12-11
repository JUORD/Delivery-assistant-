const STAGING_TOKEN = /^resource-[A-Za-z0-9_-]{3,80}\.part$/;
const DEFAULT_MAX_ITEMS = 32;
const MAX_BATCH_ITEMS = 128;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Builds a deterministic, bounded cleanup plan from a native staging-directory
 * listing. This policy never accepts committed-resource paths or arbitrary
 * filesystem paths. The caller must re-check the token natively immediately
 * before deletion; this module does not perform filesystem operations.
 */
export function createStagingCleanupPlan({
  entries,
  now = Date.now(),
  maxAgeMs = MAX_AGE_MS,
  maxItems = DEFAULT_MAX_ITEMS,
  protectedTokens = []
} = {}) {
  if (!Array.isArray(entries)) throw new TypeError("Staging entries must be an array.");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Current time is invalid.");
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 60_000 || maxAgeMs > 30 * 24 * 60 * 60 * 1000) {
    throw new RangeError("Staging retention window is invalid.");
  }
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > MAX_BATCH_ITEMS) {
    throw new RangeError("Cleanup batch limit is invalid.");
  }
  const protectedSet = new Set(protectedTokens);
  for (const token of protectedSet) {
    if (typeof token !== "string" || !STAGING_TOKEN.test(token)) {
      throw new TypeError("Protected staging token is invalid.");
    }
  }

  const eligible = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || typeof entry.token !== "string" ||
        !STAGING_TOKEN.test(entry.token) || protectedSet.has(entry.token) ||
        entry.kind !== "staging-file" || entry.isRegularFile !== true ||
        !Number.isSafeInteger(entry.modifiedAt) || entry.modifiedAt < 0) continue;

    const ageMs = now - entry.modifiedAt;
    if (ageMs < maxAgeMs) continue;
    eligible.push(Object.freeze({ token: entry.token, modifiedAt: entry.modifiedAt, ageMs }));
  }

  eligible.sort((a, b) => a.modifiedAt - b.modifiedAt || a.token.localeCompare(b.token));
  const selected = eligible.slice(0, maxItems);
  return Object.freeze({
    candidates: Object.freeze(selected),
    skippedEligible: Math.max(0, eligible.length - selected.length),
    inspectedCount: entries.length,
    maxItems
  });
}
