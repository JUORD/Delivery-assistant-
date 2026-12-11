const object = (properties, required) => Object.freeze({
  type: "object",
  properties: Object.freeze(properties),
  required: Object.freeze(required),
  additionalProperties: false
});

export const RESOURCE_TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({
    name: "search_resources",
    description: "Search approved resource providers for resources matching the request. Returns metadata only; direct download URLs remain private to the app.",
    parameters: object({
      resourceType: { type: "string", enum: ["3d_model", "image", "audio", "video", "document", "dataset", "software", "other"] },
      description: { type: "string", minLength: 1, maxLength: 2000 },
      requirements: {
        type: "array", maxItems: 50,
        items: object({
          key: { type: "string", minLength: 1, maxLength: 100 },
          value: { anyOf: [{ type: "string", maxLength: 500 }, { type: "number" }, { type: "boolean" }] },
          status: { type: "string", enum: ["required", "preferred"] }
        }, ["key", "value", "status"])
      },
      preferredFormats: { type: "array", maxItems: 30, items: { type: "string", minLength: 1, maxLength: 100 } },
      preferredSources: { type: "array", maxItems: 30, items: { type: "string", minLength: 1, maxLength: 100 } },
      verificationLevel: { type: "string", enum: ["quick", "medium", "deep"] },
      maxResults: { type: "integer", minimum: 1, maximum: 30 }
    }, ["resourceType", "description", "requirements", "verificationLevel", "maxResults"])
  }),
  Object.freeze({
    name: "inspect_resource",
    description: "Inspect a candidate returned by the most recent search. Inspection is required before any download.",
    parameters: object({ candidateId: { type: "string", minLength: 1, maxLength: 128 } }, ["candidateId"])
  }),
  Object.freeze({
    name: "download_resource",
    description: "Request a download for an inspected candidate. The app must obtain separate explicit user confirmation; model arguments cannot approve it.",
    parameters: object({ candidateId: { type: "string", minLength: 1, maxLength: 128 } }, ["candidateId"])
  }),
  Object.freeze({
    name: "get_local_resource",
    description: "Verify a saved local resource and create a short-lived read-only opaque handle. Never returns a filesystem path.",
    parameters: object({ localResourceId: { type: "string", minLength: 1, maxLength: 128 } }, ["localResourceId"])
  }),
  Object.freeze({
    name: "read_local_resource",
    description: "Read the next sequential chunk from a live local resource handle. Use the exact next offset and request no more than 65536 bytes. Data is Base64. Continue until eof is true.",
    parameters: object({
      handleId: { type: "string", pattern: "^handle-[A-Za-z0-9_-]{16,64}$" },
      offset: { type: "integer", minimum: 0 },
      maxBytes: { type: "integer", minimum: 1, maximum: 65536 }
    }, ["handleId", "offset"])
  }),
  Object.freeze({
    name: "release_local_resource",
    description: "Revoke a local resource handle immediately when reading is complete or no longer needed.",
    parameters: object({ handleId: { type: "string", pattern: "^handle-[A-Za-z0-9_-]{16,64}$" } }, ["handleId"])
  })
]);
