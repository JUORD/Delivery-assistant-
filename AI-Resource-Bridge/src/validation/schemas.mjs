const RESOURCE_TYPES = new Set(["3d_model", "image", "audio", "video", "document", "dataset", "software", "other"]);
const VERIFICATION_LEVELS = new Set(["quick", "medium", "deep"]);
const REQUIREMENT_STATUSES = new Set(["required", "preferred"]);
const MAX_RESULTS = 30;
const MAX_TEXT = 2000;
const MAX_CHUNK_BYTES = 64 * 1024;

function issue(path, message) { return { path, message }; }
function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function isNonEmptyString(value, max = MAX_TEXT) { return typeof value === "string" && value.trim().length > 0 && value.length <= max; }
function isSafeId(value) { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value); }
function rejectUnknownKeys(input, allowed) {
  return Object.keys(input).filter(key => !allowed.has(key)).map(key => issue(key, "Unexpected property."));
}

function validateResourceRequest(input) {
  const issues = [];
  if (!isRecord(input)) return [issue("$", "Expected an object.")];
  issues.push(...rejectUnknownKeys(input, new Set(["resourceType", "description", "requirements", "preferredFormats", "preferredSources", "verificationLevel", "maxResults"])));
  if (!RESOURCE_TYPES.has(input.resourceType)) issues.push(issue("resourceType", "Unsupported resource type."));
  if (!isNonEmptyString(input.description)) issues.push(issue("description", "Expected non-empty text up to 2000 characters."));
  if (!Array.isArray(input.requirements) || input.requirements.length > 50) {
    issues.push(issue("requirements", "Expected an array with at most 50 items."));
  } else {
    input.requirements.forEach((item, index) => {
      if (!isRecord(item)) { issues.push(issue(`requirements[${index}]`, "Expected an object.")); return; }
      issues.push(...rejectUnknownKeys(item, new Set(["key", "value", "status"])).map(x => issue(`requirements[${index}].${x.path}`, x.message)));
      if (!isNonEmptyString(item.key, 100)) issues.push(issue(`requirements[${index}].key`, "Expected a non-empty key up to 100 characters."));
      if (!(typeof item.value === "string" && item.value.length <= 500) && !(typeof item.value === "number" && Number.isFinite(item.value)) && typeof item.value !== "boolean") {
        issues.push(issue(`requirements[${index}].value`, "Expected a finite number, boolean, or string up to 500 characters."));
      }
      if (!REQUIREMENT_STATUSES.has(item.status)) issues.push(issue(`requirements[${index}].status`, "Expected required or preferred."));
    });
  }
  for (const key of ["preferredFormats", "preferredSources"]) {
    if (input[key] !== undefined && (!Array.isArray(input[key]) || input[key].length > 30 || !input[key].every(v => isNonEmptyString(v, 100)))) {
      issues.push(issue(key, "Expected at most 30 non-empty strings, each up to 100 characters."));
    }
  }
  if (!VERIFICATION_LEVELS.has(input.verificationLevel)) issues.push(issue("verificationLevel", "Expected quick, medium, or deep."));
  if (!Number.isInteger(input.maxResults) || input.maxResults < 1 || input.maxResults > MAX_RESULTS) issues.push(issue("maxResults", `Expected an integer from 1 to ${MAX_RESULTS}.`));
  return issues;
}

function validateToolInput(toolName, input) {
  if (toolName === "search_resources") return validateResourceRequest(input);
  if (!isRecord(input)) return [issue("$", "Expected an object.")];
  if (toolName === "inspect_resource" || toolName === "download_resource") {
    const issues = rejectUnknownKeys(input, new Set(["candidateId"]));
    if (!isSafeId(input.candidateId)) issues.push(issue("candidateId", "Expected a valid candidate ID."));
    return issues;
  }
  if (toolName === "get_local_resource") {
    const issues = rejectUnknownKeys(input, new Set(["localResourceId"]));
    if (!isSafeId(input.localResourceId)) issues.push(issue("localResourceId", "Expected a valid resource ID."));
    return issues;
  }
  if (toolName === "read_local_resource") {
    const issues = rejectUnknownKeys(input, new Set(["handleId", "offset", "maxBytes"]));
    if (typeof input.handleId !== "string" || !/^handle-[A-Za-z0-9_-]{16,64}$/.test(input.handleId)) issues.push(issue("handleId", "Expected a valid opaque resource handle."));
    if (!Number.isSafeInteger(input.offset) || input.offset < 0) issues.push(issue("offset", "Expected a non-negative safe integer offset."));
    if (input.maxBytes !== undefined && (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 1 || input.maxBytes > MAX_CHUNK_BYTES)) {
      issues.push(issue("maxBytes", `Expected an integer from 1 to ${MAX_CHUNK_BYTES}.`));
    }
    return issues;
  }
  if (toolName === "release_local_resource") {
    const issues = rejectUnknownKeys(input, new Set(["handleId"]));
    if (typeof input.handleId !== "string" || !/^handle-[A-Za-z0-9_-]{16,64}$/.test(input.handleId)) issues.push(issue("handleId", "Expected a valid opaque resource handle."));
    return issues;
  }
  return [issue("toolName", "Unknown tool name.")];
}

export function safeParseToolInput(toolName, input) {
  const issues = validateToolInput(toolName, input);
  return issues.length ? { success: false, issues } : { success: true, data: input };
}
export function parseToolInput(toolName, input) {
  const result = safeParseToolInput(toolName, input);
  if (!result.success) {
    const error = new TypeError(`Invalid input for ${toolName}: ${result.issues.map(x => `${x.path}: ${x.message}`).join("; ")}`);
    error.issues = result.issues;
    throw error;
  }
  return result.data;
}
