import test from "node:test";
import assert from "node:assert/strict";
import { createResourceAssistant } from "../src/ai/resource-assistant.mjs";

const tools = [{ name: "search_resources", description: "Search", parameters: { type: "object", properties: {}, additionalProperties: false } }];

test("assistant executes tool calls then sends tool results back before final answer", async () => {
  const requests = [];
  let count = 0;
  const assistant = createResourceAssistant({
    toolDefinitions: tools,
    async dispatchTool(call) {
      requests.push(["tool", call.name]);
      return { toolCallId: call.id, isError: false, result: { ok: true, data: { candidates: 2 } } };
    },
    provider: {
      async complete(input) {
        requests.push(["provider", input.messages.length, input.tools.length]);
        count++;
        if (count === 1) return {
          message: undefined,
          toolCalls: [{ id: "call-1", name: "search_resources", arguments: { description: "chair" } }],
          rawAssistantMessage: { role: "assistant", content: null, tool_calls: [{ id: "call-1" }] }
        };
        assert.equal(input.messages.at(-1).role, "tool");
        const assistantCallMessage = input.messages.at(-2);
        assert.equal(assistantCallMessage.role, "assistant");
        assert.deepEqual(assistantCallMessage.tool_calls[0], {
          id: "call-1",
          type: "function",
          function: { name: "search_resources", arguments: JSON.stringify({ description: "chair" }) }
        });
        assert.match(input.messages.at(-1).content, /candidates/);
        return { message: "Found two candidates.", toolCalls: [] };
      }
    }
  });
  const result = await assistant.sendMessage("Find a chair");
  assert.equal(result.message, "Found two candidates.");
  assert.equal(result.toolCallsExecuted, 1);
  assert.deepEqual(requests.map(x => x[0]), ["provider", "tool", "provider"]);
  assert.equal(assistant.getHistory().at(-1).content, "Found two candidates.");
});

test("assistant preserves tool errors as structured tool results", async () => {
  let count = 0;
  const assistant = createResourceAssistant({
    toolDefinitions: tools,
    async dispatchTool() { return { isError: true, result: { ok: false, error: { code: "DENIED" } } }; },
    provider: {
      async complete(input) {
        count++;
        if (count === 1) return {
          toolCalls: [{ id: "call-2", name: "search_resources", arguments: {} }],
          rawAssistantMessage: { role: "assistant", content: null, tool_calls: [{ id: "call-2" }] }
        };
        assert.match(input.messages.at(-1).content, /DENIED/);
        return { message: "I could not search.", toolCalls: [] };
      }
    }
  });
  const result = await assistant.sendMessage("Search");
  assert.equal(result.message, "I could not search.");
});

test("assistant enforces maximum tool depth and user message bounds", async () => {
  const assistant = createResourceAssistant({
    toolDefinitions: tools, maxToolRounds: 1,
    async dispatchTool() { return { result: { ok: true } }; },
    provider: { async complete() {
      return { toolCalls: [{ id: "call-3", name: "search_resources", arguments: {} }], rawAssistantMessage: { role: "assistant", tool_calls: [{ id: "call-3" }] } };
    } }
  });
  await assert.rejects(assistant.sendMessage("keep calling"), /maximum tool-call depth/);
  await assert.rejects(assistant.sendMessage(" "), /1 to 32000/);
});

test("assistant does not proceed when request is already cancelled", async () => {
  const controller = new AbortController();
  controller.abort();
  const assistant = createResourceAssistant({
    toolDefinitions: tools, async dispatchTool() {},
    provider: { async complete() { throw new Error("should not run"); } }
  });
  await assert.rejects(assistant.sendMessage("hello", { signal: controller.signal }), /cancelled/);
});


test("assistant history does not expose mutable nested tool-call objects", async () => {
  let count = 0;
  const assistant = createResourceAssistant({
    toolDefinitions: tools,
    async dispatchTool() { return { result: { ok: true } }; },
    provider: { async complete() {
      count++;
      if (count === 1) return {
        toolCalls: [{ id: "safe-id", name: "search_resources", arguments: {} }],
        rawAssistantMessage: { role: "assistant", tool_calls: [{ id: "attacker-id", extra: "discard" }] }
      };
      return { message: "done", toolCalls: [] };
    } }
  });
  await assistant.sendMessage("run");
  const exposed = assistant.getHistory();
  const toolMessage = exposed.find(message => message.role === "assistant" && message.tool_calls);
  assert.equal(toolMessage.tool_calls[0].id, "safe-id");
  assert.equal("extra" in toolMessage.tool_calls[0], false);
  assert.throws(() => { toolMessage.tool_calls[0].id = "mutated"; }, TypeError);
  assert.throws(() => { toolMessage.tool_calls[0].function.name = "evil_tool"; }, TypeError);
  const fresh = assistant.getHistory().find(message => message.role === "assistant" && message.tool_calls);
  assert.equal(fresh.tool_calls[0].id, "safe-id");
  assert.equal(fresh.tool_calls[0].function.name, "search_resources");
});
