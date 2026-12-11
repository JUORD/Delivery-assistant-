export type ToolName =
  | "search_resources"
  | "inspect_resource"
  | "download_resource"
  | "get_local_resource"
  | "read_local_resource"
  | "release_local_resource";

export interface ToolCall { id: string; name: ToolName; arguments: unknown; }
export interface ToolResult { toolCallId: string; result: unknown; isError?: boolean; }
export interface AIResponse { message?: string; toolCalls: ToolCall[]; }
export interface AIProvider {
  sendMessage(input: {
    conversation: Array<{ role: "user" | "assistant"; content: string }>;
    availableTools: unknown[];
    model?: string;
  }): Promise<AIResponse>;
  submitToolResults(input: { conversationId?: string; results: ToolResult[] }): Promise<AIResponse>;
}
