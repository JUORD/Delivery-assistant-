/**
 * Policy orchestrator for a native, DNS-pinned HTTP transport.
 * Native code executes one hop, disables redirects, and pins the socket to
 * the supplied validated IP addresses. This module is not a JS fetcher.
 */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_BYTES = 50 * 1024 * 1024;
let nextNativeRequestId = 0;

function assertInteger(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(name + " must be an integer from " + min + " to " + max + ".");
  }
}
function normalizeHeaders(headers = {}) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) throw new TypeError("Request headers must be an object.");
  const output = {};
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (name !== "accept" && name !== "accept-language" && name !== "user-agent") throw new TypeError("Only Accept, Accept-Language, and User-Agent request headers are allowed.");
    if (typeof rawValue !== "string" || rawValue.length > 256 || /[\r\n]/.test(rawValue)) throw new TypeError("Request header value is invalid.");
    output[name] = rawValue;
  }
  return Object.freeze(output);
}
function validateDestination(destination) {
  if (!destination || typeof destination !== "object" || typeof destination.url !== "string" ||
      typeof destination.hostname !== "string" || !Array.isArray(destination.addresses) || destination.addresses.length === 0) {
    throw new TypeError("A validated SafeUrlGuard destination is required.");
  }
  const parsed = new URL(destination.url);
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== destination.hostname.toLowerCase()) {
    throw new TypeError("Validated destination URL and hostname do not match the HTTPS policy.");
  }
  if (destination.addresses.some(address => typeof address !== "string" || !address)) throw new TypeError("Invalid pinned address.");
  return Object.freeze({ url: parsed.toString(), hostname: destination.hostname.toLowerCase(),
    addresses: Object.freeze([...new Set(destination.addresses)]) });
}
function createAbortError() {
  const error = new Error("Request was aborted.");
  error.name = "AbortError";
  return error;
}
async function executeNativeWithCancellation(nativeClient, request, signal) {
  if (signal?.aborted) throw createAbortError();
  if (!signal) return nativeClient.executeOnce(request);

  let rejectAbort;
  let settled = false;
  const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => {
    if (settled) return;
    try { nativeClient.cancel(request.requestId); } catch { /* cancellation remains best-effort at the bridge boundary */ }
    rejectAbort(createAbortError());
  };
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();

  try {
    if (signal.aborted) return await abortPromise;
    return await Promise.race([nativeClient.executeOnce(request), abortPromise]);
  } finally {
    settled = true;
    signal.removeEventListener("abort", onAbort);
  }
}

/** Create a bounded request runner around an Android/native executeOnce client. */
export function createSecureHttpTransport({ guard, nativeClient } = {}) {
  if (!guard || typeof guard.validate !== "function") throw new TypeError("A SafeUrlGuard instance is required.");
  if (!nativeClient || typeof nativeClient.executeOnce !== "function" || typeof nativeClient.cancel !== "function") {
    throw new TypeError("A native single-hop HTTP client with executeOnce and cancel is required.");
  }
  return Object.freeze({
    async request(input, options = {}) {
      const method = options.method ?? "GET";
      if (method !== "GET" && method !== "HEAD") throw new TypeError("Only GET and HEAD requests are supported.");
      const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
      const timeoutMs = options.timeoutMs ?? 15000;
      const maxRedirects = options.maxRedirects ?? 3;
      assertInteger(maxBytes, "maxBytes", 1, MAX_BYTES);
      assertInteger(timeoutMs, "timeoutMs", 1000, 60000);
      assertInteger(maxRedirects, "maxRedirects", 0, 5);
      const headers = normalizeHeaders(options.headers);
      const signal = options.signal;
      const visited = new Set();
      let currentUrl = input;
      for (let hop = 0; ; hop += 1) {
        if (signal?.aborted) throw createAbortError();
        const destination = validateDestination(await guard.validate(currentUrl));
        if (visited.has(destination.url)) throw new TypeError("Redirect loop detected.");
        visited.add(destination.url);
        const requestId = "secure-http-" + (++nextNativeRequestId);
        const response = await executeNativeWithCancellation(nativeClient, Object.freeze({
          requestId,
          url: destination.url, hostname: destination.hostname, pinnedAddresses: destination.addresses,
          method, headers, timeoutMs, maxBytes, automaticRedirects: false
        }), signal);
        if (!response || !Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
          throw new TypeError("Native HTTP client returned an invalid response status.");
        }
        const responseHeaders = response.headers ?? {};
        if (!responseHeaders || typeof responseHeaders !== "object" || Array.isArray(responseHeaders)) {
          throw new TypeError("Native HTTP client returned invalid response headers.");
        }
        const body = response.body ?? new Uint8Array(0);
        if (!(body instanceof Uint8Array)) throw new TypeError("Native response body must be bytes.");
        if (body.byteLength > maxBytes) throw new RangeError("Response exceeded the configured byte limit.");
        if (REDIRECT_STATUSES.has(response.status)) {
          const location = responseHeaders.location ?? responseHeaders.Location;
          if (typeof location !== "string" || !location || location.length > 2048) throw new TypeError("Redirect response did not contain a valid Location header.");
          if (hop >= maxRedirects) throw new RangeError("Redirect limit exceeded.");
          currentUrl = new URL(location, destination.url).toString();
          continue;
        }
        return Object.freeze({ status: response.status, finalUrl: destination.url,
          headers: Object.freeze({ ...responseHeaders }), body, redirectsFollowed: hop });
      }
    }
  });
}
