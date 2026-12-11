import test from "node:test";
import assert from "node:assert/strict";
import { createLocalResourceDownloadService } from "../src/storage/local-resource-download-service.mjs";

const binding = Object.freeze({
  candidateId: "candidate-42",
  inspectedUrl: "https://cdn.example/assets/model.glb",
  expectedExtension: "glb",
  maxBytes: 1024 * 1024
});
const metadata = Object.freeze({ sourceId: "demo-catalog", displayName: "Test Model" });
const temporary = Object.freeze({
  candidateId: binding.candidateId,
  inspectedUrl: binding.inspectedUrl,
  tempFileToken: "resource-test-token.part",
  byteCount: 128,
  sha256: "a".repeat(64),
  contentType: "model/gltf-binary",
  validatedExtension: "glb"
});

function harness({ failPromotion = false, failMarkAvailable = false } = {}) {
  const events = [];
  const transitions = [];
  const calls = [];
  let idCount = 0;
  const repository = {
    async createOperation(input) { events.push("create"); calls.push(["create", input]); },
    async transitionOperation(input) {
      events.push("transition:" + input.to);
      transitions.push(input);
    },
    async prepareCommit(input) { events.push("prepareCommit"); calls.push(["prepareCommit", input]); },
    async markAvailable(input) {
      events.push("markAvailable");
      if (failMarkAvailable) throw new Error("simulated sqlite failure after rename");
      calls.push(["markAvailable", input]);
    }
  };
  const executor = {
    async approveAndDownload(input, hooks) {
      events.push("approval-consumed");
      await hooks.onApprovalConsumed(1234);
      events.push("native-download-complete");
      return temporary;
    }
  };
  const storageClient = {
    async promoteTempFile(input) {
      events.push("promote");
      calls.push(["promote", input]);
      if (failPromotion) throw new Error("simulated atomic rename failure");
      return {
        localResourceId: input.localResourceId,
        relativePath: `resources/${input.localResourceId}.glb`,
        byteCount: input.expectedByteCount,
        sha256: input.expectedSha256
      };
    }
  };
  const cleaned = [];
  const service = createLocalResourceDownloadService({
    repository, executor, storageClient,
    cleanupTempFile: async token => { cleaned.push(token); },
    idFactory: kind => {
      idCount += 1;
      return kind === "operation"
        ? "op-" + String(idCount).padStart(16, "0")
        : "local-" + String(idCount).padStart(16, "0");
    }
  });
  return { service, events, transitions, calls, cleaned };
}

test("runs approval, streaming, verification, atomic promotion, then AVAILABLE in strict order", async () => {
  const h = harness();
  const result = await h.service.download(binding, metadata);
  assert.deepEqual(h.events, [
    "create", "approval-consumed", "transition:DOWNLOADING",
    "native-download-complete", "transition:VERIFYING", "prepareCommit",
    "promote", "markAvailable"
  ]);
  assert.equal(result.state, "AVAILABLE");
  assert.equal(result.localResourceId, "local-0000000000000002");
  assert.equal(h.transitions[0].approvalConsumedAt, 1234);
  assert.equal(h.transitions[0].from, "AWAITING_APPROVAL");
  assert.equal(h.calls.find(call => call[0] === "prepareCommit")[1].stagingFileToken, temporary.tempFileToken);
});

test("fails closed and cleans staging when verification or promotion preparation fails", async () => {
  const h = harness();
  h.service = createLocalResourceDownloadService({
    repository: {
      async createOperation() {},
      async transitionOperation(input) { h.transitions.push(input); },
      async prepareCommit() { throw new Error("invalid provenance"); },
      async markAvailable() {}
    },
    executor: {
      async approveAndDownload(input, hooks) {
        await hooks.onApprovalConsumed(1234);
        return temporary;
      }
    },
    storageClient: { async promoteTempFile() { throw new Error("must not run"); } },
    cleanupTempFile: async token => h.cleaned.push(token),
    idFactory: kind => kind === "operation"
      ? "op-0000000000000001" : "local-0000000000000002"
  });
  await assert.rejects(h.service.download(binding, metadata), /invalid provenance/);
  assert.equal(h.cleaned.at(-1), temporary.tempFileToken);
  assert.equal(h.transitions.at(-1).to, "FAILED");
});

test("retains COMMITTING metadata and staging token when promotion fails for startup recovery", async () => {
  const h = harness({ failPromotion: true });
  await assert.rejects(h.service.download(binding, metadata), /atomic rename failure/);
  assert.equal(h.events.at(-1), "promote");
  assert.equal(h.transitions.at(-1).to, "VERIFYING");
  assert.equal(h.cleaned.length, 0);
});

test("does not delete a promoted file when the AVAILABLE database transaction fails", async () => {
  const h = harness({ failMarkAvailable: true });
  await assert.rejects(h.service.download(binding, metadata), /sqlite failure after rename/);
  assert.equal(h.events.at(-1), "markAvailable");
  assert.equal(h.cleaned.length, 0);
});

test("rejects unsafe inspected metadata before creating an operation", async () => {
  const h = harness();
  await assert.rejects(h.service.download(binding, { ...metadata, displayName: "" }), /metadata is invalid/);
  assert.deepEqual(h.events, []);
});
