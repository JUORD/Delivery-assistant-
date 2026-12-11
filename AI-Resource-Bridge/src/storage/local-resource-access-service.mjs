const HANDLE_ID = /^handle-[A-Za-z0-9_-]{16,64}$/;
const ACCESS_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_RESOURCE_BYTES = 50 * 1024 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024;
const MIN_TTL_MS = 5_000;
const MAX_TTL_MS = 5 * 60 * 1000;

function assertFactoryValue(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new TypeError(label + " factory returned an invalid value.");
  }
  return value;
}

/**
 * Keeps native read capabilities behind app-owned opaque handles.
 * The native token is never returned by this service, and the model-facing
 * result never contains a filesystem path or a content:// URI.
 */
export function createLocalResourceAccessService({
  lookupService, storageClient, handleIdFactory, now = () => Date.now()
} = {}) {
  if (!lookupService || typeof lookupService.getLocalResource !== "function") {
    throw new TypeError("A verified local resource lookup service is required.");
  }
  if (!storageClient ||
      typeof storageClient.createResourceAccessGrant !== "function" ||
      typeof storageClient.readResourceChunk !== "function" ||
      typeof storageClient.revokeResourceAccessGrant !== "function") {
    throw new TypeError("A native scoped resource access client is required.");
  }
  if (typeof handleIdFactory !== "function" || typeof now !== "function") {
    throw new TypeError("A handle ID factory and clock are required.");
  }

  const handles = new Map();

  function currentTime() {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("Clock value is invalid.");
    return value;
  }

  async function revokeEntry(handleId, entry) {
    handles.delete(handleId);
    try {
      await storageClient.revokeResourceAccessGrant({ accessToken: entry.accessToken });
    } catch {
      // Native grants are independently short-lived and expire even if revoke fails.
    }
  }

  return Object.freeze({
    async createHandle(localResourceId) {
      const resource = await lookupService.getLocalResource(localResourceId);
      if (!resource) return null;
      if (resource.localResourceId !== localResourceId ||
          !Number.isSafeInteger(resource.byteSize) || resource.byteSize < 1 ||
          resource.byteSize > MAX_RESOURCE_BYTES ||
          typeof resource.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(resource.sha256) ||
          typeof resource.contentType !== "string" ||
          !["glb", "png", "jpg", "jpeg"].includes(resource.extension)) {
        throw new Error("Verified resource metadata is invalid.");
      }

      const createdAt = currentTime();
      const grant = await storageClient.createResourceAccessGrant({
        localResourceId,
        extension: resource.extension,
        contentType: resource.contentType,
        expectedByteCount: resource.byteSize,
        expectedSha256: resource.sha256,
        requestedTtlMs: MAX_TTL_MS
      });
      if (!grant || !ACCESS_TOKEN.test(grant.accessToken ?? "") ||
          !Number.isSafeInteger(grant.expiresAt) ||
          grant.expiresAt <= createdAt + MIN_TTL_MS ||
          grant.expiresAt > createdAt + MAX_TTL_MS) {
        throw new Error("Native resource access grant is invalid.");
      }

      let handleId;
      try {
        handleId = assertFactoryValue(handleIdFactory(), HANDLE_ID, "Handle ID");
      } catch (error) {
        await storageClient.revokeResourceAccessGrant({ accessToken: grant.accessToken }).catch(() => {});
        throw error;
      }
      if (handles.has(handleId)) {
        await storageClient.revokeResourceAccessGrant({ accessToken: grant.accessToken }).catch(() => {});
        throw new Error("Handle ID collision.");
      }
      handles.set(handleId, {
        accessToken: grant.accessToken,
        expiresAt: grant.expiresAt,
        byteSize: resource.byteSize,
        nextOffset: 0,
        localResourceId
      });
      return Object.freeze({
        handleId,
        displayName: resource.displayName,
        contentType: resource.contentType,
        extension: resource.extension,
        byteSize: resource.byteSize,
        sha256: resource.sha256,
        expiresAt: grant.expiresAt,
        access: "read-only"
      });
    },

    async readChunk(handleId, offset, requestedBytes = MAX_CHUNK_BYTES) {
      if (!HANDLE_ID.test(handleId ?? "")) throw new TypeError("Resource handle is invalid.");
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError("Chunk offset is invalid.");
      if (!Number.isSafeInteger(requestedBytes) || requestedBytes < 1 ||
          requestedBytes > MAX_CHUNK_BYTES) {
        throw new RangeError("Chunk size exceeds the allowed limit.");
      }
      const entry = handles.get(handleId);
      if (!entry) throw new Error("Resource handle is unknown or expired.");
      if (currentTime() >= entry.expiresAt) {
        await revokeEntry(handleId, entry);
        throw new Error("Resource handle has expired.");
      }
      if (offset !== entry.nextOffset || offset > entry.byteSize) {
        throw new RangeError("Resource chunks must be read sequentially.");
      }
      if (offset === entry.byteSize) {
        await revokeEntry(handleId, entry);
        return Object.freeze({ handleId, offset, byteCount: 0, dataBase64: "", eof: true });
      }

      if (entry.reading) throw new Error("A resource chunk read is already in progress.");
      entry.reading = true;
      try {
        const limit = Math.min(requestedBytes, entry.byteSize - offset);
        let result;
        try {
          result = await storageClient.readResourceChunk({
            accessToken: entry.accessToken,
            offset,
            maxBytes: limit
          });
        } catch (error) {
          await revokeEntry(handleId, entry);
          throw error;
        }
        if (handles.get(handleId) !== entry) {
          throw new Error("Resource handle was revoked during the read.");
        }
        if (!result || result.offset !== offset ||
            !Number.isSafeInteger(result.byteCount) || result.byteCount < 1 ||
            result.byteCount > limit ||
            typeof result.dataBase64 !== "string" ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(result.dataBase64) ||
            result.eof !== (offset + result.byteCount === entry.byteSize)) {
          await revokeEntry(handleId, entry);
          throw new Error("Native resource chunk failed validation.");
        }
        const decodedLength = Math.floor(result.dataBase64.length * 3 / 4) -
          (result.dataBase64.endsWith("==") ? 2 : result.dataBase64.endsWith("=") ? 1 : 0);
        if (decodedLength !== result.byteCount) {
          await revokeEntry(handleId, entry);
          throw new Error("Native resource chunk length does not match its metadata.");
        }
        entry.nextOffset += result.byteCount;
        const response = Object.freeze({
          handleId,
          offset,
          byteCount: result.byteCount,
          dataBase64: result.dataBase64,
          eof: result.eof
        });
        if (result.eof) await revokeEntry(handleId, entry);
        return response;
      } finally {
        entry.reading = false;
      }
    },

    async revokeHandle(handleId) {
      if (!HANDLE_ID.test(handleId ?? "")) return false;
      const entry = handles.get(handleId);
      if (!entry) return false;
      await revokeEntry(handleId, entry);
      return true;
    },

    async revokeAll() {
      const entries = [...handles.entries()];
      await Promise.all(entries.map(([id, entry]) => revokeEntry(id, entry)));
      return entries.length;
    }
  });
}

export const LOCAL_RESOURCE_ACCESS_LIMITS = Object.freeze({
  maxChunkBytes: MAX_CHUNK_BYTES,
  maxResourceBytes: MAX_RESOURCE_BYTES,
  minTtlMs: MIN_TTL_MS,
  maxTtlMs: MAX_TTL_MS
});
