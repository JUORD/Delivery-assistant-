export type ToolName = "search_resources" | "inspect_resource" | "download_resource" | "get_local_resource";
export interface ValidationIssue { path: string; message: string }
export type SafeParseResult<T> = { success: true; data: T } | { success: false; issues: ValidationIssue[] };
export function safeParseToolInput<T = unknown>(toolName: ToolName, input: unknown): SafeParseResult<T>;
export function parseToolInput<T = unknown>(toolName: ToolName, input: unknown): T;
