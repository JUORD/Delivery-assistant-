const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateBinding(binding) {
  if (!isRecord(binding) ||
      typeof binding.candidateId !== "string" || binding.candidateId.length < 1 || binding.candidateId.length > 128 ||
      typeof binding.inspectedUrl !== "string" || binding.inspectedUrl.length < 1 || binding.inspectedUrl.length > 2048 ||
      typeof binding.expectedExtension !== "string" || !EXTENSIONS.has(binding.expectedExtension) ||
      !Number.isSafeInteger(binding.maxBytes) || binding.maxBytes < 1 || binding.maxBytes > 50 * 1024 * 1024) {
    throw new TypeError("Download approval binding is invalid.");
  }
}

/**
 * In-memory, one-time approval gate. The token factory must use a
 * cryptographically secure random source supplied by the native application.
 * This module deliberately has no insecure Math.random fallback.
 */
export function createDownloadApprovalGate({
  tokenFactory,
  now = () => Date.now(),
  ttlMs = 60_000,
  maxPending = 32
} = {}) {
  if (typeof tokenFactory !== "function") throw new TypeError("A secure token factory is required.");
  if (typeof now !== "function") throw new TypeError("now must be a function.");
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 5 * 60_000) {
    throw new RangeError("Approval lifetime must be between 1 second and 5 minutes.");
  }
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 256) {
    throw new RangeError("maxPending must be between 1 and 256.");
  }

  const pending = new Map();

  function pruneExpired(currentTime) {
    for (const [token, entry] of pending) {
      if (entry.expiresAt <= currentTime) pending.delete(token);
    }
  }

  return Object.freeze({
    issue(binding) {
      validateBinding(binding);
      const currentTime = now();
      if (!Number.isSafeInteger(currentTime) || currentTime < 0) throw new Error("Clock is unavailable.");
      pruneExpired(currentTime);
      if (pending.size >= maxPending) throw new Error("Too many pending download approvals.");

      const token = tokenFactory();
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token) || pending.has(token)) {
        throw new Error("Secure approval token generation failed.");
      }
      const expiresAt = currentTime + ttlMs;
      pending.set(token, Object.freeze({
        candidateId: binding.candidateId,
        inspectedUrl: binding.inspectedUrl,
        expectedExtension: binding.expectedExtension,
        maxBytes: binding.maxBytes,
        expiresAt
      }));
      return Object.freeze({ token, expiresAt });
    },

    consume({ token, ...binding } = {}) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return false;
      const entry = pending.get(token);
      if (!entry) return false;

      // Consume before checking expiry or bindings: mismatches cannot be retried.
      pending.delete(token);
      const currentTime = now();
      if (!Number.isSafeInteger(currentTime) || currentTime < 0 || entry.expiresAt <= currentTime) return false;
      try {
        validateBinding(binding);
      } catch {
        return false;
      }
      return entry.candidateId === binding.candidateId &&
        entry.inspectedUrl === binding.inspectedUrl &&
        entry.expectedExtension === binding.expectedExtension &&
        entry.maxBytes === binding.maxBytes;
    },

    revoke(token) {
      if (typeof token !== "string") return false;
      return pending.delete(token);
    },

    clear() {
      const count = pending.size;
      pending.clear();
      return count;
    },

    get pendingCount() {
      pruneExpired(now());
      return pending.size;
    }
  });
}
