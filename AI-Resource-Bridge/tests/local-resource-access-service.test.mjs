import test from "node:test";
import assert from "node:assert/strict";
import { createLocalResourceAccessService, LOCAL_RESOURCE_ACCESS_LIMITS } from "../src/storage/local-resource-access-service.mjs";

const digest = "a".repeat(64);
const resource = Object.freeze({
  localResourceId: "local-abcdefghijklmnop",
  displayName: "sample.glb",
  contentType: "model/gltf-binary",
  extension: "glb",
  byteSize: 6,
  sha256: digest
});

function setup(overrides = {}) {
  let time = 100_000;
  const calls = [];
  const native = {
    async createResourceAccessGrant(input) {
      calls.push(["create", input]);
      return { accessToken: "A".repeat(40), expiresAt: time + 300_000 };
    },
    async readResourceChunk(input) {
      calls.push(["read", input]);
      return { offset: input.offset, byteCount: 6, dataBase64: "YWJjZGVm", eof: true };
    },
    async revokeResourceAccessGrant(input) { calls.push(["revoke", input]); },
    ...overrides.native
  };
  const service = createLocalResourceAccessService({
    lookupService: { async getLocalResource(id) { assert.equal(id, resource.localResourceId); return resource; } },
    storageClient: native,
    handleIdFactory: () => "handle-abcdefghijklmnop",
    now: () => time
  });
  return { service, calls, native, setTime(value) { time = value; } };
}

test("creates an opaque read-only handle without returning paths or native tokens", async () => {
  const { service, calls } = setup();
  const handle = await service.createHandle(resource.localResourceId);
  assert.equal(handle.handleId, "handle-abcdefghijklmnop");
  assert.equal(handle.access, "read-only");
  assert.equal("accessToken" in handle, false);
  assert.equal("relativePath" in handle, false);
  assert.equal("sourceUrl" in handle, false);
  assert.equal(calls[0][0], "create");
  assert.equal(calls[0][1].requestedTtlMs, 300_000);
});

test("reads bounded sequential chunks and revokes the native grant at EOF", async () => {
  const { service, calls } = setup();
  await service.createHandle(resource.localResourceId);
  const chunk = await service.readChunk("handle-abcdefghijklmnop", 0, 6);
  assert.deepEqual(chunk, {
    handleId: "handle-abcdefghijklmnop", offset: 0,
    byteCount: 6, dataBase64: "YWJjZGVm", eof: true
  });
  assert.equal(calls.filter(call => call[0] === "revoke").length, 1);
});

test("rejects oversized chunks and non-sequential offsets before native reads", async () => {
  const { service, calls } = setup();
  await service.createHandle(resource.localResourceId);
  await assert.rejects(service.readChunk("handle-abcdefghijklmnop", 1, 1), /sequentially/);
  await assert.rejects(service.readChunk("handle-abcdefghijklmnop", 0, LOCAL_RESOURCE_ACCESS_LIMITS.maxChunkBytes + 1), /limit/);
  assert.equal(calls.filter(call => call[0] === "read").length, 0);
});

test("expires handles and revokes their native grants", async () => {
  const { service, calls, setTime } = setup();
  await service.createHandle(resource.localResourceId);
  setTime(401_000);
  await assert.rejects(service.readChunk("handle-abcdefghijklmnop", 0, 1), /expired/);
  assert.equal(calls.filter(call => call[0] === "revoke").length, 1);
});

test("rejects malformed native chunk metadata and revokes the grant", async () => {
  const { service, calls } = setup({
    native: { async readResourceChunk(input) {
      return { offset: input.offset, byteCount: 5, dataBase64: "YWJjZGVm", eof: false };
    } }
  });
  await service.createHandle(resource.localResourceId);
  await assert.rejects(service.readChunk("handle-abcdefghijklmnop", 0, 6), /does not match its metadata/);
  assert.equal(calls.filter(call => call[0] === "revoke").length, 1);
});

test("does not create a grant for a missing resource", async () => {
  const { calls } = setup();
  const service = createLocalResourceAccessService({
    lookupService: { async getLocalResource() { return null; } },
    storageClient: {
      async createResourceAccessGrant() { throw new Error("must not be called"); },
      async readResourceChunk() { throw new Error("must not be called"); },
      async revokeResourceAccessGrant() {}
    },
    handleIdFactory: () => "handle-abcdefghijklmnop"
  });
  assert.equal(await service.createHandle(resource.localResourceId), null);
  assert.equal(calls.length, 0);
});

test("serializes concurrent reads for the same handle", async () => {
  let finishRead;
  let readCalls = 0;
  const native = {
    async createResourceAccessGrant() {
      return { accessToken: "B".repeat(40), expiresAt: 160_000 };
    },
    readResourceChunk(input) {
      readCalls += 1;
      return new Promise(resolve => {
        finishRead = () => resolve({
          offset: input.offset, byteCount: 6, dataBase64: "YWJjZGVm", eof: true
        });
      });
    },
    async revokeResourceAccessGrant() {}
  };
  const service = createLocalResourceAccessService({
    lookupService: { async getLocalResource() { return resource; } },
    storageClient: native,
    handleIdFactory: () => "handle-abcdefghijklmnop",
    now: () => 100_000
  });
  await service.createHandle(resource.localResourceId);
  const first = service.readChunk("handle-abcdefghijklmnop", 0, 6);
  await assert.rejects(
    service.readChunk("handle-abcdefghijklmnop", 0, 6),
    /already in progress/
  );
  assert.equal(readCalls, 1);
  finishRead();
  const result = await first;
  assert.equal(result.eof, true);
});
