# Download Approval Gate

## Purpose

The approval gate separates model-requested downloads from user authorization. A model tool argument such as `confirmed: true` is never an authorization signal. The application must obtain an explicit user action in trusted UI and issue an opaque, short-lived, one-time approval token.

## Binding

Each approval is bound to all of the following values:

- inspected candidate ID;
- exact inspected URL;
- application-selected extension (`glb`, `png`, `jpg`, or `jpeg`);
- maximum permitted byte count.

Any mismatch rejects the authorization. A mismatch consumes the token so it cannot be retried with guessed values. Expired, revoked, reused, malformed, or unknown tokens fail closed.

## Token generation and lifecycle

- The Android module now exposes `createApprovalToken`, backed by Java `SecureRandom` and 256 random bits encoded as URL-safe Base64 without padding. The JavaScript adapter `createNativeApprovalTokenFactory` validates the returned 43-character token and can be injected into this gate.
- There is intentionally no `Math.random()` fallback.
- Tokens are held only in memory, expire after a bounded lifetime (default 60 seconds), and are consumed once.
- Pending approvals are bounded (default 32); expired entries are pruned on access.
- The application should call `revoke` when the user cancels and `clear` when the approval context is torn down or the app locks.
- A process restart invalidates all pending approvals.

## Integration contract

1. Complete resource inspection and freeze the candidate details.
2. Display the exact source URL, format, and size limit to the user.
3. In the explicit UI confirmation callback, call `gate.issue(binding)`.
4. Pass the resulting token through trusted application state to the download handler; never ask the model to mint or provide it.
5. Immediately before starting the native download, call `gate.consume({ token, ...sameBinding })`.
6. Only proceed when the result is exactly `true`; then use the same frozen binding to construct the native request.

The native token generator is implemented and covered by Kotlin unit tests. The remaining production requirement is to ensure only the trusted UI confirmation path can call `issue`, and to wire the generated token into that UI flow. This JavaScript module is a policy primitive, not a complete UI integration. It does not itself prove that a human tapped a button; that guarantee belongs to the application layer that controls access to `issue`.

## Explicit non-goals

This module does not implement persistent approvals, user identity, a UI, download execution, file promotion, SQLite records, or cryptographic signing. It does not make a compromised application process trustworthy. Approval is intentionally ephemeral and must be reacquired after process restart.
