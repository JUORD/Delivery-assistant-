import { Platform } from "react-native";
import { createSafeUrlGuard } from "./safe-url.mjs";
import { createSecureHttpTransport } from "./secure-http-transport.mjs";

/**
 * Creates the Android-only, DNS-pinned HTTPS client.
 *
 * The Expo native module is dynamically imported only after the platform check,
 * so iOS and web bundles do not evaluate requireNativeModule("SecureHttpTransport").
 */
export async function createAndroidSecureHttpTransport() {
  if (Platform.OS !== "android") {
    throw new Error("The secure native HTTP transport is available on Android only.");
  }

  const { nativeHttpClient } = await import("../../modules/secure-http-transport");
  const guard = createSafeUrlGuard({
    resolveHost: hostname => nativeHttpClient.resolveHost(hostname)
  });

  return createSecureHttpTransport({
    guard,
    nativeClient: nativeHttpClient
  });
}
