# Foundation Audit — AI Resource Bridge

**Audit date:** 2026-12-10  
**Scope:** Static review of the current TypeScript contracts and project documents under `AI-Resource-Bridge/`.  
**Audit type:** Design/code review only. No application build or runtime tests were possible because this foundation does not yet contain an app manifest, implementation modules, or test suite.

## Executive result

**Status: NOT READY for feature expansion.**

The repository is a useful architectural sketch, but it is not yet an executable foundation. The current files define interfaces and intended behavior; they do not implement the AI connection, tool dispatcher, source adapters, URL safety checks, downloader, persistence, or tests.

Do not describe the product as operational until the blocking gates below pass.

## Findings

### Blocker — no runnable application
- There is no `package.json`, Expo app configuration, entry point, TypeScript configuration, or lockfile in this project folder.
- There is no reproducible install/build command.
- Therefore the app cannot currently be installed, launched, or type-checked as an application.

**Required fix:** create the smallest Expo + TypeScript app shell, pin compatible dependencies, add scripts for type-checking and tests, and document the supported Android development-build workflow.

### Blocker — contracts are not runtime validation
- `ToolCall.arguments` and tool results are typed as `unknown`, which is appropriate at an external boundary, but no runtime schemas validate them.
- `SecurityPolicy.validateToolInput` has no specified error model or schema contract.
- A TypeScript type alone cannot validate untrusted JSON received from a model or network.

**Required fix:** define versioned runtime schemas for every tool input and output. Reject unknown tool names, extra/invalid fields, oversized strings/arrays, invalid enums, and malformed identifiers before dispatch.

### Blocker — AI conversation contract is incomplete
- `AIProvider.sendMessage` accepts only user/assistant text messages; it cannot represent provider-specific tool-call messages and tool-result messages faithfully.
- `submitToolResults` has no required response/turn identifier and does not specify how multiple tool calls in one model response are correlated.
- `availableTools: unknown[]` does not define a provider-neutral tool schema or adapter boundary.

**Required fix:** define a normalized conversation event model and explicit provider adapters. Preserve provider response IDs, tool-call IDs, ordering, and the full tool-call/result cycle. Never assume every provider uses the same wire format.

### Blocker — download authorization is underspecified
- `DownloadPolicy.allowedHosts` and `PermissionDecision` do not define host matching, default-deny behavior, or how user approval is represented and enforced.
- The comment correctly mentions DNS/IP checks and redirect revalidation, but there is no implementation.
- URL parsing, DNS rebinding, redirects, content-length lies, streaming byte limits, cancellation, and partial-file cleanup are not represented by executable code.

**Required fix:** implement a default-deny URL policy. Permit only HTTP(S); reject credentials in URLs, localhost, private, loopback, link-local, multicast, reserved and cloud metadata destinations; resolve and validate every address; revalidate every redirect; enforce streamed byte/time limits; write to a temporary file and atomically finalize only after integrity checks. Add tests for IPv4, IPv6, encoded IPs, redirects, DNS changes, and oversized/chunked responses.

### High — resource candidate identity and provenance are weak
- Candidate IDs have no specified generation or uniqueness rule.
- `pageUrl` and `downloadUrl` are plain strings without a normalized URL type or source ownership rule.
- Evidence records do not identify the exact page snapshot, extraction time, or evidence location supporting a claim.
- `metadata` is an unrestricted record and can carry unexpectedly large or sensitive values.

**Required fix:** define stable opaque candidate IDs, normalized URLs, source ownership, bounded metadata schemas, retrieval timestamps, and evidence references (URL plus excerpt/selector or equivalent snapshot pointer). Treat all page-derived fields as untrusted.

### High — inspection and downloading are not safely bound
- `download_resource` is named in the AI contract, but no input contract ensures the requested candidate was discovered and inspected by this app.
- The current types do not define candidate lifecycle states or prevent downloading a URL supplied directly by the model.

**Required fix:** downloads must accept only an app-issued candidate ID. Resolve the URL from trusted local candidate state, re-run authorization immediately before retrieval, and require inspection/approval according to policy.

### High — result and error semantics are incomplete
- Search has separate warnings/errors arrays but no stable error codes, retryability, per-source outcome, or partial-success semantics.
- Tool results use `unknown`, so callers cannot reliably distinguish validation failure, blocked destination, source failure, cancellation, timeout, and integrity failure.

**Required fix:** define discriminated result unions with stable machine-readable error codes, safe user-facing messages, retryability, and per-source diagnostics. Do not leak secrets or raw sensitive URLs in logs.

### Medium — persistence and lifecycle are only described
- SQLite and app file storage appear in planning documents but no repository interfaces, migrations, cleanup policy, or storage implementation exist.
- There is no lifecycle for cancellation, retries, deduplication, or recovery after app termination.

**Required fix:** define repository interfaces and migrations, then implement atomic metadata/file persistence, cancellation, bounded retries, and orphan cleanup.

### Medium — privacy and operational controls need contracts
- Secret storage is mentioned but no secret-store abstraction, redaction policy, consent model, or retention policy exists.
- Rate limits and audit events are described in planning but have no types or enforcement points.

**Required fix:** add secure secret storage, structured redacted logging, explicit consent gates, retention/deletion behavior, and per-source rate/concurrency limits.

## Recommended implementation order

1. **App shell:** Expo + TypeScript, pinned dependencies, app entry point, scripts, and Android build instructions.
2. **Runtime contracts:** schemas and normalized errors/results for all four tools.
3. **AI adapter:** one provider implementation with a complete tool-call round trip and secret handling.
4. **Dispatcher:** allowlisted tool registry, validation-before-execution, cancellation, correlation IDs, and bounded execution.
5. **Safe URL foundation:** URL/DNS/IP/redirect policy with automated security tests before any general-purpose fetcher.
6. **One read-only source adapter:** official API or a clearly bounded public-page adapter.
7. **Candidate inspection and evidence:** provenance-backed requirement checks.
8. **Controlled download:** candidate-ID-only download, streaming limits, temporary files, integrity verification, and cleanup.
9. **Persistence and end-to-end tests:** SQLite metadata, local file lifecycle, failure recovery, and Android device testing.

## Acceptance gates

The foundation may be considered stable enough for the next feature only when:

- [ ] A clean checkout installs and type-checks with documented commands.
- [ ] Unit tests cover every runtime schema and tool error category.
- [ ] A mocked AI tool-call round trip preserves IDs and message ordering.
- [ ] Unknown tools and malformed arguments are rejected before any side effect.
- [ ] URL policy tests block private/metadata destinations and unsafe redirects.
- [ ] Download tests enforce streamed size/time limits and remove partial files.
- [ ] A candidate cannot be downloaded unless it exists in app-controlled state.
- [ ] Logs and persisted records contain no API keys, cookies, or authorization headers.
- [ ] An Android development build completes and a basic end-to-end test passes.

## Audit conclusion

The current foundation is **well-scoped as documentation and initial contracts**, but **not yet a strong executable base**. The largest risk is implementing browsing or downloading before runtime validation and URL security are real, tested components. Build the app shell and safety boundaries first; do not add broad source coverage or advanced automation yet.
