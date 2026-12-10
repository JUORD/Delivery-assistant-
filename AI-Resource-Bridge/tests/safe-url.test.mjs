import test from "node:test";
import assert from "node:assert/strict";
import { createSafeUrlGuard, isPublicIPv4 } from "../src/security/safe-url.mjs";

test("classifies common non-public IPv4 ranges as unsafe", () => {
  for (const address of [
    "0.1.2.3", "10.1.2.3", "100.64.0.1", "127.0.0.1",
    "169.254.10.20", "172.16.0.1", "192.168.1.1",
    "192.0.2.10", "198.18.0.1", "198.51.100.2",
    "203.0.113.8", "224.0.0.1", "240.0.0.1"
  ]) assert.equal(isPublicIPv4(address), false, address);
  assert.equal(isPublicIPv4("8.8.8.8"), true);
  assert.equal(isPublicIPv4("1.1.1.1"), true);
  // IANA marks these special-purpose prefixes Globally Reachable=true.
  // They are outside the intentionally blocked 192.0.0.0/24 aggregate.
  for (const address of ["192.31.196.1", "192.52.193.1", "192.175.48.1"]) {
    assert.equal(isPublicIPv4(address), true, address);
  }
  assert.equal(isPublicIPv4("not-an-ip"), false);
  assert.equal(isPublicIPv4("008.008.008.008"), false);
  assert.equal(isPublicIPv4("8.08.8.8"), false);
});

test("validates HTTPS and checks all DNS answers", async () => {
  const guard = createSafeUrlGuard({
    resolveHost: async host => {
      assert.equal(host, "assets.example.com");
      return ["8.8.8.8", "1.1.1.1"];
    }
  });
  const result = await guard.validate("https://assets.example.com/model.glb#preview");
  assert.equal(result.url, "https://assets.example.com/model.glb");
  assert.deepEqual(result.addresses, ["8.8.8.8", "1.1.1.1"]);
});

test("normalizes a trailing-dot hostname before pinning", async () => {
  const guard = createSafeUrlGuard({
    resolveHost: async host => {
      assert.equal(host, "assets.example.com");
      return ["8.8.8.8"];
    }
  });
  const result = await guard.validate("https://assets.example.com./model.glb");
  assert.equal(result.hostname, "assets.example.com");
  assert.equal(result.url, "https://assets.example.com/model.glb");
});

test("rejects private DNS answers even when another answer is public", async () => {
  const guard = createSafeUrlGuard({
    resolveHost: async () => ["8.8.8.8", "127.0.0.1"]
  });
  await assert.rejects(guard.validate("https://mixed.example.com"), /non-public/);
});

test("rejects localhost, credentials, unsupported schemes, ports and IPv6", async () => {
  const guard = createSafeUrlGuard({ resolveHost: async () => ["8.8.4.4"] });
  for (const url of [
    "https://localhost/file", "https://a.local/file",
    "https://user:pass@example.com/file", "file:///etc/passwd",
    "http://example.com/file", "https://example.com:8443/file",
    "https://[::1]/file"
  ]) await assert.rejects(guard.validate(url), undefined, url);
});

test("revalidates every redirect and rejects a redirect to a private address", async () => {
  const guard = createSafeUrlGuard({
    resolveHost: async host => host === "public.example.com" ? ["8.8.8.8"] : ["10.0.0.2"]
  });
  await assert.rejects(
    guard.validateRedirectChain("https://public.example.com/start", ["https://private.example.com/file"]),
    /non-public/
  );
});

test("enforces redirect count and loops", async () => {
  const guard = createSafeUrlGuard({ resolveHost: async () => ["8.8.8.8"], maxRedirects: 1 });
  await assert.rejects(guard.validateRedirectChain("https://a.example.com", [
    "https://b.example.com", "https://c.example.com"
  ]), /limit/);
  await assert.rejects(guard.validateRedirectChain("https://a.example.com", [
    "https://a.example.com"
  ]), /loop/);
});

test("allows HTTP only when explicitly enabled", async () => {
  const guard = createSafeUrlGuard({ resolveHost: async () => ["8.8.8.8"], allowHttp: true });
  const result = await guard.validate("http://example.com/resource");
  assert.equal(result.url, "http://example.com/resource");
});
