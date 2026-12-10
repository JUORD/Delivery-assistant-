const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function decodeBase64Bytes(value) {
  if (typeof value !== "string" || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new TypeError("Native response body encoding is invalid.");
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let index = 0; index < value.length; index += 4) {
    const a = BASE64.indexOf(value[index]);
    const b = BASE64.indexOf(value[index + 1]);
    const c = value[index + 2] === "=" ? 0 : BASE64.indexOf(value[index + 2]);
    const d = value[index + 3] === "=" ? 0 : BASE64.indexOf(value[index + 3]);
    const chunk = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < output.length) output[offset++] = (chunk >> 16) & 255;
    if (offset < output.length) output[offset++] = (chunk >> 8) & 255;
    if (offset < output.length) output[offset++] = chunk & 255;
  }
  return output;
}

/** Adapt the Expo module to the NativeSingleHopClient contract. */
export function createNativeHttpClient(nativeModule) {
  if (!nativeModule ||
      typeof nativeModule.resolvePublicAddresses !== "function" ||
      typeof nativeModule.executeOnce !== "function" ||
      typeof nativeModule.cancel !== "function") {
    throw new TypeError("The SecureHttpTransport native module is unavailable.");
  }
  return Object.freeze({
    async resolveHost(hostname) {
      if (typeof hostname !== "string" || hostname.length < 1 || hostname.length > 253) {
        throw new TypeError("DNS hostname is invalid.");
      }
      const addresses = await nativeModule.resolvePublicAddresses(hostname);
      if (!Array.isArray(addresses) || addresses.length < 1 || addresses.length > 16 ||
          !addresses.every(address => typeof address === "string" &&
            /^(?:0|[1-9]\\d{0,2})(?:\\.(?:0|[1-9]\\d{0,2})){3}$/.test(address))) {
        throw new TypeError("Native DNS module returned an invalid address set.");
      }
      return Object.freeze([...new Set(addresses)]);
    },
    async executeOnce(request) {
      if (!request || typeof request !== "object" ||
          !Array.isArray(request.pinnedAddresses) ||
          !request.headers || typeof request.headers !== "object" || Array.isArray(request.headers)) {
        throw new TypeError("Native HTTP request is invalid.");
      }
      const response = await nativeModule.executeOnce({
        ...request,
        pinnedAddresses: [...request.pinnedAddresses],
        headers: { ...request.headers }
      });
      if (!response || typeof response !== "object" ||
          !Number.isInteger(response.status) ||
          !response.headers || typeof response.headers !== "object" ||
          typeof response.bodyBase64 !== "string") {
        throw new TypeError("Native HTTP module returned an invalid response.");
      }
      return Object.freeze({
        status: response.status,
        headers: Object.freeze({ ...response.headers }),
        body: decodeBase64Bytes(response.bodyBase64)
      });
    },
    cancel(requestId) {
      nativeModule.cancel(requestId);
    }
  });
}
