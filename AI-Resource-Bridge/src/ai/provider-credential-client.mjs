const PROVIDER_ID = /^[a-z][a-z0-9_-]{1,31}$/;
const API_KEY = /^[^\\r\\n\\u0000]{16,512}$/;

/** JS receives only credential-presence status; plaintext stays in Android Keystore-backed native transport. */
export function createProviderCredentialClient(nativeModule) {
  if (!nativeModule ||
      typeof nativeModule.storeAiProviderCredential !== "function" ||
      typeof nativeModule.hasAiProviderCredential !== "function" ||
      typeof nativeModule.deleteAiProviderCredential !== "function") {
    throw new TypeError("Native AI provider credential storage is unavailable.");
  }
  return Object.freeze({
    async store(providerId, apiKey) {
      if (typeof providerId !== "string" || !PROVIDER_ID.test(providerId)) throw new TypeError("Provider identifier is invalid.");
      if (typeof apiKey !== "string" || !API_KEY.test(apiKey)) throw new TypeError("Provider API key is invalid.");
      const result = await nativeModule.storeAiProviderCredential({ providerId, apiKey });
      if (result?.stored !== true) throw new Error("Provider credentials were not stored.");
      return Object.freeze({ providerId, configured: true });
    },
    async has(providerId) {
      if (typeof providerId !== "string" || !PROVIDER_ID.test(providerId)) throw new TypeError("Provider identifier is invalid.");
      const result = await nativeModule.hasAiProviderCredential(providerId);
      if (typeof result?.configured !== "boolean") throw new TypeError("Native credential status is invalid.");
      return result.configured;
    },
    async delete(providerId) {
      if (typeof providerId !== "string" || !PROVIDER_ID.test(providerId)) throw new TypeError("Provider identifier is invalid.");
      const result = await nativeModule.deleteAiProviderCredential(providerId);
      if (result?.deleted !== true) throw new Error("Provider credentials could not be deleted.");
      return Object.freeze({ providerId, configured: false });
    }
  });
}
