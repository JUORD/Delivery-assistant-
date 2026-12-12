const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function decodeBase64Bytes(value) {
  if (typeof value !== "string" || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new TypeError("Native response body encoding is invalid.");
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let index = 0; index < value.length; index += 4) {
    const a = BASE64.indexOf(value[index]);
    const b = BASE64.indexOf(value[index + 1]);
    const c = value[index + 2] === "=" ? 0 : BASE64.indexOf(value[index + 2]);
    const d = value[index + 3] === "=" ? 0 : BASE64.indexOf(value[index + 3]);
    const chunk = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < output.length) output[offset++] = (chunk >> 16) & 255;
    if (offset < output.length) output[offset++] = (chunk >> 8) & 255;
    if (offset < output.length) output[offset++] = chunk & 255;
  }
  return output;
}

/** Adapt the Expo module to the NativeSingleHopClient contract. */
export function createNativeHttpClient(nativeModule) {
  if (!nativeModule || typeof nativeModule.executeOnce !== "function" || typeof nativeModule.cancel !== "function") {
    throw new TypeError("The SecureHttpTransport native module is unavailable.");
  }
  return Object.freeze({
    async executeOnce(request) {
      if (!request || typeof request !== "object" ||
          !Array.isArray(request.pinnedAddresses) ||
          !request.headers || typeof request.headers !== "object" || Array.isArray(request.headers)) {
        throw new TypeError("Native HTTP request is invalid.");
      }
      const response = await nativeModule.executeOnce({
        ...request,
        pinnedAddresses: [...request.pinnedAddresses],
        headers: { ...request.headers }
      });
      if (!response || typeof response !== "object" ||
          !Number.isInteger(response.status) ||
          !response.headers || typeof response.headers !== "object" ||
          typeof response.bodyBase64 !== "string") {
        throw new TypeError("Native HTTP module returned an invalid response.");
      }
      if (typeof response.finalUrl !== "string") {
        throw new TypeError("Native HTTP module returned no final response URL.");
      }
      let finalUrl;
      try {
        finalUrl = new URL(response.finalUrl);
      } catch {
        throw new TypeError("Native HTTP module returned an invalid final response URL.");
      }
      if (finalUrl.protocol !== "https:" || finalUrl.username || finalUrl.password) {
        throw new TypeError("Native HTTP module returned an unsafe final response URL.");
      }
      return Object.freeze({
        status: response.status,
        finalUrl: finalUrl.toString(),
        headers: Object.freeze({ ...response.headers }),
        body: decodeBase64Bytes(response.bodyBase64)
      });
    },
    cancel(requestId) {
      nativeModule.cancel(requestId);
    }
  });
}


const TEMP_FILE_TOKEN = /^resource-[A-Za-z0-9_-]{3,80}\.part$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SUPPORTED_DOWNLOAD_EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);

/**
 * Adapt native streaming downloads without exposing arbitrary filesystem paths.
 * The native module returns only an opaque temporary-file token.
 */
