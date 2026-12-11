import test from "node:test";
import assert from "node:assert/strict";
import { RESOURCE_TOOL_DEFINITIONS } from "../src/ai/resource-tool-definitions.mjs";

test("exports all six resource tools in a provider-neutral schema", () => {
  assert.deepEqual(RESOURCE_TOOL_DEFINITIONS.map(tool => tool.name), [
    "search_resources", "inspect_resource", "download_resource",
    "get_local_resource", "read_local_resource", "release_local_resource"
  ]);
  for (const tool of RESOURCE_TOOL_DEFINITIONS) {
    assert.equal(tool.parameters.type, "object");
    assert.equal(tool.parameters.additionalProperties, false);
    assert.ok(Array.isArray(tool.parameters.required));
  }
});

test("download tool explicitly leaves authorization to trusted user confirmation", () => {
  const tool = RESOURCE_TOOL_DEFINITIONS.find(item => item.name === "download_resource");
  assert.match(tool.description, /explicit user confirmation/i);
  assert.match(tool.description, /cannot approve/i);
});

test("local chunk tool documents sequential bounded Base64 reads", () => {
  const tool = RESOURCE_TOOL_DEFINITIONS.find(item => item.name === "read_local_resource");
  assert.match(tool.description, /sequential/i);
  assert.match(tool.description, /65536 bytes/i);
  assert.equal(tool.parameters.properties.maxBytes.maximum, 65536);
  assert.deepEqual(tool.parameters.required, ["handleId", "offset"]);
});
