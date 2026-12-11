# Scoped local resource access contract

## Purpose

The local library must let an authorized consumer read a verified resource without exposing an Android filesystem path, arbitrary URI, or unrestricted file capability. The first JavaScript facade is implemented in `src/storage/local-resource-access-service.mjs`; the Android grant provider is a separate native implementation stage and is not yet wired.

## Security boundary

- A caller starts from a database-backed `AVAILABLE` resource and must pass the existing native integrity lookup (containment, expected format, byte count, MIME, and SHA-256).
- The native layer issues a cryptographically random, opaque, read-only capability bound to exactly one `localResourceId`, extension, MIME type, expected byte count, and SHA-256.
- The capability is short-lived (requested TTL 60 seconds; native implementation must enforce a maximum of five minutes) and is held only inside the app-owned service. It is never returned by the model-facing handle API.
- The model-facing handle is a separate opaque identifier mapped in memory to the native capability. It must not be accepted as a path or URI by any filesystem API.
- Reads are sequential, bounded to 64 KiB per chunk, and cannot exceed the verified resource byte count.
- The native layer must reject expired, revoked, malformed, cross-resource, out-of-order, oversized, and replayed-after-completion requests.
- The native layer must use only the managed private resource directory and a strict generated filename; no caller-supplied path is accepted.
- No write, delete, rename, directory-list, or arbitrary-open operation is available through this read capability.
- The app revokes the native grant at EOF, on explicit revocation, and when the app invalidates all active handles. Native expiry remains authoritative if JS cleanup fails.

## JavaScript contract implemented in this change

- `createHandle(localResourceId)` first calls the verified local lookup service, then requests a native scoped grant.
- It returns only `handleId`, display metadata, digest, expiry, and `access: "read-only"`.
- `readChunk(handleId, offset, requestedBytes)` requires exact sequential offsets and enforces the 64 KiB ceiling.
- The service validates the native response envelope and Base64-decoded byte count before returning it.
- The service hides the native access token and revokes on EOF, expiry, malformed data, or explicit request.
- The handle map is memory-only. Process death invalidates JS handles; callers must obtain a newly verified handle after restart.

## Native work still required

The Android module does not yet implement `createResourceAccessGrant`, `readResourceChunk`, or `revokeResourceAccessGrant`. Until those functions are implemented and tested, this facade is a contract/tested orchestration layer only and must not be treated as end-to-end resource access.

The native implementation must:
1. Generate tokens with Android `SecureRandom` (at least 256 bits of entropy).
2. Store grants in a concurrency-safe in-memory registry; never persist the token.
3. Recheck grant binding and expiry on every read, not only when created.
4. Use a strict allowlist of extensions and exact metadata from the verified DB row.
5. Read at most the requested bounded chunk from a validated managed file; never return a path.
6. Enforce sequential offsets and invalidate the grant at EOF or on any integrity/identity mismatch.
7. Test concurrent reads, token guessing, expiry, revocation, process restart, path/symlink substitution, truncation, and file replacement.
8. Return Base64 plus exact byte count and offset; do not return a Java file descriptor or URI to JavaScript.

## Acceptance criteria

- Unknown or quarantined resource IDs return no handle.
- No API accepts `file://`, `content://`, absolute paths, relative paths, or arbitrary filenames from the model.
- A handle cannot access a second resource or be used for writes/deletion.
- Every read is bounded, sequential, and within the resource's verified size.
- Expired/revoked handles fail closed.
- EOF revokes the capability.
- No absolute path or native token appears in model-facing results or logs.
- Native Android tests prove the grant policy and filesystem containment before this contract is considered complete.