export function createNativeFileDownloadClient(nativeModule) {
  if (!nativeModule ||
      typeof nativeModule.downloadToTempFile !== "function" ||
      typeof nativeModule.deleteTempFile !== "function" ||
      typeof nativeModule.cancel !== "function") {
    throw new TypeError("The SecureHttpTransport file-download methods are unavailable.");
  }

  return Object.freeze({
    async downloadToTempFile(request) {
      if (!request || typeof request !== "object" ||
          !Array.isArray(request.pinnedAddresses) ||
          !request.headers || typeof request.headers !== "object" || Array.isArray(request.headers) ||
          typeof request.expectedExtension !== "string" || !/^[.]?[A-Za-z0-9]{2,5}$/.test(request.expectedExtension)) {
        throw new TypeError("Native file-download request is invalid.");
      }
      const expectedExtension = request.expectedExtension.trim().toLowerCase().replace(/^\\./, "");
      if (!SUPPORTED_DOWNLOAD_EXTENSIONS.has(expectedExtension)) {
        throw new TypeError("Requested file extension is not supported.");
      }
      const response = await nativeModule.downloadToTempFile({
        ...request,
        expectedExtension,
        pinnedAddresses: [...request.pinnedAddresses],
        headers: { ...request.headers }
      });
      if (!response || typeof response !== "object" ||
          !Number.isInteger(response.status) ||
          response.status < 100 || response.status > 599 ||
          !response.headers || typeof response.headers !== "object" || Array.isArray(response.headers)) {
        throw new TypeError("Native file-download module returned an invalid response.");
      }

      if (response.status === 200) {
        if (typeof response.tempFileToken !== "string" ||
            !TEMP_FILE_TOKEN.test(response.tempFileToken) ||
            !Number.isSafeInteger(response.byteCount) || response.byteCount < 0 ||
            typeof response.sha256 !== "string" || !SHA256.test(response.sha256) ||
            (response.contentType !== null && typeof response.contentType !== "string") ||
            typeof response.validatedExtension !== "string" || response.validatedExtension !== expectedExtension) {
          throw new TypeError("Native file-download metadata is invalid.");
        }
      } else if (response.tempFileToken !== undefined) {
        throw new TypeError("A non-success response cannot include a temporary file.");
      }

      return Object.freeze({
        status: response.status,
        headers: Object.freeze({ ...response.headers }),
        ...(response.tempFileToken === undefined ? {} : {
          tempFileToken: response.tempFileToken,
          byteCount: response.byteCount,
          sha256: response.sha256,
          contentType: response.contentType,
          validatedExtension: response.validatedExtension
        })
      });
    },
    deleteTempFile(token) {
      if (typeof token !== "string" || !TEMP_FILE_TOKEN.test(token)) {
        throw new TypeError("Temporary file token is invalid.");
      }
      return nativeModule.deleteTempFile(token);
    },
    cancel(requestId) {
      nativeModule.cancel(requestId);
    }
  });
}


/** Adapt the Android cryptographic token generator for the approval gate. */
export function createNativeApprovalTokenFactory(nativeModule) {
  if (!nativeModule || typeof nativeModule.createApprovalToken !== "function") {
    throw new TypeError("The native secure approval token generator is unavailable.");
  }
  return () => {
    const token = nativeModule.createApprovalToken();
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new TypeError("Native secure approval token is invalid.");
    }
    return token;
  };
}


const LOCAL_RESOURCE_ID = /^local-[A-Za-z0-9_-]{16,64}$/;
const RESOURCE_MIME_TYPES = Object.freeze({
  glb: new Set(["model/gltf-binary"]),
  png: new Set(["image/png"]),
  jpg: new Set(["image/jpeg"]),
  jpeg: new Set(["image/jpeg"])
});

/**
 * Adapter for native same-filesystem promotion. It accepts opaque staging
 * tokens and returns app-owned relative metadata, never an absolute path.
 */
