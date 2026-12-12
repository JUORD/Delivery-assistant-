import test from "node:test";
import assert from "node:assert/strict";
import { createNativeApprovalTokenFactory, createNativeFileDownloadClient, createNativeHttpClient, decodeBase64Bytes } from "../src/security/native-http-client.mjs";

test("decodes native Base64 bytes without browser globals", () => {
  assert.deepEqual([...decodeBase64Bytes("AQID/w==")], [1, 2, 3, 255]);
  assert.deepEqual([...decodeBase64Bytes("")], []);
});

test("rejects malformed Base64 payloads", () => {
  for (const value of ["a", "!!!!", "AQ=Z", "AQID==="]) {
    assert.throws(() => decodeBase64Bytes(value), /encoding/);
  }
});

test("adapts native executeOnce output to Uint8Array and forwards cancellation", async () => {
  const calls = [];
  const module = {
    async executeOnce(request) {
      calls.push(request);
      return { status: 200, finalUrl: "https://assets.example/file", headers: { "content-type": "application/octet-stream" }, bodyBase64: "AQID" };
    },
    cancel(id) { calls.push(id); }
  };
  const client = createNativeHttpClient(module);
  const response = await client.executeOnce({
    requestId: "secure-http-1",
    url: "https://assets.example/file",
    hostname: "assets.example",
    pinnedAddresses: ["8.8.8.8"],
    method: "GET",
    headers: {},
    timeoutMs: 15000,
    maxBytes: 1024,
    automaticRedirects: false
  });
  assert.deepEqual([...response.body], [1, 2, 3]);
  assert.equal(response.finalUrl, "https://assets.example/file");
  assert.equal(calls[0].pinnedAddresses[0], "8.8.8.8");
  client.cancel("secure-http-1");
  assert.equal(calls[1], "secure-http-1");
});

test("rejects missing native module methods and malformed response shape", async () => {
  assert.throws(() => createNativeHttpClient({}), /unavailable/);
  const client = createNativeHttpClient({
    async executeOnce() { return { status: 200, headers: {}, bodyBase64: "!" }; },
    cancel() {}
  });
  await assert.rejects(client.executeOnce({}), /invalid/);
});


test("adapts streamed native file metadata and supports safe temp cleanup", async () => {
  const calls = [];
  const module = {
    async downloadToTempFile(request) {
      calls.push(request);
      return {
        status: 200,
        headers: { "content-type": "model/gltf-binary" },
        tempFileToken: "resource-a1b2c3.part",
        byteCount: 4096,
        sha256: "a".repeat(64),
        contentType: "model/gltf-binary",
        validatedExtension: "glb"
      };
    },
    deleteTempFile(token) { calls.push(token); return true; },
    cancel(id) { calls.push(id); }
  };
  const client = createNativeFileDownloadClient(module);
  const response = await client.downloadToTempFile({
    requestId: "secure-http-9",
    url: "https://assets.example/model.glb",
    hostname: "assets.example",
    pinnedAddresses: ["8.8.8.8"],
    method: "GET",
    headers: {},
    timeoutMs: 15000,
    maxBytes: 1024 * 1024,
    automaticRedirects: false,
    expectedExtension: "glb"
  });
  assert.equal(response.tempFileToken, "resource-a1b2c3.part");
  assert.equal(response.byteCount, 4096);
  assert.equal(response.validatedExtension, "glb");
  assert.equal(calls[0].pinnedAddresses[0], "8.8.8.8");
  assert.equal(client.deleteTempFile("resource-a1b2c3.part"), true);
  client.cancel("secure-http-9");
  assert.equal(calls[1], "resource-a1b2c3.part");
  assert.equal(calls[2], "secure-http-9");
});

test("does not accept a path or malformed metadata as a temp-file token", async () => {
  const module = {
    async downloadToTempFile() {
      return {
        status: 200,
        headers: {},
        tempFileToken: "../private.db",
        byteCount: 1,
        sha256: "a".repeat(64),
        contentType: null
      };
    },
    deleteTempFile() { return true; },
    cancel() {}
  };
  const client = createNativeFileDownloadClient(module);
  await assert.rejects(client.downloadToTempFile({
    requestId: "secure-http-11",
    url: "https://assets.example/model.glb",
    hostname: "assets.example",
    pinnedAddresses: ["8.8.8.8"],
    method: "GET",
    headers: {},
    timeoutMs: 15000,
    maxBytes: 1024,
    automaticRedirects: false,
    expectedExtension: "glb"
  }), /metadata/);
  assert.throws(() => client.deleteTempFile("../private.db"), /token/);
});

test("rejects unsupported expected extensions before calling native code", async () => {
  let called = false;
  const client = createNativeFileDownloadClient({
    async downloadToTempFile() { called = true; return {}; },
    deleteTempFile() { return true; },
    cancel() {}
  });
  await assert.rejects(client.downloadToTempFile({
    requestId: "secure-http-12",
    url: "https://assets.example/archive.zip",
    hostname: "assets.example",
    pinnedAddresses: ["8.8.8.8"],
    method: "GET",
    headers: {},
    timeoutMs: 15000,
    maxBytes: 1024,
    automaticRedirects: false,
    expectedExtension: "zip"
  }), /not supported/);
  assert.equal(called, false);
});

