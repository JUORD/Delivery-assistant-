import test from "node:test";
import assert from "node:assert/strict";
import { createDemoResourceSource } from "../src/search/providers/demo-source.mjs";
import { createSearchCoordinator } from "../src/search/search-coordinator.mjs";

test("runs an offline provider through adapter validation and coordinator merge", async () => {
  const source = createDemoResourceSource();
  const coordinator = createSearchCoordinator({ sources: [source] });
  const result = await coordinator.search({
    resourceType: "3d_model",
    description: "low-poly cube",
    requirements: [],
    verificationLevel: "quick",
    maxResults: 10
  });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].id, "demo-cube-model");
  assert.equal(result.candidates[0].sourceId, "demo-catalog");
  assert.equal(result.candidates[0].format, "glb");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(Object.isFrozen(result.candidates[0]), true);
});

test("offline provider respects resource type and requested result limit", async () => {
  const coordinator = createSearchCoordinator({ sources: [createDemoResourceSource()] });
  const result = await coordinator.search({
    resourceType: "image",
    description: "",
    requirements: [],
    verificationLevel: "quick",
    maxResults: 1
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].id, "demo-texture-image");
});

test("coordinator forwards abort signals to providers on timeout", async () => {
  let receivedSignal;
  const coordinator = createSearchCoordinator({
    timeoutMs: 100,
    sources: [{
      id: "signal-check",
      search(_request, { signal }) {
        receivedSignal = signal;
        return new Promise(() => {});
      }
    }]
  });
  const result = await coordinator.search({ maxResults: 1 });
  assert.equal(result.errors[0], "SOURCE_TIMEOUT");
  assert.equal(receivedSignal.aborted, true);
});
