import test from "node:test";
import assert from "node:assert/strict";
import { createDownloadApprovalGate } from "../src/security/download-approval-gate.mjs";

const binding = Object.freeze({
  candidateId: "candidate-42",
  inspectedUrl: "https://assets.example/model.glb",
  expectedExtension: "glb",
  maxBytes: 5 * 1024 * 1024
});

function setup(options = {}) {
  let time = 1_000;
  let sequence = 0;
  const gate = createDownloadApprovalGate({
    tokenFactory: () => `secure-token-${String(++sequence).padStart(32, "0")}`,
    now: () => time,
    ...options
  });
  return { gate, advance: ms => { time += ms; } };
}

test("requires an injected secure token factory and validates configuration", () => {
  assert.throws(() => createDownloadApprovalGate(), /token factory/);
  const malformedFactory = createDownloadApprovalGate({ tokenFactory: () => "short" });
  assert.throws(() => malformedFactory.issue(binding), /generation failed/);
  assert.throws(() => createDownloadApprovalGate({ tokenFactory: () => "x".repeat(32), ttlMs: 999 }), /lifetime/);
});

test("issues a short-lived approval bound to the exact inspected resource", () => {
  const { gate } = setup();
  const approval = gate.issue(binding);
  assert.equal(approval.expiresAt, 61_000);
  assert.equal(gate.pendingCount, 1);
  assert.equal(gate.consume({ ...binding, token: approval.token }), true);
  assert.equal(gate.pendingCount, 0);
});

test("approval is one-time and replay is rejected", () => {
  const { gate } = setup();
  const approval = gate.issue(binding);
  const input = { ...binding, token: approval.token };
  assert.equal(gate.consume(input), true);
  assert.equal(gate.consume(input), false);
});

test("expired approvals are rejected and removed", () => {
  const { gate, advance } = setup();
  const approval = gate.issue(binding);
  advance(60_000);
  assert.equal(gate.consume({ ...binding, token: approval.token }), false);
  assert.equal(gate.pendingCount, 0);
});

test("candidate, URL, format and size mismatches consume and reject the token", () => {
  for (const changed of [
    { candidateId: "other-candidate" },
    { inspectedUrl: "https://attacker.example/model.glb" },
    { expectedExtension: "png" },
    { maxBytes: 50 * 1024 * 1024 }
  ]) {
    const { gate } = setup();
    const approval = gate.issue(binding);
    assert.equal(gate.consume({ ...binding, ...changed, token: approval.token }), false);
    assert.equal(gate.consume({ ...binding, token: approval.token }), false);
  }
});

test("rejects malformed bindings and unsupported formats", () => {
  const { gate } = setup();
  assert.throws(() => gate.issue({ ...binding, expectedExtension: "zip" }), /binding/);
  assert.throws(() => gate.issue({ ...binding, maxBytes: 0 }), /binding/);
  assert.throws(() => gate.issue({ ...binding, inspectedUrl: "" }), /binding/);
});

test("revocation and bounded pending approvals work", () => {
  const { gate } = setup({ maxPending: 1 });
  const approval = gate.issue(binding);
  assert.throws(() => gate.issue(binding), /Too many/);
  assert.equal(gate.revoke(approval.token), true);
  assert.equal(gate.revoke(approval.token), false);
  gate.issue(binding);
  assert.equal(gate.clear(), 1);
  assert.equal(gate.pendingCount, 0);
});

test("token factory collisions fail closed", () => {
  const token = "z".repeat(32);
  const gate = createDownloadApprovalGate({ tokenFactory: () => token });
  gate.issue(binding);
  assert.throws(() => gate.issue(binding), /generation failed/);
});