test("passes redirect responses through without creating a temp-file handle", async () => {
  const client = createNativeFileDownloadClient({
    async downloadToTempFile() {
      return { status: 302, headers: { location: "/next" } };
    },
    deleteTempFile() { return true; },
    cancel() {}
  });
  const response = await client.downloadToTempFile({
    requestId: "secure-http-10",
    url: "https://assets.example/model.glb",
    hostname: "assets.example",
    pinnedAddresses: ["8.8.8.8"],
    method: "GET",
    headers: {},
    timeoutMs: 15000,
    maxBytes: 1024,
    automaticRedirects: false,
    expectedExtension: "glb"
  });
  assert.equal(response.status, 302);
  assert.equal("tempFileToken" in response, false);
});


test("adapts only well-formed tokens from the native secure generator", () => {
  const expected = "A".repeat(43);
  const factory = createNativeApprovalTokenFactory({
    createApprovalToken() { return expected; }
  });
  assert.equal(factory(), expected);
  assert.throws(() => createNativeApprovalTokenFactory({}), /unavailable/);
  const malformed = createNativeApprovalTokenFactory({ createApprovalToken: () => "not-secure" });
  assert.throws(() => malformed(), /invalid/);
});


test("adapts atomic native promotion without exposing an absolute filesystem path", async () => {
  const calls = [];
  const nativeModule = {
    async promoteTempFile(request) {
      calls.push(request);
      return {
        localResourceId: request.localResourceId,
        relativePath: `resources/${request.localResourceId}.${request.extension}`,
        byteCount: request.expectedByteCount,
        sha256: request.expectedSha256,
        validatedExtension: request.extension,
        contentType: request.contentType
      };
    },
    async verifyCommittedResource(request) {
      return {
        state: "AVAILABLE",
        localResourceId: request.localResourceId,
        relativePath: `resources/${request.localResourceId}.${request.extension}`,
        byteCount: request.expectedByteCount,
        sha256: request.expectedSha256,
        validatedExtension: request.extension,
        contentType: request.contentType
      };
    }
  };
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const client = createNativeResourceStorageClient(nativeModule);
  const result = await client.promoteTempFile({
    tempFileToken: "resource-a1b2c3.part",
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 24,
    maxBytes: 1024,
    expectedSha256: "b".repeat(64)
  });
  assert.equal(result.relativePath, "resources/local-abcdefghijklmnop.png");
  assert.equal(result.byteCount, 24);
  assert.equal(calls.length, 1);
  assert.equal("absolutePath" in result, false);
});

test("rejects unsafe promotion inputs and mismatched native promotion results", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const valid = {
    tempFileToken: "resource-a1b2c3.part",
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 24,
    maxBytes: 1024,
    expectedSha256: "b".repeat(64)
  };
  let called = false;
  const client = createNativeResourceStorageClient({
    async verifyCommittedResource() { return { state: "MISSING", localResourceId: valid.localResourceId }; },
    async promoteTempFile(request) {
      called = true;
      return {
        localResourceId: request.localResourceId,
        relativePath: "resources/../../escape.png",
        byteCount: request.expectedByteCount,
        sha256: request.expectedSha256,
        validatedExtension: request.extension,
        contentType: request.contentType
      };
    }
  });
  await assert.rejects(client.promoteTempFile({ ...valid, tempFileToken: "../secret" }), /request is invalid/);
  assert.equal(called, false);
  await assert.rejects(client.promoteTempFile(valid), /response is invalid/);
});


test("verifies committed resource metadata through native integrity check", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  let called = false;
  const client = createNativeResourceStorageClient({
    async promoteTempFile() { throw new Error("not used"); },
    async verifyCommittedResource(request) {
      called = true;
      return {
        state: "AVAILABLE",
        localResourceId: request.localResourceId,
        relativePath: `resources/${request.localResourceId}.${request.extension}`,
        byteCount: request.expectedByteCount,
        sha256: request.expectedSha256,
        validatedExtension: request.extension,
        contentType: request.contentType
      };
    }
  });
  const result = await client.verifyCommittedResource({
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 24,
    expectedSha256: "b".repeat(64)
  });
  assert.equal(called, true);
  assert.equal(result.state, "AVAILABLE");
  assert.equal(result.relativePath, "resources/local-abcdefghijklmnop.png");
});

test("passes MISSING and QUARANTINED states without inventing file metadata", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  for (const state of ["MISSING", "QUARANTINED"]) {
    const client = createNativeResourceStorageClient({
      async promoteTempFile() { throw new Error("not used"); },
      async verifyCommittedResource(request) {
        return { state, localResourceId: request.localResourceId };
      }
    });
    const result = await client.verifyCommittedResource({
      localResourceId: "local-abcdefghijklmnop",
      extension: "png",
      contentType: "image/png",
      expectedByteCount: 24,
      expectedSha256: "b".repeat(64)
    });
    assert.deepEqual(result, { state, localResourceId: "local-abcdefghijklmnop" });
  }
});


