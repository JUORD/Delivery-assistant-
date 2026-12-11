export interface ResourceAssistantToolEvent { readonly name: string; readonly isError: boolean; }
export interface ResourceAssistant {
  getHistory(): readonly Readonly<Record<string, unknown>>[];
  reset(): void;
  sendMessage(userText: string, options?: {
    signal?: AbortSignal;
    onToolEvent?: (event: ResourceAssistantToolEvent) => void;
  }): Promise<{
    message: string;
    toolCallsExecuted: number;
    history: readonly Readonly<Record<string, unknown>>[];
  }>;
}
export function createResourceAssistant(options: {
  provider: { complete(input: { messages: readonly unknown[]; tools?: readonly unknown[]; signal?: AbortSignal }): Promise<{
    message?: string;
    toolCalls: readonly { id: string; name: string; arguments: unknown }[];
    rawAssistantMessage?: Readonly<Record<string, unknown>>;
  }> };
  dispatchTool: (call: { id: string; name: string; arguments: unknown }, context?: { signal?: AbortSignal }) => Promise<unknown>;
  toolDefinitions: readonly { name: string; description: string; parameters: Readonly<Record<string, unknown>> }[];
  systemPrompt?: string;
  maxToolRounds?: number;
}): ResourceAssistant;
export const RESOURCE_ASSISTANT_LIMITS: Readonly<{
  maxHistoryMessages: number; maxToolRounds: number;
  maxToolCallsPerTurn: number; maxToolResultChars: number;
}>;
