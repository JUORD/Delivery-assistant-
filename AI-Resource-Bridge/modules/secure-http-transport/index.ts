import { requireNativeModule } from "expo-modules-core";
import { createNativeApprovalTokenFactory, createNativeDnsResolver, createNativeFileDownloadClient, createNativeHttpClient, createNativeResourceStorageClient } from "../../src/security/native-http-client.mjs";
import type { ExpoSecureHttpModule } from "../../src/security/native-http-client.mjs";

/** Android-only native client. Call only after the module is linked in a dev/native build. */
const SecureHttpTransport = requireNativeModule<ExpoSecureHttpModule>("SecureHttpTransport");

export const nativeHttpClient = createNativeHttpClient(SecureHttpTransport);
export const nativeFileDownloadClient = createNativeFileDownloadClient(SecureHttpTransport);

export const nativeApprovalTokenFactory = createNativeApprovalTokenFactory(SecureHttpTransport);

export const nativeResourceStorageClient = createNativeResourceStorageClient(SecureHttpTransport);

export const nativeDnsResolver = createNativeDnsResolver(SecureHttpTransport);

import { createProviderCredentialClient } from "../../src/ai/provider-credential-client.mjs";

export const nativeProviderCredentialClient = createProviderCredentialClient(SecureHttpTransport);
