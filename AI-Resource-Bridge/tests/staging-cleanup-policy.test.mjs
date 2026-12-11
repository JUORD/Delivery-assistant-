import test from "node:test";
import assert from "node:assert/strict";
import { createStagingCleanupPlan } from "../src/storage/staging-cleanup-policy.mjs";

const now = 50 * 24 * 60 * 60 * 1000;
const stale = token => ({
  token, kind: "staging-file", isRegularFile: true,
  modifiedAt: now - 10 * 24 * 60 * 60 * 1000
});

test("selects only old regular staging files and never committed resources", () => {
  const plan = createStagingCleanupPlan({
    now,
    entries: [
      stale("resource-oldfile.part"),
      { ...stale("resource-committed.part"), kind: "committed-resource" },
      { ...stale("resource-directory.part"), isRegularFile: false },
      { ...stale("resource-recent.part"), modifiedAt: now - 1000 },
      { token: "../resources/important.glb", kind: "staging-file", isRegularFile: true, modifiedAt: 0 }
    ]
  });
  assert.deepEqual(plan.candidates.map(item => item.token), ["resource-oldfile.part"]);
});

test("protects tokens belonging to in-flight or recoverable operations", () => {
  const plan = createStagingCleanupPlan({
    now,
    protectedTokens: ["resource-protected.part"],
    entries: [stale("resource-protected.part"), stale("resource-expired.part")]
  });
  assert.deepEqual(plan.candidates.map(item => item.token), ["resource-expired.part"]);
});

test("bounds each cleanup batch and reports remaining eligible entries", () => {
  const entries = Array.from({ length: 10 }, (_, i) => stale(`resource-stale${String(i).padStart(3, "0")}.part`));
  const plan = createStagingCleanupPlan({ now, entries, maxItems: 3 });
  assert.equal(plan.candidates.length, 3);
  assert.equal(plan.skippedEligible, 7);
  assert.equal(plan.candidates[0].token, "resource-stale000.part");
});

test("sorts oldest first with deterministic token tie breaking", () => {
  const a = stale("resource-zzzz.part");
  const b = { ...stale("resource-aaaa.part"), modifiedAt: a.modifiedAt };
  const plan = createStagingCleanupPlan({ now, entries: [a, b] });
  assert.deepEqual(plan.candidates.map(item => item.token), ["resource-aaaa.part", "resource-zzzz.part"]);
});

test("rejects unsafe policy limits and invalid protected tokens", () => {
  assert.throws(() => createStagingCleanupPlan({ entries: [], maxItems: 1000 }), /batch limit/);
  assert.throws(() => createStagingCleanupPlan({ entries: [], maxAgeMs: 1 }), /retention window/);
  assert.throws(() => createStagingCleanupPlan({ entries: [], protectedTokens: ["../escape"] }), /Protected/);
});
