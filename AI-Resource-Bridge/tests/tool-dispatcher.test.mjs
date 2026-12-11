import test from "node:test";
import assert from "node:assert/strict";
import { createToolDispatcher } from "../src/dispatcher/tool-dispatcher.mjs";

const validSearch = {
  resourceType: "3d_model",
  description: "Low-poly vehicle model",
  requirements: [],
  verificationLevel: "quick",
  maxResults: 5
};

test("dispatches only after validating arguments", async () => {
  let called = 0;
  const dispatch = createToolDispatcher({ handlers: { search_resources: async input => { called++; return { count: input.maxResults }; } } });
  const result = await dispatch({ id: "call-1", name: "search_resources", arguments: validSearch });
  assert.equal(result.isError, false);
  assert.deepEqual(result.result, { ok: true, data: { count: 5 } });
  assert.equal(called, 1);
});

test("invalid arguments never reach the handler", async () => {
  let called = false;
  const dispatch = createToolDispatcher({ handlers: { search_resources: async () => { called = true; } } });
  const result = await dispatch({ id: "call-2", name: "search_resources", arguments: { ...validSearch, maxResults: 1000 } });
  assert.equal(result.result.error.code, "INVALID_ARGUMENTS");
  assert.equal(called, false);
});

test("unknown tools and missing handlers fail closed", async () => {
  const dispatch = createToolDispatcher();
  const unknown = await dispatch({ id: "call-3", name: "delete_everything", arguments: {} });
  const missing = await dispatch({ id: "call-4", name: "inspect_resource", arguments: { candidateId: "candidate-1" } });
  assert.equal(unknown.result.error.code, "UNKNOWN_TOOL");
  assert.equal(missing.result.error.code, "TOOL_UNAVAILABLE");
});

test("download requires trusted confirmation, not a model argument", async () => {
  let called = false;
  let promptCount = 0;
  const dispatch = createToolDispatcher({
    handlers: { download_resource: async () => { called = true; return "stored"; } },
    authorizeDownload: async ({ candidateId }) => { promptCount++; assert.equal(candidateId, "candidate-1"); return true; }
  });
  const attemptedByModel = await dispatch({ id: "call-5", name: "download_resource", arguments: { candidateId: "candidate-1", confirmed: true } });
  assert.equal(attemptedByModel.result.error.code, "INVALID_ARGUMENTS");
  assert.equal(called, false);
  const accepted = await dispatch({ id: "call-6", name: "download_resource", arguments: { candidateId: "candidate-1" } });
  assert.equal(accepted.result.ok, true);
  assert.equal(promptCount, 1);
  assert.equal(called, true);
});

test("download is denied when trusted confirmation is absent or rejected", async () => {
  const noPrompt = createToolDispatcher({ handlers: { download_resource: async () => "no" } });
  const denied = await noPrompt({ id: "call-7", name: "download_resource", arguments: { candidateId: "candidate-1" } });
  assert.equal(denied.result.error.code, "CONFIRMATION_UNAVAILABLE");
  const rejectPrompt = createToolDispatcher({
    handlers: { download_resource: async () => "no" },
    authorizeDownload: async () => false
  });
  const rejected = await rejectPrompt({ id: "call-8", name: "download_resource", arguments: { candidateId: "candidate-1" } });
  assert.equal(rejected.result.error.code, "USER_CONFIRMATION_REQUIRED");
});

test("handler exceptions are sanitized and do not leak internals", async () => {
  const dispatch = createToolDispatcher({ handlers: { inspect_resource: async () => { throw new Error("secret token"); } } });
  const result = await dispatch({ id: "call-9", name: "inspect_resource", arguments: { candidateId: "candidate-1" } });
  assert.equal(result.result.error.code, "TOOL_EXECUTION_FAILED");
  assert.equal(JSON.stringify(result).includes("secret token"), false);
});

test("invalid handler registration is rejected immediately", () => {
  assert.throws(() => createToolDispatcher({ handlers: { arbitrary: () => null } }));
  assert.throws(() => createToolDispatcher({ handlers: { inspect_resource: "not-a-function" } }));
});

test("dispatcher exposes read and release tools only after runtime validation", async () => {
  const calls = [];
  const dispatch = createToolDispatcher({
    handlers: {
      read_local_resource: async input => { calls.push(["read", input.offset]); return { byteCount: 1 }; },
      release_local_resource: async input => { calls.push(["release", input.handleId]); return { released: true }; }
    }
  });
  const invalid = await dispatch({
    id: "call-10", name: "read_local_resource",
    arguments: { handleId: "handle-abcdefghijklmnop", offset: -1 }
  });
  assert.equal(invalid.result.error.code, "INVALID_ARGUMENTS");
  assert.equal(calls.length, 0);
  const read = await dispatch({
    id: "call-11", name: "read_local_resource",
    arguments: { handleId: "handle-abcdefghijklmnop", offset: 0, maxBytes: 32 }
  });
  assert.equal(read.result.ok, true);
  const release = await dispatch({
    id: "call-12", name: "release_local_resource",
    arguments: { handleId: "handle-abcdefghijklmnop" }
  });
  assert.equal(release.result.ok, true);
  assert.deepEqual(calls.map(call => call[0]), ["read", "release"]);
});
