/**
 * Runs registered resource sources concurrently and merges bounded results.
 * Each source receives an AbortSignal; timed-out work is asked to stop.
 * This layer never fetches candidate URLs.
 */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function createAbortError() {
  const error = new Error("Search aborted.");
  error.name = "AbortError";
  return error;
}

function normalizePageUrl(value) {
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|ref|source)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return value;
  }
}

function safeErrorCode(error) {
  if (error instanceof TypeError) return "SOURCE_INVALID_RESPONSE";
  if (error instanceof RangeError) return "SOURCE_RESULT_LIMIT";
  return "SOURCE_UNAVAILABLE";
}

export function createSearchCoordinator({ sources, timeoutMs = 12000, maxSources = 12 } = {}) {
  if (!Array.isArray(sources) || sources.length === 0 || !Number.isSafeInteger(maxSources) ||
      maxSources < 1 || sources.length > maxSources) {
    throw new TypeError("At least one source and no more than maxSources are required.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) {
    throw new TypeError("timeoutMs must be between 100 and 60000.");
  }

  const ids = new Set();
  for (const source of sources) {
    if (!isRecord(source) || typeof source.id !== "string" ||
        typeof source.search !== "function" || ids.has(source.id)) {
      throw new TypeError("Every source must have a unique id and search function.");
    }
    ids.add(source.id);
  }
  const registered = Object.freeze([...sources]);

  return Object.freeze({
    async search(request, { signal } = {}) {
      if (!isRecord(request) || !Number.isInteger(request.maxResults) ||
          request.maxResults < 1 || request.maxResults > 30) {
        throw new TypeError("Invalid coordinator search request.");
      }
      if (signal?.aborted) throw createAbortError();

      const sourcesAttempted = registered.map(source => source.id);
      const outcomes = await Promise.all(registered.map(async source => {
        const controller = new AbortController();
        let timer;
        let externalAbort;
        try {
          const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(Object.assign(new Error("Source timed out"), { code: "SOURCE_TIMEOUT" }));
            }, timeoutMs);
          });
          const abort = signal ? new Promise((_, reject) => {
            externalAbort = () => {
              controller.abort();
              reject(createAbortError());
            };
            signal.addEventListener("abort", externalAbort, { once: true });
          }) : new Promise(() => {});
          const candidates = await Promise.race([
            Promise.resolve().then(() => source.search(request, { signal: controller.signal })),
            timeout,
            abort
          ]);
          if (!Array.isArray(candidates)) throw new TypeError("Source returned a non-array result.");
          return { sourceId: source.id, candidates, error: null };
        } catch (error) {
          if (error?.name === "AbortError") throw error;
          return {
            sourceId: source.id,
            candidates: [],
            error: error?.code === "SOURCE_TIMEOUT" ? "SOURCE_TIMEOUT" : safeErrorCode(error)
          };
        } finally {
          if (timer) clearTimeout(timer);
          if (externalAbort) signal.removeEventListener("abort", externalAbort);
        }
      }));

      const candidates = [];
      const seen = new Set();
      const warnings = [];
      const errors = [];
      for (const outcome of outcomes) {
        if (outcome.error) {
          warnings.push(`${outcome.sourceId}: ${outcome.error}`);
          errors.push(outcome.error);
          continue;
        }
        for (const candidate of outcome.candidates) {
          if (!candidate || typeof candidate !== "object" || typeof candidate.pageUrl !== "string") {
            warnings.push(`${outcome.sourceId}: SOURCE_INVALID_RESPONSE`);
            errors.push("SOURCE_INVALID_RESPONSE");
            continue;
          }
          const key = normalizePageUrl(candidate.pageUrl);
          if (seen.has(key)) continue;
          seen.add(key);
          candidates.push(candidate);
          if (candidates.length >= request.maxResults) break;
        }
        if (candidates.length >= request.maxResults) break;
      }

      return Object.freeze({
        candidates: Object.freeze(candidates),
        sourcesAttempted: Object.freeze(sourcesAttempted),
        warnings: Object.freeze(warnings),
        errors: Object.freeze([...new Set(errors)])
      });
    }
  });
}
