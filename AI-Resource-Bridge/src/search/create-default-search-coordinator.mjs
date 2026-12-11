import { createSafeUrlGuard } from "../security/safe-url.mjs";
import { createSecureHttpTransport } from "../security/secure-http-transport.mjs";
import { createSearchCoordinator } from "./search-coordinator.mjs";
import { createWikimediaCommonsImageSource } from "./providers/wikimedia-commons-image-source.mjs";
import { createWikimediaImageInspector } from "./providers/wikimedia-image-inspector.mjs";

/**
 * Builds the initial real search stack. DNS is resolved natively, checked by
 * SafeUrlGuard, and pinned by the native one-hop HTTP client for each request.
 */
export function createDefaultSearchCoordinator({ nativeHttpClient, nativeDnsResolver } = {}) {
  if (!nativeHttpClient || typeof nativeHttpClient.executeOnce !== "function" ||
      typeof nativeHttpClient.cancel !== "function") {
    throw new TypeError("A native single-hop HTTP client is required.");
  }
  if (typeof nativeDnsResolver !== "function") {
    throw new TypeError("A native DNS resolver is required.");
  }
  const guard = createSafeUrlGuard({ resolveHost: nativeDnsResolver });
  const transport = createSecureHttpTransport({ guard, nativeClient: nativeHttpClient });
  const source = createWikimediaCommonsImageSource({ transport });
  return createSearchCoordinator({ sources: [source], timeoutMs: 15000, maxSources: 1 });
}


/** Creates the real Wikimedia inspector using the same pinned native network policy. */
export function createDefaultWikimediaImageInspector({ nativeHttpClient, nativeDnsResolver } = {}) {
  if (!nativeHttpClient || typeof nativeHttpClient.executeOnce !== "function" ||
      typeof nativeHttpClient.cancel !== "function") {
    throw new TypeError("A native single-hop HTTP client is required.");
  }
  if (typeof nativeDnsResolver !== "function") {
    throw new TypeError("A native DNS resolver is required.");
  }
  const guard = createSafeUrlGuard({ resolveHost: nativeDnsResolver });
  const transport = createSecureHttpTransport({ guard, nativeClient: nativeHttpClient });
  return createWikimediaImageInspector({ transport });
}