test("adapts native committed-resource deletion and rejects mismatched identities", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const calls = [];
  const client = createNativeResourceStorageClient({
    async promoteTempFile() {},
    async verifyCommittedResource() {},
    async deleteCommittedResource(request) {
      calls.push(request);
      return { state: "DELETED", localResourceId: request.localResourceId };
    }
  });
  const request = {
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 24,
    expectedSha256: "b".repeat(64)
  };
  assert.deepEqual(await client.deleteCommittedResource(request), {
    state: "DELETED", localResourceId: request.localResourceId
  });
  assert.equal(calls.length, 1);
  await assert.rejects(client.deleteCommittedResource({ ...request, expectedSha256: "invalid" }), /request is invalid/);
});


test("adapts bounded native staging listings and token-only deletion", async () => {
  const calls = [];
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const nativeModule = {
    async promoteTempFile() {},
    async verifyCommittedResource() {},
    async listStagingFiles() {
      return [
        { token: "resource-old123.part", kind: "staging-file", isRegularFile: true, modifiedAt: 123 },
        { token: "../private.db", kind: "staging-file", isRegularFile: true, modifiedAt: 123 },
        { token: "resource-dir123.part", kind: "staging-file", isRegularFile: false, modifiedAt: 123 },
        { token: "resource-bad123.part", kind: "other", isRegularFile: true, modifiedAt: 123 }
      ];
    },
    deleteTempFile(token) { calls.push(token); return true; }
  };
  const client = createNativeResourceStorageClient(nativeModule);
  const entries = await client.listStagingFiles();
  assert.deepEqual(entries, [{
    token: "resource-old123.part", kind: "staging-file", isRegularFile: true, modifiedAt: 123
  }, {
    token: "resource-dir123.part", kind: "staging-file", isRegularFile: false, modifiedAt: 123
  }]);
  assert.equal(client.deleteTempFile("resource-old123.part"), true);
  assert.deepEqual(calls, ["resource-old123.part"]);
  assert.throws(() => client.deleteTempFile("../private.db"), /token/);
});


test("adapts native scoped resource grants, chunk reads, and revocation", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const calls = [];
  const token = "T".repeat(43);
  const client = createNativeResourceStorageClient({
    async promoteTempFile() {},
    async verifyCommittedResource() {},
    async createResourceAccessGrant(request) {
      calls.push(["create", request]);
      return { accessToken: token, expiresAt: Date.now() + 60_000 };
    },
    async readResourceChunk(request) {
      calls.push(["read", request]);
      return { offset: request.offset, byteCount: 3, dataBase64: "AQID", eof: true };
    },
    revokeResourceAccessGrant(request) {
      calls.push(["revoke", request]);
      return { revoked: true };
    }
  });
  const grant = await client.createResourceAccessGrant({
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 3,
    expectedSha256: "a".repeat(64),
    requestedTtlMs: 60_000
  });
  assert.equal(grant.accessToken, token);
  const chunk = await client.readResourceChunk({ accessToken: token, offset: 0, maxBytes: 64 });
  assert.deepEqual(chunk, { offset: 0, byteCount: 3, dataBase64: "AQID", eof: true });
  assert.equal(await client.revokeResourceAccessGrant({ accessToken: token }), true);
  assert.deepEqual(calls.map(call => call[0]), ["create", "read", "revoke"]);
});

test("rejects malformed native grant and chunk responses", async () => {
  const { createNativeResourceStorageClient } = await import("../src/security/native-http-client.mjs");
  const token = "T".repeat(43);
  const client = createNativeResourceStorageClient({
    async promoteTempFile() {},
    async verifyCommittedResource() {},
    async createResourceAccessGrant() {
      return { accessToken: "bad", expiresAt: Date.now() + 60_000 };
    },
    async readResourceChunk() {
      return { offset: 0, byteCount: 9, dataBase64: "AQID", eof: true };
    },
    revokeResourceAccessGrant() { return { revoked: true }; }
  });
  await assert.rejects(client.createResourceAccessGrant({
    localResourceId: "local-abcdefghijklmnop",
    extension: "png",
    contentType: "image/png",
    expectedByteCount: 3,
    expectedSha256: "a".repeat(64),
    requestedTtlMs: 60_000
  }), /response is invalid/);
  // Valid grant response is substituted after the malformed grant assertion.
  const native = {
    async promoteTempFile() {},
    async verifyCommittedResource() {},
    async createResourceAccessGrant() { return { accessToken: token, expiresAt: Date.now() + 60_000 }; },
    async readResourceChunk() { return { offset: 0, byteCount: 9, dataBase64: "AQID", eof: true }; },
    revokeResourceAccessGrant() { return { revoked: true }; }
  };
  const validClient = createNativeResourceStorageClient(native);
  await assert.rejects(validClient.readResourceChunk({
    accessToken: token, offset: 0, maxBytes: 16
  }), /byte count is invalid/);
});