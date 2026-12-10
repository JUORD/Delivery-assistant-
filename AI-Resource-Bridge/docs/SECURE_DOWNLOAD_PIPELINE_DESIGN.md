# Secure Download Pipeline — Design Contract

**Status:** Design only. No production download implementation is authorized by this document.
**Scope:** Convert an inspected resource candidate into a verified file in app-private storage, with explicit user approval and recoverable metadata.

## 1. Non-negotiable invariants

1. A model may request a download, but it cannot approve one. Approval must originate from a trusted native/app UI callback bound to the exact candidate, URL, expected limits, and operation.
2. Every network hop must pass the safe URL guard and DNS/IP policy. Redirects are manual; each redirect target is independently resolved and validated.
3. The native HTTP layer must connect only to the validated pinned IP set while preserving the original hostname for TLS SNI and certificate verification.
4. Downloads are streamed to a temporary file. Do not buffer an entire resource in JavaScript, Base64, or a single bridge response.
5. The file is not visible as a completed local resource until all validation succeeds and an atomic same-filesystem move commits it.
6. No downloaded content is executed, opened automatically, imported into another app, or treated as trusted code.
7. Any failure or cancellation removes the temporary/partial file and leaves no completed-resource record.
8. Persisted provenance distinguishes provider claims from facts verified by the application.

## 2. Proposed lifecycle

`DISCOVERED → INSPECTED → AWAITING_APPROVAL → DOWNLOADING → VERIFYING → COMMITTING → AVAILABLE`

Terminal alternatives: `REJECTED`, `CANCELLED`, `FAILED`.

- **DISCOVERED:** Search provider returned a candidate with source identity and URL.
- **INSPECTED:** Candidate metadata is normalized; URL and declared metadata are recorded. Inspection does not imply that bytes are safe.
- **AWAITING_APPROVAL:** App UI displays source, hostname, file type claim, declared size (if any), and effective byte limit. The user explicitly approves this exact operation.
- **DOWNLOADING:** Native transport streams bytes to an app-private temporary file.
- **VERIFYING:** Validate byte count, digest, detected media type, and extension policy.
- **COMMITTING:** Atomically move the verified temporary file to its final generated local path; then persist the completed record.
- **AVAILABLE:** The local resource can be retrieved by an opaque app-generated ID.

State changes must be monotonic. A retry creates a new operation ID; it must not silently reuse a failed partial operation.

## 3. Proposed native download contract

The current `executeOnce` contract returns a bounded in-memory body and is suitable for small metadata/inspection responses only. It must not be repurposed for large downloads.

Add a separate native operation with the following conceptual inputs:

| Field | Rule |
|---|---|
| `requestId` | Unique opaque ID; same strict format and duplicate protection as transport calls |
| `url` | One HTTPS hop only; never accept an unchecked redirect target |
| `hostname` | Must match parsed URL hostname |
| `pinnedAddresses` | Complete validated public A/AAAA set for this hop |
| `maxBytes` | Required bounded positive integer; enforced while streaming, not from Content-Length alone |
| `timeoutMs` | Bounded total operation deadline plus bounded connect/read timeouts |
| `tempFileToken` | Opaque token resolved by native code inside app-private storage; never an arbitrary filesystem path |
| `allowedHeaders` | Narrow allowlist; no cookies, Authorization, or ambient account/session headers |

Conceptual result:

- request ID and terminal status;
- HTTP status and normalized response headers;
- byte count actually written;
- SHA-256 digest calculated incrementally over the exact bytes written;
- temporary-file token, not a raw arbitrary path;
- detected media type and validation outcome, where detection occurs natively or in a trusted bounded reader.

The native layer must expose cancellation by request ID. It must close the response body and file stream, flush/close the temporary file, and report a terminal cancellation state. Cancellation races must not allow a later completion callback to publish the file.

### Redirect handling

The native operation performs exactly one HTTP hop. The JS coordinator receives redirect status and Location, then:

1. resolves relative Location against the current URL;
2. enforces HTTPS and redirect-count/loop limits;
3. runs the full safe URL + DNS/IP validation again;
4. supplies the new hostname and pinned addresses to a new one-hop native call;
5. carries forward the same operation deadline and total byte budget.

Do not forward credentials or cookies across redirects. Do not permit automatic redirects in OkHttp.

## 4. File verification policy

Verification must use observed bytes, not only provider metadata or HTTP headers.

- **Size:** Enforce the configured maximum during every write. Treat Content-Length as an early rejection hint only. Reject truncated/incomplete transfers and mismatches when a reliable declared length is present.
- **Digest:** Compute SHA-256 incrementally while streaming. Store the digest and byte count for later integrity checks.
- **MIME:** Treat the server Content-Type and provider format as untrusted claims. Compare them with file-signature/magic-byte detection for supported formats.
- **Extension:** Derive the final extension from the verified detected type and a strict allowlist. Never trust a remote filename or URL suffix as the deciding signal.
- **Mismatch:** Reject unknown, unsupported, or contradictory type signals according to a documented per-format policy. Do not relabel arbitrary bytes to make them pass.
- **Filename:** Generate a local name from an app-generated resource ID. If a display name is retained, strip path separators, control characters, reserved names, and excessive length.

