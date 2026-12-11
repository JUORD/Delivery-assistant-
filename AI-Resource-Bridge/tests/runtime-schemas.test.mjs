import test from "node:test";
import assert from "node:assert/strict";
import { safeParseToolInput, parseToolInput } from "../src/validation/schemas.mjs";

const validSearch = {
  resourceType: "3d_model",
  description: "Low-poly vehicle model",
  requirements: [{ key: "format", value: "glb", status: "required" }],
  preferredFormats: ["glb", "gltf"],
  verificationLevel: "medium",
  maxResults: 10
};

test("accepts a valid resource search request", () => {
  assert.equal(safeParseToolInput("search_resources", validSearch).success, true);
});

test("rejects unknown resource types and excessive result counts", () => {
  const result = safeParseToolInput("search_resources", { ...validSearch, resourceType: "script", maxResults: 999 });
  assert.equal(result.success, false);
  assert.equal(result.issues.length, 2);
});

test("rejects malformed requirement values and unsafe oversized arrays", () => {
  const result = safeParseToolInput("search_resources", {
    ...validSearch,
    requirements: [{ key: "x", value: { injected: true }, status: "required" }],
    preferredSources: Array(31).fill("source")
  });
  assert.equal(result.success, false);
  assert.ok(result.issues.some(x => x.path === "requirements[0].value"));
  assert.ok(result.issues.some(x => x.path === "preferredSources"));
});

test("inspection and local lookup require stable IDs", () => {
  assert.equal(safeParseToolInput("inspect_resource", { candidateId: "candidate-1" }).success, true);
  assert.equal(safeParseToolInput("inspect_resource", { candidateId: "../private" }).success, false);
  assert.equal(safeParseToolInput("get_local_resource", { localResourceId: "local:1" }).success, true);
});

test("download accepts only a candidate ID; confirmation is not model-controlled", () => {
  assert.equal(safeParseToolInput("download_resource", { candidateId: "candidate-1" }).success, true);
  assert.equal(safeParseToolInput("download_resource", { candidateId: "candidate-1", confirmed: true }).success, false);
  assert.equal(safeParseToolInput("download_resource", { url: "https://example.com/file" }).success, false);
});

test("parseToolInput throws a structured validation error", () => {
  assert.throws(() => parseToolInput("search_resources", {}), error => {
    assert.equal(error instanceof TypeError, true);
    assert.ok(Array.isArray(error.issues));
    return true;
  });
});

test("local resource read validates opaque handle, offset and chunk bound", () => {
  const handle = "handle-abcdefghijklmnop";
  assert.equal(safeParseToolInput("read_local_resource", { handleId: handle, offset: 0 }).success, true);
  assert.equal(safeParseToolInput("read_local_resource", { handleId: handle, offset: 0, maxBytes: 64 * 1024 }).success, true);
  assert.equal(safeParseToolInput("read_local_resource", { handleId: handle, offset: -1 }).success, false);
  assert.equal(safeParseToolInput("read_local_resource", { handleId: handle, offset: 0, maxBytes: 64 * 1024 + 1 }).success, false);
  assert.equal(safeParseToolInput("read_local_resource", { handleId: "../private", offset: 0 }).success, false);
  assert.equal(safeParseToolInput("read_local_resource", { handleId: handle, offset: 0, path: "/private/file" }).success, false);
});

test("local resource release accepts only an opaque handle", () => {
  assert.equal(safeParseToolInput("release_local_resource", { handleId: "handle-abcdefghijklmnop" }).success, true);
  assert.equal(safeParseToolInput("release_local_resource", { handleId: "file:///private/file" }).success, false);
  assert.equal(safeParseToolInput("release_local_resource", { handleId: "handle-abcdefghijklmnop", force: true }).success, false);
});
