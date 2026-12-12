export interface ProviderCredentialClient {
  store(providerId: string, apiKey: string): Promise<{ providerId: string; configured: true }>;
  has(providerId: string): Promise<boolean>;
  delete(providerId: string): Promise<{ providerId: string; configured: false }>;
}
export function createProviderCredentialClient(nativeModule: {
  storeAiProviderCredential(request: { providerId: string; apiKey: string }): Promise<{ stored: boolean }>;
  hasAiProviderCredential(providerId: string): { configured: boolean } | Promise<{ configured: boolean }>;
  deleteAiProviderCredential(providerId: string): { deleted: boolean } | Promise<{ deleted: boolean }>;
}): ProviderCredentialClient;
