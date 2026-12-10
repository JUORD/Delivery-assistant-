import { safeParseToolInput } from "../validation/schemas.mjs";

const TOOL_NAMES = new Set([
  "search_resources",
  "inspect_resource",
  "download_resource",
  "get_local_resource"
]);

function failure(toolCallId, code, message, details) {
  return {
    toolCallId,
    isError: true,
    result: { ok: false, error: { code, message, ...(details ? { details } : {}) } }
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Creates a fail-closed dispatcher. Download authorization must come from a
 * trusted app/UI callback; it is never accepted from model-supplied arguments.
 */
export function createToolDispatcher({ handlers, authorizeDownload } = {}) {
  const registry = new Map();
  if (handlers !== undefined) {
    if (!isRecord(handlers)) throw new TypeError("handlers must be an object.");
    for (const [name, handler] of Object.entries(handlers)) {
      if (!TOOL_NAMES.has(name)) throw new TypeError(`Unsupported handler: ${name}`);
      if (typeof handler !== "function") throw new TypeError(`Handler for ${name} must be a function.`);
      registry.set(name, handler);
    }
  }

  return async function dispatch(toolCall, context = {}) {
    const toolCallId = isRecord(toolCall) && typeof toolCall.id === "string" ? toolCall.id : "invalid-call";
    if (!isRecord(toolCall) || typeof toolCall.id !== "string" || toolCall.id.length < 1 || toolCall.id.length > 128) {
      return failure(toolCallId, "INVALID_TOOL_CALL", "The tool call envelope is invalid.");
    }
    if (!TOOL_NAMES.has(toolCall.name)) {
      return failure(toolCallId, "UNKNOWN_TOOL", "The requested tool is not available.");
    }

    const parsed = safeParseToolInput(toolCall.name, toolCall.arguments);
    if (!parsed.success) {
      return failure(toolCallId, "INVALID_ARGUMENTS", "Tool arguments failed validation.", parsed.issues);
    }

    const handler = registry.get(toolCall.name);
    if (!handler) {
      return failure(toolCallId, "TOOL_UNAVAILABLE", "The requested tool has no registered implementation.");
    }

    if (toolCall.name === "download_resource") {
      if (typeof authorizeDownload !== "function") {
        return failure(toolCallId, "CONFIRMATION_UNAVAILABLE", "A trusted user-confirmation flow is not configured.");
      }
      let authorized = false;
      try {
        authorized = await authorizeDownload({ candidateId: parsed.data.candidateId, context });
      } catch {
        return failure(toolCallId, "CONFIRMATION_FAILED", "User confirmation could not be verified.");
      }
      if (authorized !== true) {
        return failure(toolCallId, "USER_CONFIRMATION_REQUIRED", "The user did not authorize this download.");
      }
    }

    try {
      const data = await handler(parsed.data, context);
      return { toolCallId, isError: false, result: { ok: true, data } };
    } catch {
      return failure(toolCallId, "TOOL_EXECUTION_FAILED", "The tool could not complete the request.");
    }
  };
}
