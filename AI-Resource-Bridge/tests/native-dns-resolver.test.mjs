import test from "node:test";
import assert from "node:assert/strict";
import { createNativeDnsResolver } from "../src/security/native-http-client.mjs";

test("native DNS resolver adapter returns a frozen bounded IPv4 answer list", async () => {
  const resolver = createNativeDnsResolver({
    async resolveHost(hostname) {
      assert.equal(hostname, "commons.wikimedia.org");
      return ["8.8.8.8", "1.1.1.1"];
    }
  });
  const result = await resolver("commons.wikimedia.org");
  assert.deepEqual(result, ["8.8.8.8", "1.1.1.1"]);
  assert.equal(Object.isFrozen(result), true);
});

test("native DNS resolver adapter rejects invalid hostnames and answer lists", async () => {
  const resolver = createNativeDnsResolver({
    async resolveHost() { return ["8.8.8.8", "", "127.0.0.1"]; }
  });
  await assert.rejects(resolver(""), /hostname is invalid/);
  await assert.rejects(resolver("example.org"), /invalid address list/);
});

test("native DNS resolver adapter requires a native method", () => {
  assert.throws(() => createNativeDnsResolver({}), /native DNS resolver is unavailable/);
});
