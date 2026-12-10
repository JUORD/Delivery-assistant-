# Download File Validation

## Scope

The first native download validator accepts only three binary formats:

| Extension | Required HTTP media type | Signature checks |
|---|---|---|
| `.glb` | `model/gltf-binary` | glTF magic, version 2, exact total length, JSON chunk type/length, JSON object opening byte |
| `.png` | `image/png` | PNG 8-byte signature and IHDR chunk marker |
| `.jpg` / `.jpeg` | `image/jpeg` | JPEG SOI and EOI boundary markers |

The extension is an explicit field in the native request. It is not inferred from an untrusted response filename. The native layer checks the extension, declared HTTP media type, and bytes together before it returns a temporary-file token.

## Failure behavior

- Unknown extensions are rejected.
- Missing or mismatched Content-Type is rejected.
- Invalid/truncated signatures are rejected.
- GLB must declare version 2 and an exact file length; its first chunk must be a JSON chunk with a minimally valid JSON-object opening. A second optional BIN chunk is accepted; extra or out-of-order chunks are rejected.
- Any validation failure deletes the temporary file before the native call returns.
- Redirects and non-200 responses do not create a file token.
- The byte ceiling and streaming SHA-256 checks remain active before format validation.

## Important limitations

These checks are format identification and structural sanity checks, not full decoders or security sandboxes. In particular, PNG CRCs and full JPEG/PNG decode validity are not checked here; GLB JSON is not fully parsed and referenced external glTF resources are not resolved. A later importer must parse the complete format defensively and enforce its own CPU, memory, recursion, and external-resource limits.

ZIP, archives, executable formats, scripts, arbitrary text, and other unlisted formats are intentionally rejected. MIME values are treated as claims and never replace signature checks.

## Trust boundary

`expectedExtension` must be selected by trusted application policy after inspecting the candidate. Do not let an AI model grant itself a broader extension allowlist. User approval, MIME/signature validation, atomic promotion, persistence, quotas, retention cleanup, and import sandboxing remain separate stages.
