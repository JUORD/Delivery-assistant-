import test from "node:test";
import assert from "node:assert/strict";
import { createDownloadApprovalGate } from "../src/security/download-approval-gate.mjs";
import { createToolDispatcher } from "../src/dispatcher/tool-dispatcher.mjs";

const binding = {
  candidateId: "candidate-7",
  inspectedUrl: "https://cdn.example/asset.glb",
  expectedExtension: "glb",
  maxBytes: 2 * 1024 * 1024
};

function createHarness() {
  let sequence = 0;
  const gate = createDownloadApprovalGate({
    tokenFactory: () => `trusted-token-${String(++sequence).padStart(32, "0")}`
  });
  let downloads = 0;
  const dispatch = createToolDispatcher({
    handlers: {
      async download_resource(input) {
        downloads += 1;
        return { candidateId: input.candidateId };
      }
    },
    authorizeDownload: ({ candidateId, context }) => {
      if (candidateId !== context.approvalBinding?.candidateId) return false;
      return gate.consume({
        token: context.approvalToken,
        ...context.approvalBinding
      });
    }
  });
  return { gate, dispatch, downloads: () => downloads };
}

test("download dispatcher requires a one-time approval issued outside model arguments", async () => {
  const h = createHarness();
  const modelAttempt = await h.dispatch({ id: "call-model", name: "download_resource", arguments: { candidateId: binding.candidateId, confirmed: true } }, {});
  assert.equal(modelAttempt.result.error.code, "INVALID_ARGUMENTS");
  assert.equal(h.downloads(), 0);

  const call = { id: "call-1", name: "download_resource", arguments: { candidateId: binding.candidateId } };
  const denied = await h.dispatch(call, {});
  assert.equal(denied.isError, true);
  assert.equal(denied.result.error.code, "USER_CONFIRMATION_REQUIRED");
  assert.equal(h.downloads(), 0);

  const approval = h.gate.issue(binding);
  const context = { approvalToken: approval.token, approvalBinding: binding };
  const allowed = await h.dispatch(call, context);
  assert.equal(allowed.isError, false);
  assert.equal(h.downloads(), 1);

  const replay = await h.dispatch(call, context);
  assert.equal(replay.isError, true);
  assert.equal(h.downloads(), 1);
});

test("dispatcher refuses approval context bound to a different candidate", async () => {
  const h = createHarness();
  const approval = h.gate.issue(binding);
  const result = await h.dispatch(
    { id: "call-2", name: "download_resource", arguments: { candidateId: "candidate-other" } },
    { approvalToken: approval.token, approvalBinding: binding }
  );
  assert.equal(result.isError, true);
  assert.equal(h.downloads(), 0);
});