export function createNativeResourceStorageClient(nativeModule) {
  if (!nativeModule || typeof nativeModule.promoteTempFile !== "function" ||
      typeof nativeModule.verifyCommittedResource !== "function") {
    throw new TypeError("The SecureHttpTransport resource-storage methods are unavailable.");
  }

  return Object.freeze({
    createLocalHandleId() {
      if (typeof nativeModule.createApprovalToken !== "function") {
        throw new TypeError("Native secure handle ID generation is unavailable.");
      }
      const token = nativeModule.createApprovalToken();
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new TypeError("Native secure handle ID is invalid.");
      }
      return "handle-" + token;
    },

    async promoteTempFile(request) {
      if (!request || typeof request !== "object" ||
          typeof request.tempFileToken !== "string" || !TEMP_FILE_TOKEN.test(request.tempFileToken) ||
          typeof request.localResourceId !== "string" || !LOCAL_RESOURCE_ID.test(request.localResourceId) ||
          !SUPPORTED_DOWNLOAD_EXTENSIONS.has(request.extension) ||
          typeof request.contentType !== "string" ||
          !RESOURCE_MIME_TYPES[request.extension].has(request.contentType.toLowerCase()) ||
          !Number.isSafeInteger(request.expectedByteCount) || request.expectedByteCount < 1 ||
          !Number.isSafeInteger(request.maxBytes) || request.maxBytes < request.expectedByteCount ||
          request.maxBytes > 50 * 1024 * 1024 ||
          typeof request.expectedSha256 !== "string" || !SHA256.test(request.expectedSha256)) {
        throw new TypeError("Native resource-promotion request is invalid.");
      }

      const response = await nativeModule.promoteTempFile({
        tempFileToken: request.tempFileToken,
        localResourceId: request.localResourceId,
        extension: request.extension,
        contentType: request.contentType,
        expectedByteCount: request.expectedByteCount,
        maxBytes: request.maxBytes,
        expectedSha256: request.expectedSha256
      });

      const expectedPath = `resources/${request.localResourceId}.${request.extension}`;
      if (!response || typeof response !== "object" ||
          response.localResourceId !== request.localResourceId ||
          response.relativePath !== expectedPath ||
          response.byteCount !== request.expectedByteCount ||
          response.sha256 !== request.expectedSha256 ||
          response.validatedExtension !== request.extension ||
          response.contentType !== request.contentType) {
        throw new TypeError("Native resource-promotion response is invalid.");
      }

      return Object.freeze({
        localResourceId: response.localResourceId,
        relativePath: response.relativePath,
        byteCount: response.byteCount,
        sha256: response.sha256,
        validatedExtension: response.validatedExtension,
        contentType: response.contentType
      });
    },


    async deleteCommittedResource(request) {
      if (typeof nativeModule.deleteCommittedResource !== "function") {
        throw new TypeError("Native committed-resource deletion is unavailable.");
      }
      if (!request || typeof request !== "object" ||
          typeof request.localResourceId !== "string" || !LOCAL_RESOURCE_ID.test(request.localResourceId) ||
          !SUPPORTED_DOWNLOAD_EXTENSIONS.has(request.extension) ||
          typeof request.contentType !== "string" ||
          !RESOURCE_MIME_TYPES[request.extension].has(request.contentType.toLowerCase()) ||
          !Number.isSafeInteger(request.expectedByteCount) || request.expectedByteCount < 1 ||
          request.expectedByteCount > 50 * 1024 * 1024 ||
          typeof request.expectedSha256 !== "string" || !SHA256.test(request.expectedSha256)) {
        throw new TypeError("Native committed-resource deletion request is invalid.");
      }
      const response = await nativeModule.deleteCommittedResource({
        localResourceId: request.localResourceId,
        extension: request.extension,
        contentType: request.contentType,
        expectedByteCount: request.expectedByteCount,
        expectedSha256: request.expectedSha256
      });
      if (!response || response.localResourceId !== request.localResourceId ||
          !["DELETED", "IDENTITY_MISMATCH"].includes(response.state)) {
        throw new TypeError("Native committed-resource deletion response is invalid.");
      }
      return Object.freeze({ state: response.state, localResourceId: response.localResourceId });
    },

    async verifyCommittedResource(request) {
      if (!request || typeof request !== "object" ||
          typeof request.localResourceId !== "string" || !LOCAL_RESOURCE_ID.test(request.localResourceId) ||
          !SUPPORTED_DOWNLOAD_EXTENSIONS.has(request.extension) ||
          typeof request.contentType !== "string" ||
          !RESOURCE_MIME_TYPES[request.extension].has(request.contentType.toLowerCase()) ||
          !Number.isSafeInteger(request.expectedByteCount) || request.expectedByteCount < 1 ||
          request.expectedByteCount > 50 * 1024 * 1024 ||
          typeof request.expectedSha256 !== "string" || !SHA256.test(request.expectedSha256)) {
        throw new TypeError("Native resource-verification request is invalid.");
      }

      const response = await nativeModule.verifyCommittedResource({
        localResourceId: request.localResourceId,
        extension: request.extension,
        contentType: request.contentType,
        expectedByteCount: request.expectedByteCount,
        expectedSha256: request.expectedSha256
      });
      if (!response || typeof response !== "object" ||
          !["AVAILABLE", "MISSING", "QUARANTINED"].includes(response.state) ||
          response.localResourceId !== request.localResourceId) {
        throw new TypeError("Native resource-verification response is invalid.");
      }
      if (response.state !== "AVAILABLE") {
        return Object.freeze({ state: response.state, localResourceId: response.localResourceId });
      }
      const expectedPath = `resources/${request.localResourceId}.${request.extension}`;
      if (response.relativePath !== expectedPath ||
          response.byteCount !== request.expectedByteCount ||
          response.sha256 !== request.expectedSha256 ||
          response.validatedExtension !== request.extension ||
          response.contentType !== request.contentType) {
        throw new TypeError("Native resource-verification metadata does not match SQLite.");
      }
      return Object.freeze({
        state: "AVAILABLE",
        localResourceId: response.localResourceId,
        relativePath: response.relativePath,
        byteCount: response.byteCount,
        sha256: response.sha256,
        validatedExtension: response.validatedExtension,
        contentType: response.contentType
      });
    },

    async createResourceAccessGrant(request) {
      if (typeof nativeModule.createResourceAccessGrant !== "function") {
        throw new TypeError("Native scoped resource grants are unavailable.");
      }
      if (!request || typeof request !== "object" ||
          typeof request.localResourceId !== "string" || !LOCAL_RESOURCE_ID.test(request.localResourceId) ||
          !SUPPORTED_DOWNLOAD_EXTENSIONS.has(request.extension) ||
          typeof request.contentType !== "string" ||
          !RESOURCE_MIME_TYPES[request.extension].has(request.contentType.toLowerCase()) ||
          !Number.isSafeInteger(request.expectedByteCount) || request.expectedByteCount < 1 ||
          request.expectedByteCount > 50 * 1024 * 1024 ||
          typeof request.expectedSha256 !== "string" || !SHA256.test(request.expectedSha256) ||
          !Number.isSafeInteger(request.requestedTtlMs) ||
          request.requestedTtlMs < 5_000 || request.requestedTtlMs > 5 * 60 * 1000) {
        throw new TypeError("Native resource-access grant request is invalid.");
      }
      const response = await nativeModule.createResourceAccessGrant({
        localResourceId: request.localResourceId,
        extension: request.extension,
        contentType: request.contentType,
        expectedByteCount: request.expectedByteCount,
        expectedSha256: request.expectedSha256,
        requestedTtlMs: request.requestedTtlMs
      });
      if (!response || typeof response.accessToken !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(response.accessToken) ||
          !Number.isSafeInteger(response.expiresAt) || response.expiresAt <= Date.now() ||
          response.expiresAt > Date.now() + 5 * 60 * 1000) {
        throw new TypeError("Native resource-access grant response is invalid.");
      }
      return Object.freeze({
        accessToken: response.accessToken,
        expiresAt: response.expiresAt
      });
    },

    async readResourceChunk(request) {
      if (typeof nativeModule.readResourceChunk !== "function") {
        throw new TypeError("Native resource chunk reading is unavailable.");
      }
      if (!request || typeof request !== "object" ||
          typeof request.accessToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(request.accessToken) ||
          !Number.isSafeInteger(request.offset) || request.offset < 0 ||
          !Number.isSafeInteger(request.maxBytes) || request.maxBytes < 1 || request.maxBytes > 64 * 1024) {
        throw new TypeError("Native resource chunk request is invalid.");
      }
      const response = await nativeModule.readResourceChunk({
        accessToken: request.accessToken,
        offset: request.offset,
        maxBytes: request.maxBytes
      });
      if (!response || response.offset !== request.offset ||
          !Number.isSafeInteger(response.byteCount) || response.byteCount < 0 ||
          response.byteCount > request.maxBytes ||
          typeof response.dataBase64 !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(response.dataBase64) ||
          typeof response.eof !== "boolean") {
        throw new TypeError("Native resource chunk response is invalid.");
      }
      const padding = response.dataBase64.endsWith("==") ? 2 :
        response.dataBase64.endsWith("=") ? 1 : 0;
      const decodedBytes = (response.dataBase64.length / 4) * 3 - padding;
      if (decodedBytes !== response.byteCount ||
          (response.byteCount === 0 && (!response.eof || response.dataBase64 !== ""))) {
        throw new TypeError("Native resource chunk byte count is invalid.");
      }
      return Object.freeze({
        offset: response.offset,
        byteCount: response.byteCount,
        dataBase64: response.dataBase64,
        eof: response.eof
      });
    },

    async revokeResourceAccessGrant(request) {
      if (typeof nativeModule.revokeResourceAccessGrant !== "function") {
        throw new TypeError("Native resource grant revocation is unavailable.");
      }
      if (!request || typeof request.accessToken !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(request.accessToken)) {
        throw new TypeError("Native resource grant revocation request is invalid.");
      }
      const response = await nativeModule.revokeResourceAccessGrant({
        accessToken: request.accessToken
      });
      if (!response || typeof response.revoked !== "boolean") {
        throw new TypeError("Native resource grant revocation response is invalid.");
      }
      return response.revoked;
    },

    async listStagingFiles() {
      if (typeof nativeModule.listStagingFiles !== "function") {
        throw new TypeError("Native staging listing is unavailable.");
      }
      const entries = await nativeModule.listStagingFiles();
      if (!Array.isArray(entries) || entries.length > 4096) {
        throw new TypeError("Native staging listing is invalid.");
      }
      return Object.freeze(entries.flatMap(entry => {
        if (!entry || typeof entry !== "object" ||
            typeof entry.token !== "string" || !TEMP_FILE_TOKEN.test(entry.token) ||
            entry.kind !== "staging-file" || typeof entry.isRegularFile !== "boolean" ||
            !Number.isSafeInteger(entry.modifiedAt) || entry.modifiedAt < 0) return [];
        return [Object.freeze({
          token: entry.token,
          kind: "staging-file",
          isRegularFile: entry.isRegularFile,
          modifiedAt: entry.modifiedAt
        })];
      }));
    },

    deleteTempFile(token) {
      if (typeof token !== "string" || !TEMP_FILE_TOKEN.test(token)) {
        throw new TypeError("Temporary file token is invalid.");
      }
      if (typeof nativeModule.deleteTempFile !== "function") {
        throw new TypeError("Native staging deletion is unavailable.");
      }
      return nativeModule.deleteTempFile(token);
    }
  });
}


/** Creates a bounded DNS resolver backed by Android's native resolver. */
export function createNativeDnsResolver(nativeModule) {
  if (!nativeModule || typeof nativeModule.resolveHost !== "function") {
    throw new TypeError("The native DNS resolver is unavailable.");
  }
  return async function resolveHost(hostname) {
    if (typeof hostname !== "string" || hostname.length < 1 || hostname.length > 253) {
      throw new TypeError("DNS hostname is invalid.");
    }
    const addresses = await nativeModule.resolveHost(hostname);
    if (!Array.isArray(addresses) || addresses.length < 1 || addresses.length > 32 ||
        addresses.some(address => typeof address !== "string" || !address || address.length > 45)) {
      throw new TypeError("Native DNS resolution returned an invalid address list.");
    }
    return Object.freeze([...new Set(addresses)]);
  };
}