Initial allowlist should be deliberately small and explicitly versioned. Candidate examples for later policy review: PNG/JPEG/WebP images and GLB/GLTF 3D assets. A format is not enabled until its MIME aliases, signatures, extension mapping, and test fixtures are documented.

## 5. Storage and commit semantics

- Temporary and final files live under the app's private storage root.
- The JS layer cannot supply arbitrary absolute paths. Native code owns path construction.
- Use a unique temporary file with exclusive creation; never overwrite an existing resource.
- Stream to disk with bounded buffers. Do not load the entire file into memory for hashing or MIME detection.
- Flush and close the file before verification/commit.
- Commit with an atomic rename/move on the same filesystem. If atomic move is unavailable, fail closed rather than exposing a partially copied destination.
- Write metadata only after the final move succeeds. If metadata persistence fails, remove the final file or recover it through a defined reconciliation routine; never report it as available without a durable record.
- On startup, reconcile stale temporary files and orphaned final files using a bounded age policy and metadata scan.

## 6. Metadata record (future persistence contract)

A completed resource record should include:

- opaque local resource ID;
- source provider ID and candidate ID;
- original source URL and final validated URL (with sensitive query parameters redacted in logs);
- hostname and redirect chain summary;
- detected MIME, normalized extension, byte count, SHA-256;
- app creation timestamp and validation-policy version;
- app-private storage token/path handle;
- user approval timestamp and operation ID;
- lifecycle status and integrity-check timestamp.

Never persist authorization headers, cookies, signed URLs in logs, or raw secrets. Decide separately whether the original URL can be retained in protected metadata; default logs must redact query strings and fragments.

## 7. Resource limits and abuse controls

- Per-file byte ceiling, total app storage quota, concurrent-download ceiling, and per-provider request rate limit.
- Total wall-clock deadline, idle-read timeout, redirect ceiling, and cancellation propagation.
- Reject non-HTTPS, private/reserved destinations, unsupported address families, unsafe redirects, credentials in URLs, and disallowed ports.
- Do not let provider metadata raise limits.
- Apply backpressure: a slow disk must slow network reads rather than grow an unbounded queue.
- Define cleanup behavior for process death, device storage exhaustion, low-space errors, and app upgrade interruption.

## 8. Required test matrix before implementation is accepted

### Native transport and file I/O
- successful streamed response with known and unknown Content-Length;
- exact byte ceiling accepted; one byte over rejected;
- truncated body and connection reset;
- slow response, total timeout, idle timeout, and cancellation mid-stream;
- cancellation before start, during DNS/connection, during body read, and during commit;
- duplicate request ID and concurrent duplicate ID;
- redirect to a public host, private IP, unsupported scheme, loop, and redirect limit;
- TLS hostname mismatch and untrusted certificate;
- disk full, permission failure, temp-file creation failure, rename failure;
- process interruption leaving a partial temp file, then startup cleanup.

### Content validation
- correct MIME/signature/extension combinations;
- misleading Content-Type, misleading extension, and provider metadata mismatch;
- valid format with unknown alias;
- malformed/truncated signature and unsupported format;
- filename traversal/control-character payloads.

### Orchestration and consent
- no approval means no network download starts;
- model-supplied `confirmed: true` cannot authorize;
- approval bound to a different URL/candidate/limit is rejected;
- cancel and retry produce separate operation IDs;
- failed verification never creates an AVAILABLE record;
- persistence failure cannot expose a completed resource.

### End-to-end Android
Run on a real/emulated Android device in addition to JVM tests. Verify actual socket DNS pinning, TLS hostname validation, streaming memory behavior, cancellation, private storage, atomic commit, and cleanup. JVM MockWebServer tests alone do not prove device-level behavior.

## 9. Implementation sequence

1. Stabilize and merge the separately reviewed one-hop HTTPS transport and its integration tests.
2. Add a native streaming-to-temp-file primitive with incremental SHA-256 and cancellation.
3. Add a small versioned MIME/signature/extension allowlist and hostile-file fixtures.
4. Add a JS download coordinator that handles manual redirects and per-hop validation.
5. Add trusted UI approval binding and operation lifecycle state.
6. Add atomic commit, quota enforcement, and crash cleanup.
7. Add durable metadata/persistence and reconciliation.
8. Add Android device tests and end-to-end tests before enabling downloads in the user-facing app.

## 10. Explicitly out of scope

This design does not implement a downloader, file importer, archive extractor, 3D parser, antivirus scanner, cloud sync, or execution sandbox. A verified transport and file signature do not prove that a file is harmless. Format-specific parsers must be separately sandboxed and resource-limited before parsing untrusted assets.
