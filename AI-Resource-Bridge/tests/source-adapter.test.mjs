import test from "node:test";
import assert from "node:assert/strict";
import { createResourceSourceAdapter } from "../src/search/source-adapter.mjs";

const request = { maxResults: 2 };
const candidate = {
  id: "asset-1",
  sourceId: "sample",
  title: "Sample model",
  pageUrl: "https://example.org/models/1",
  downloadUrl: "https://cdn.example.org/model.glb",
  format: "glb",
  metadata: { license: "CC0" },
  evidence: [],
  discoveredAt: "2026-12-10T10:00:00.000Z"
};

test("wraps a valid provider and returns immutable result collections", async () => {
  const source = createResourceSourceAdapter({
    id: "sample",
    displayName: "Sample Provider",
    search: async () => [candidate]
  });
  const results = await source.search(request);
  assert.equal(results.length, 1);
  assert.equal(results[0].sourceId, "sample");
  assert.equal(Object.isFrozen(results), true);
  assert.equal(Object.isFrozen(results[0].metadata), true);
});

test("rejects provider results with a mismatched source identity", async () => {
  const source = createResourceSourceAdapter({
    id: "sample",
    displayName: "Sample Provider",
    search: async () => [{ ...candidate, sourceId: "other" }]
  });
  await assert.rejects(source.search(request), /sourceId/);
});

test("rejects unsafe URL schemes and credential-bearing URLs", async () => {
  for (const pageUrl of ["javascript:alert(1)", "file:///etc/passwd", "https://user:pass@example.org/x"]) {
    const source = createResourceSourceAdapter({
      id: "sample",
      displayName: "Sample Provider",
      search: async () => [{ ...candidate, pageUrl }]
    });
    await assert.rejects(source.search(request), /pageUrl/);
  }
});

test("rejects result overflow and malformed provider output", async () => {
  const overflow = createResourceSourceAdapter({
    id: "sample", displayName: "Sample", search: async () => [candidate, candidate, candidate]
  });
  await assert.rejects(overflow.search(request), /more results/);
  const malformed = createResourceSourceAdapter({
    id: "sample", displayName: "Sample", search: async () => ({ items: [] })
  });
  await assert.rejects(malformed.search(request), /array/);
});

test("inspection is scoped to the owning source", async () => {
  const source = createResourceSourceAdapter({
    id: "sample",
    displayName: "Sample Provider",
    search: async () => [candidate],
    inspect: async item => ({ ...item, description: "Inspected" })
  });
  await assert.rejects(source.inspect({ ...candidate, sourceId: "forged" }), /does not belong/);
  const inspected = await source.inspect(candidate);
  assert.equal(inspected.description, "Inspected");
});

test("rejects invalid provider registration", () => {
  assert.throws(() => createResourceSourceAdapter({ id: "../x", displayName: "Bad", search() {} }));
  assert.throws(() => createResourceSourceAdapter({ id: "ok", displayName: "Missing search" }));
});
