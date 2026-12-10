import test from "node:test";
import assert from "node:assert/strict";
import { createNativeHttpClient, decodeBase64Bytes } from "../src/security/native-http-client.mjs";

test("decodes native Base64 bytes without browser globals", () => {
  assert.deepEqual([...decodeBase64Bytes("AQID/w==")], [1, 2, 3, 255]);
  assert.deepEqual([...decodeBase64Bytes("")], []);
});

test("rejects malformed Base64 payloads", () => {
  for (const value of ["a", "!!!!", "AQ=Z", "AQID==="]) {
    assert.throws(() => decodeBase64Bytes(value), /encoding/);
  }
});

test("adapts native DNS results and rejects malformed address sets", async () => {
  const module = {
    async resolvePublicAddresses(hostname) {
      assert.equal(hostname, "assets.example.com");
      return ["8.8.8.8", "1.1.1.1", "8.8.8.8"];
    },
    async executeOnce() {
      return { status: 200, headers: {}, bodyBase64: "" };
    },
    cancel() {}
  };
  const client = createNativeHttpClient(module);
  assert.deepEqual(await client.resolveHost("assets.example.com"), ["8.8.8.8", "1.1.1.1"]);

  const malformed = createNativeHttpClient({
    async resolvePublicAddresses() { return ["8.8.8.8", "127.0.0.1:80"]; },
    async executeOnce() { return { status: 200, headers: {}, bodyBase64: "" }; },
    cancel() {}
  });
  await assert.rejects(malformed.resolveHost("assets.example.com"), /address set/);
});

test("adapts native executeOnce output to Uint8Array and forwards cancellation", async () => {
  const calls = [];
  const module = {
    async resolvePublicAddresses() { return ["8.8.8.8"]; },
    async executeOnce(request) {
      calls.push(request);
      return { status: 200, headers: { "content-type": "application/octet-stream" }, bodyBase64: "AQID" };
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
  assert.equal(calls[0].pinnedAddresses[0], "8.8.8.8");
  client.cancel("secure-http-1");
  assert.equal(calls[1], "secure-http-1");
});

test("rejects missing native module methods and malformed response shape", async () => {
  assert.throws(() => createNativeHttpClient({}), /unavailable/);
  const client = createNativeHttpClient({
    async resolvePublicAddresses() { return ["8.8.8.8"]; },
    async executeOnce() { return { status: 200, headers: {}, bodyBase64: "!" }; },
    cancel() {}
  });
  await assert.rejects(client.executeOnce({}), /invalid/);
});
