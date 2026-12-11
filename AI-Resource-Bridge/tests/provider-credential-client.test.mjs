import test from "node:test";
import assert from "node:assert/strict";
import { createProviderCredentialClient } from "../src/ai/provider-credential-client.mjs";

test("credential client stores secrets natively and exposes only configured status", async () => {
  const nativeCalls = [];
  const client = createProviderCredentialClient({
    async storeAiProviderCredential(request) { nativeCalls.push(["store", request.providerId, request.apiKey]); return { stored: true }; },
    hasAiProviderCredential(id) { nativeCalls.push(["has", id]); return { configured: true }; },
    deleteAiProviderCredential(id) { nativeCalls.push(["delete", id]); return { deleted: true }; }
  });
  const stored = await client.store("openai", "sk-test-credential-value");
  assert.deepEqual(stored, { providerId: "openai", configured: true });
  assert.equal(await client.has("openai"), true);
  assert.deepEqual(await client.delete("openai"), { providerId: "openai", configured: false });
  assert.deepEqual(nativeCalls.map(call => call[0]), ["store", "has", "delete"]);
});

test("credential client rejects invalid provider IDs and key input", async () => {
  const client = createProviderCredentialClient({
    async storeAiProviderCredential() { return { stored: true }; },
    hasAiProviderCredential() { return { configured: false }; },
    deleteAiProviderCredential() { return { deleted: true }; }
  });
  await assert.rejects(client.store("../file", "sk-test-credential-value"), /identifier/);
  await assert.rejects(client.store("openai", "short"), /API key/);
  await assert.rejects(client.store("openai", "sk-test-key\nwith-line-break"), /API key/);
});
