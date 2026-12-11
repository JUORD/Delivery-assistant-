export interface ResourceToolDefinition {
  readonly name: "search_resources" | "inspect_resource" | "download_resource" | "get_local_resource" | "read_local_resource" | "release_local_resource";
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}
export const RESOURCE_TOOL_DEFINITIONS: readonly ResourceToolDefinition[];
