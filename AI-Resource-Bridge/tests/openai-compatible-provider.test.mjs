import test from "node:test";
import assert from "node:assert/strict";
import { createOpenAICompatibleProvider } from "../src/ai/openai-compatible-provider.mjs";

const encoder = new TextEncoder();
function setup(payload, status = 200) {
  const requests = [];
  const provider = createOpenAICompatibleProvider({
    nativeHttpClient: {
      async executeOnce(request) {
        requests.push(request);
        return { status, headers: { "content-type": "application/json" }, body: encoder.encode(JSON.stringify(payload)) };
      },
      cancel(id) { requests.push({ cancelled: id }); }
    },
    guard: {
      async validate(url) {
        assert.equal(url, "https://api.openai.com/v1/chat/completions");
        return { url, hostname: "api.openai.com", addresses: ["8.8.8.8"] };
      }
    },
    endpoint: "https://api.openai.com/v1/chat/completions",
    credentialAlias: "openai",
    model: "test-model"
  });
  return { provider, requests };
}

test("provider sends bounded JSON through pinned native POST and native credential alias", async () => {
  const { provider, requests } = setup({ choices: [{ message: { role: "assistant", content: "hello" } }] });
  const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.message, "hello");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].hostname, "api.openai.com");
  assert.deepEqual(requests[0].pinnedAddresses, ["8.8.8.8"]);
  assert.equal(requests[0].credentialAlias, "openai");
  assert.equal("Authorization" in requests[0].headers, false);
  assert.equal("apiKey" in requests[0], false);
  const body = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(requests[0].bodyBase64), c => c.charCodeAt(0))));
  assert.equal(body.model, "test-model");
  assert.equal(body.max_completion_tokens, 2048);
});

test("provider normalizes tool calls and retains provider message for tool continuation", async () => {
  const { provider } = setup({
    choices: [{
      finish_reason: "tool_calls",
      message: {
        role: "assistant", content: null,
        tool_calls: [{ id: "call-1", type: "function", function: { name: "search_resources", arguments: "{\"description\":\"chair\"}" } }]
      }
    }]
  });
  const result = await provider.complete({ messages: [{ role: "user", content: "find chair" }], tools: [{ type: "function" }] });
  assert.equal(result.toolCalls[0].name, "search_resources");
  assert.deepEqual(result.toolCalls[0].arguments, { description: "chair" });
  assert.equal(result.rawAssistantMessage.role, "assistant");
  assert.equal(result.finishReason, "tool_calls");
});

test("provider rejects redirects rather than forwarding credentials", async () => {
  const { provider } = setup({}, 302);
  await assert.rejects(provider.complete({ messages: [{ role: "user", content: "hello" }] }), /redirects are not accepted/);
});

test("provider reports authentication failure without exposing credential material", async () => {
  const { provider } = setup({ error: { message: "secret should not leak" } }, 401);
  await assert.rejects(provider.complete({ messages: [{ role: "user", content: "hello" }] }), error => {
    assert.match(error.message, /authentication failed/);
    assert.equal(error.message.includes("secret"), false);
    return true;
  });
});

test("provider rejects an oversized request before network activity", async () => {
  const { provider, requests } = setup({});
  await assert.rejects(provider.complete({ messages: [{ role: "user", content: "x" }], tools: [{ type: "function", function: { name: "huge", description: "x".repeat(1_100_000), parameters: { type: "object" } } }] }), /1 MiB limit/);
  assert.equal(requests.length, 0);
});

test("provider rejects malformed tool arguments", async () => {
  const { provider } = setup({
    choices: [{ message: { role: "assistant", content: null, tool_calls: [
      { id: "call-1", type: "function", function: { name: "search_resources", arguments: "{" } }
    ] } }]
  });
  await assert.rejects(provider.complete({ messages: [{ role: "user", content: "find" }] }), /malformed tool arguments/);
});


test("provider closes the abort race between listener registration and native execution", async () => {
  const { provider, requests } = setup({ choices: [{ message: { content: "should not execute" } }] });
  const signal = {
    aborted: false,
    addEventListener() { this.aborted = true; },
    removeEventListener() {}
  };
  await assert.rejects(
    provider.complete({ messages: [{ role: "user", content: "hello" }], signal }),
    /cancelled/
  );
  assert.equal(requests.length, 0);
});


test("provider caps conversation input independently of the HTTP byte limit", async () => {
  const { provider, requests } = setup({});
  await assert.rejects(
    provider.complete({ messages: [{ role: "user", content: "x".repeat(128 * 1024 + 1) }] }),
    /configured input limit/
  );
  assert.equal(requests.length, 0);
});
