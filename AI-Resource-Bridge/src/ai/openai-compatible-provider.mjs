const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_INPUT_CHARS = 128 * 1024;
const MAX_COMPLETION_TOKENS = 2048;
const REQUEST_TIMEOUT_MS = 30000;
const RESPONSE_LIMIT_BYTES = 2 * 1024 * 1024;
const PROVIDER_ID = /^[a-z][a-z0-9_-]{1,31}$/;
const MODEL_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function utf8Encode(value) {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(value);
  const encoded = unescape(encodeURIComponent(value));
  const output = new Uint8Array(encoded.length);
  for (let index = 0; index < encoded.length; index++) output[index] = encoded.charCodeAt(index);
  return output;
}
function utf8Decode(bytes) {
  if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return decodeURIComponent(binary.split("").map(char => "%" + char.charCodeAt(0).toString(16).padStart(2, "0")).join(""));
}
function encodeBase64(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1] : 0;
    const c = hasC ? bytes[index + 2] : 0;
    output += alphabet[a >> 2];
    output += alphabet[((a & 3) << 4) | (b >> 4)];
    output += hasB ? alphabet[((b & 15) << 2) | (c >> 6)] : "=";
    output += hasC ? alphabet[c & 63] : "=";
  }
  return output;
}
function parseJson(bytes) {
  let text;
  try { text = utf8Decode(bytes); }
  catch { throw new Error("AI provider returned invalid UTF-8."); }
  try { return JSON.parse(text); }
  catch { throw new Error("AI provider returned invalid JSON."); }
}
function safeToolCall(call) {
  if (!call || typeof call !== "object" ||
      typeof call.id !== "string" || call.id.length < 1 || call.id.length > 128 ||
      call.type !== "function" || !call.function || typeof call.function !== "object" ||
      typeof call.function.name !== "string" || call.function.name.length > 128 ||
      typeof call.function.arguments !== "string" || call.function.arguments.length > 65536) {
    throw new Error("AI provider returned an invalid tool call.");
  }
  let args;
  try { args = JSON.parse(call.function.arguments); }
  catch { throw new Error("AI provider returned malformed tool arguments."); }
  return Object.freeze({ id: call.id, name: call.function.name, arguments: args });
}

/**
 * OpenAI Chat Completions-compatible provider. All traffic uses the app's
 * DNS-pinned native HTTPS transport; native code injects the Keystore secret.
 * Redirects are deliberately rejected to prevent credential forwarding.
 */
export function createOpenAICompatibleProvider({
  nativeHttpClient, guard, endpoint = "https://api.openai.com/v1/chat/completions",
  credentialAlias = "openai", model = "gpt-4o-mini", requestIdFactory
} = {}) {
  if (!nativeHttpClient || typeof nativeHttpClient.executeOnce !== "function" ||
      typeof nativeHttpClient.cancel !== "function") throw new TypeError("A secure native HTTP client is required.");
  if (!guard || typeof guard.validate !== "function") throw new TypeError("A trusted safe URL guard is required.");
  if (typeof endpoint !== "string" || endpoint.length > 2048) throw new TypeError("AI endpoint is invalid.");
  if (typeof credentialAlias !== "string" || !PROVIDER_ID.test(credentialAlias)) throw new TypeError("Credential alias is invalid.");
  if (typeof model !== "string" || !MODEL_ID.test(model)) throw new TypeError("Model identifier is invalid.");
  let requestCounter = 0;
  const nextRequestId = requestIdFactory ?? (() => {
    requestCounter = (requestCounter % 999999999999) + 1;
    return "secure-http-" + requestCounter;
  });
  if (typeof nextRequestId !== "function") throw new TypeError("Request ID factory is invalid.");

  return Object.freeze({
    async complete({ messages, tools = [], signal } = {}) {
      if (signal?.aborted) throw new Error("AI request was cancelled.");
      if (!Array.isArray(messages) || messages.length < 1 || messages.length > 100) {
        throw new TypeError("AI conversation must contain between 1 and 100 messages.");
      }
      if (!Array.isArray(tools) || tools.length > 32) throw new TypeError("AI tool list is invalid.");
      const serializedMessages = JSON.stringify(messages);
      if (serializedMessages.length > MAX_INPUT_CHARS) {
        throw new RangeError("AI conversation exceeds the configured input limit.");
      }
      const body = JSON.stringify({
        model,
        messages,
        ...(tools.length ? { tools, tool_choice: "auto" } : {}),
        temperature: 0.2,
        max_completion_tokens: MAX_COMPLETION_TOKENS
      });
      const bodyBytes = utf8Encode(body);
      if (bodyBytes.length < 1 || bodyBytes.length > MAX_REQUEST_BYTES) {
        throw new RangeError("AI request exceeds the 1 MiB limit.");
      }
      const checked = await guard.validate(endpoint);
      if (signal?.aborted) throw new Error("AI request was cancelled.");
      const requestId = nextRequestId();
      if (typeof requestId !== "string" || !/^secure-http-[0-9]{1,12}$/.test(requestId)) {
        throw new TypeError("AI request identifier is invalid.");
      }
      const abort = () => nativeHttpClient.cancel(requestId);
      signal?.addEventListener?.("abort", abort, { once: true });
      if (signal?.aborted) {
        signal?.removeEventListener?.("abort", abort);
        throw new Error("AI request was cancelled.");
      }
      let response;
      try {
        response = await nativeHttpClient.executeOnce({
          requestId,
          url: checked.url,
          hostname: checked.hostname,
          pinnedAddresses: [...checked.addresses],
          method: "POST",
          credentialAlias,
          bodyBase64: encodeBase64(bodyBytes),
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json; charset=utf-8"
          },
          timeoutMs: REQUEST_TIMEOUT_MS,
          maxBytes: RESPONSE_LIMIT_BYTES,
          automaticRedirects: false
        });
      } finally {
        signal?.removeEventListener?.("abort", abort);
      }
      if (signal?.aborted) throw new Error("AI request was cancelled.");
      if (!response || !Number.isInteger(response.status) || !(response.body instanceof Uint8Array) ||
          response.body.byteLength > MAX_RESPONSE_BYTES) throw new Error("AI provider response is invalid.");
      if (response.status >= 300 && response.status < 400) {
        throw new Error("AI provider redirects are not accepted.");
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(response.status === 401 || response.status === 403
          ? "AI provider authentication failed. Check the saved API key."
          : response.status === 429
            ? "AI provider rate limit reached."
            : "AI provider request failed.");
      }
      const payload = parseJson(response.body);
      const choice = payload?.choices?.[0];
      const message = choice?.message;
      if (!message || typeof message !== "object" ||
          (message.content !== null && typeof message.content !== "string") ||
          (message.content && message.content.length > 32000) ||
          (message.tool_calls !== undefined && !Array.isArray(message.tool_calls))) {
        throw new Error("AI provider response shape is invalid.");
      }
      const toolCalls = (message.tool_calls ?? []).map(safeToolCall);
      if (toolCalls.length > 12) throw new Error("AI provider requested too many tool calls.");
      return Object.freeze({
        message: message.content ?? undefined,
        toolCalls: Object.freeze(toolCalls),
        rawAssistantMessage: Object.freeze({
          role: "assistant",
          ...(message.content === null ? {} : { content: message.content }),
          ...(message.tool_calls ? { tool_calls: message.tool_calls } : {})
        }),
        finishReason: choice.finish_reason ?? null
      });
    }
  });
}
