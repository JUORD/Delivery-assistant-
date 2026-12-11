# Model access to verified local resources

The resource workflow exposes local file bytes through short-lived opaque handles rather than filesystem paths.

## Tool sequence

1. Call get_local_resource with a local resource ID.
2. If found, retain its handleId and byteSize.
3. Call read_local_resource using that handle and the next sequential byte offset.
4. Continue until eof is true. Each response is limited to 64 KiB of raw data, encoded as Base64.
5. Call release_local_resource when finished. Native grants also expire automatically within five minutes and are revoked at end-of-file.

## Security properties

- Tool arguments contain an opaque handle, never a filesystem path or URI.
- Reads must be sequential; offsets cannot be skipped, repeated, or read concurrently.
- Each read is capped at 64 KiB and each resource is capped at 50 MiB.
- The native Android grant independently enforces expiry, token scope, read-only access, file identity, and O_NOFOLLOW descriptor opening.
- Grants are process-local and are not persisted.
- Invalid handles, malformed offsets, oversized chunks, and unknown properties fail closed.
- The model cannot authorize downloads. Download confirmation remains a separate trusted UI action.

## Limits

This is a byte-transfer interface, not a semantic parser. A model or separately authorized parser must understand the returned bytes. Large files should be processed incrementally rather than returned in one tool result. A live AI provider connection is still required before a model can invoke these tools.
