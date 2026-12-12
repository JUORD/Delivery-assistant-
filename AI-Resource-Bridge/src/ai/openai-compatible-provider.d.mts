export interface AIProviderToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: unknown;
}
export interface AIProviderCompletion {
  readonly message?: string;
  readonly toolCalls: readonly AIProviderToolCall[];
  readonly rawAssistantMessage: Readonly<Record<string, unknown>>;
  readonly finishReason: string | null;
}
export function createOpenAICompatibleProvider(options: {
  nativeHttpClient: {
    executeOnce(request: {
      requestId: string; url: string; hostname: string; pinnedAddresses: readonly string[];
      method: "POST"; credentialAlias: string; bodyBase64: string;
      headers: Readonly<Record<string, string>>; timeoutMs: number; maxBytes: number;
      automaticRedirects: false;
    }): Promise<{ status: number; headers: Readonly<Record<string, string>>; body: Uint8Array }>;
    cancel(requestId: string): void;
  };
  guard: { validate(url: string): Promise<{ url: string; hostname: string; addresses: readonly string[] }> };
  endpoint?: string;
  credentialAlias?: string;
  model?: string;
  requestIdFactory?: () => string;
}): {
  complete(input: { messages: readonly unknown[]; tools?: readonly unknown[]; signal?: AbortSignal }): Promise<AIProviderCompletion>;
};
