import test from "node:test";
import assert from "node:assert/strict";
import { createSecureHttpTransport } from "../src/security/secure-http-transport.mjs";

function makeHarness(routes) {
  const calls = [];
  const cancelled = [];
  const guard = { async validate(input) {
    const url = new URL(input);
    return { url: url.toString(), hostname: url.hostname, addresses: ["8.8.8.8"] };
  }};
  const nativeClient = {
    async executeOnce(request) {
      calls.push(request);
      const response = routes[request.url];
      if (typeof response === "function") return response(request);
      if (!response) throw new Error("Unexpected test route");
      return response;
    },
    cancel(requestId) { cancelled.push(requestId); }
  };
  return { transport: createSecureHttpTransport({ guard, nativeClient }), calls, cancelled };
}
const bytes = new Uint8Array([1, 2, 3]);

test("single-hop request carries pinned addresses and bounded defaults", async () => {
  const url = "https://assets.example/model.glb";
  const h = makeHarness({ [url]: { status: 200, headers: { "content-type": "model/gltf-binary" }, body: bytes } });
  const result = await h.transport.request(url);
  assert.equal(result.status, 200);
  assert.equal(result.finalUrl, url);
  assert.deepEqual([...result.body], [1, 2, 3]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].pinnedAddresses, ["8.8.8.8"]);
  assert.equal(h.calls[0].automaticRedirects, false);
  assert.equal(h.calls[0].maxBytes, 5 * 1024 * 1024);
  assert.match(h.calls[0].requestId, /^secure-http-\d+$/);
});

test("redirect target is revalidated before the next native hop", async () => {
  const first = "https://one.example/start";
  const second = "https://two.example/file";
  const h = makeHarness({
    [first]: { status: 302, headers: { location: second }, body: new Uint8Array() },
    [second]: { status: 200, headers: {}, body: bytes }
  });
  const result = await h.transport.request(first);
  assert.equal(result.finalUrl, second);
  assert.equal(result.redirectsFollowed, 1);
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every(call => call.automaticRedirects === false));
});

test("rejects redirect loops and redirect overflow", async () => {
  const a = "https://a.example/";
  const b = "https://b.example/";
  const loop = makeHarness({ [a]: { status: 302, headers: { location: a }, body: new Uint8Array() } });
  await assert.rejects(loop.transport.request(a), /loop/);
  const overflow = makeHarness({
    [a]: { status: 302, headers: { location: b }, body: new Uint8Array() },
    [b]: { status: 302, headers: { location: "https://c.example/" }, body: new Uint8Array() }
  });
  await assert.rejects(overflow.transport.request(a, { maxRedirects: 1 }), /limit/);
});

test("rejects oversized bodies and invalid request settings", async () => {
  const url = "https://large.example/file";
  const h = makeHarness({ [url]: { status: 200, headers: {}, body: new Uint8Array(5) } });
  await assert.rejects(h.transport.request(url, { maxBytes: 4 }), /byte limit/);
  await assert.rejects(h.transport.request(url, { method: "POST" }), /GET and HEAD/);
  await assert.rejects(h.transport.request(url, { timeoutMs: 10 }), /timeoutMs/);
  await assert.rejects(h.transport.request(url, { headers: { authorization: "secret" } }), /headers/);
});

test("rejects non-HTTPS and malformed native responses", async () => {
  const h = makeHarness({});
  await assert.rejects(h.transport.request("http://plain.example/file"));
  const bad = createSecureHttpTransport({
    guard: { validate: async url => ({ url, hostname: "bad.example", addresses: ["8.8.8.8"] }) },
    nativeClient: { executeOnce: async () => ({ status: 200, headers: {}, body: "not bytes" }), cancel() {} }
  });
  await assert.rejects(bad.request("https://bad.example/"), /must be bytes/);
});

test("abort invokes native cancellation and rejects with AbortError", async () => {
  const url = "https://slow.example/file";
  const controller = new AbortController();
  const h = makeHarness({ [url]: () => new Promise(() => {}) });
  const pending = h.transport.request(url, { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(h.cancelled.length, 1);
  assert.equal(h.cancelled[0], h.calls[0].requestId);
  assert.equal("signal" in h.calls[0], false);
});

test("an already-aborted signal never starts a native request", async () => {
  const url = "https://cancelled.example/file";
  const controller = new AbortController();
  controller.abort();
  const h = makeHarness({ [url]: { status: 200, headers: {}, body: bytes } });
  await assert.rejects(h.transport.request(url, { signal: controller.signal }), error => error.name === "AbortError");
  assert.equal(h.calls.length, 0);
});

test("accepts the Wikimedia User-Agent and rejects CRLF header injection", async () => {
  const url = "https://headers.example/file";
  const h = makeHarness({ [url]: { status: 200, headers: {}, body: bytes } });
  const result = await h.transport.request(url, { headers: { accept: "application/json", "user-agent": "DeliveryAssistant/0.1 (https://github.com/JUORD/Delivery-assistant-; Android resource search)" } });
  assert.equal(result.status, 200);
  assert.equal(h.calls[0].headers.accept, "application/json");
  assert.ok(h.calls[0].headers["user-agent"].startsWith("DeliveryAssistant/0.1 ("));
  await assert.rejects(
    h.transport.request(url, { headers: { accept: "application/json\r\nAuthorization: secret" } }),
    /header value/
  );
});
