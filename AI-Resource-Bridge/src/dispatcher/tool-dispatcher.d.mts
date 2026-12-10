import type { ToolName } from "../ai/contracts";
export interface DispatchToolCall { id: string; name: ToolName | string; arguments: unknown }
export interface DispatchContext { [key: string]: unknown }
export interface ToolDispatcherOptions {
  handlers?: Partial<Record<ToolName, (input: any, context: DispatchContext) => unknown | Promise<unknown>>>;
  authorizeDownload?: (input: { candidateId: string; context: DispatchContext }) => boolean | Promise<boolean>;
}
export interface DispatchResult {
  toolCallId: string;
  isError: boolean;
  result: { ok: true; data: unknown } | { ok: false; error: { code: string; message: string; details?: unknown } };
}
export function createToolDispatcher(options?: ToolDispatcherOptions): (toolCall: DispatchToolCall, context?: DispatchContext) => Promise<DispatchResult>;
