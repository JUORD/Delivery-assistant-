import test from "node:test";
import assert from "node:assert/strict";
import { createSearchCoordinator } from "../src/search/search-coordinator.mjs";

const item = (id, pageUrl) => ({ id, sourceId: "s1", title: id, pageUrl, metadata: {}, evidence: [], discoveredAt: "2026-12-10T10:00:00.000Z" });

test("searches sources concurrently, merges results and enforces global result limit", async () => {
  let started = 0;
  const source = (id, items) => ({ id, async search() { started++; return items; } });
  const coordinator = createSearchCoordinator({ sources: [
    source("s1", [item("a", "https://example.org/a"), item("b", "https://example.org/b")]),
    source("s2", [item("c", "https://example.org/c")])
  ] });
  const result = await coordinator.search({ maxResults: 2 });
  assert.equal(started, 2);
  assert.equal(result.candidates.length, 2);
  assert.deepEqual(result.sourcesAttempted, ["s1", "s2"]);
});

test("deduplicates equivalent page URLs across sources", async () => {
  const coordinator = createSearchCoordinator({ sources: [
    { id: "s1", search: async () => [item("a", "https://example.org/item?utm_source=one")] },
    { id: "s2", search: async () => [item("b", "https://example.org/item#details")] }
  ] });
  const result = await coordinator.search({ maxResults: 10 });
  assert.equal(result.candidates.length, 1);
});

test("isolates a failed source and preserves successful results", async () => {
  const coordinator = createSearchCoordinator({ sources: [
    { id: "bad", search: async () => { throw new Error("secret internal detail"); } },
    { id: "good", search: async () => [item("ok", "https://example.org/ok")] }
  ] });
  const result = await coordinator.search({ maxResults: 10 });
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.errors, ["SOURCE_UNAVAILABLE"]);
  assert.equal(result.warnings.some(value => value.includes("secret internal detail")), false);
});

test("reports timeouts without blocking other sources", async () => {
  const coordinator = createSearchCoordinator({ timeoutMs: 100, sources: [
    { id: "slow", search: () => new Promise(() => {}) },
    { id: "fast", search: async () => [item("ok", "https://example.org/ok")] }
  ] });
  const result = await coordinator.search({ maxResults: 5 });
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.errors, ["SOURCE_TIMEOUT"]);
});

test("rejects duplicate source IDs and invalid limits", () => {
  assert.throws(() => createSearchCoordinator({ sources: [
    { id: "same", search() {} }, { id: "same", search() {} }
  ] }));
  const coordinator = createSearchCoordinator({ sources: [{ id: "s", search: async () => [] }] });
  assert.rejects(coordinator.search({ maxResults: 0 }), /Invalid/);
});
