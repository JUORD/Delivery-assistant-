# Native Android transport foundation

## Status

The local Android Expo module is registered, and the first native security primitives are present:

- strict canonical IPv4 parsing;
- native rejection of the same non-public IPv4 ranges denied by the JavaScript SafeUrlGuard;
- an OkHttp `Dns` implementation that returns only the validated addresses supplied for one expected hostname;
- unit tests for address parsing, denied ranges, and hostname isolation.

This is **not yet a usable HTTP transport**. The Expo module currently exposes no network methods. No download or public-web request may use it yet.

## DNS pinning design

`PinnedDns` is constructed per request hop with the exact hostname and address list returned by SafeUrlGuard. OkHttp receives those `InetAddress` instances directly; the resolver never calls `InetAddress.getAllByName` or delegates to system DNS. A request for any other hostname fails closed.

Only canonical dotted-decimal IPv4 is accepted for now. This intentionally matches the current JavaScript guard's IPv6 fail-closed behavior. Native validation is repeated because bridge inputs are untrusted.

## Remaining native transport work

1. Implement `executeOnce` and `cancel(requestId)` in the Expo module.
2. Build an OkHttp client per validated hop with `PinnedDns`, `followRedirects(false)`, and `followSslRedirects(false)`.
3. Preserve the URL hostname for TLS SNI and normal certificate/hostname verification. Do not install permissive trust managers or hostname verifiers.
4. Validate the URL, method, request headers, timeout, and byte cap again in Kotlin.
5. Stream the response with a strict byte counter; reject oversized Content-Length early and enforce the actual streamed byte count.
6. Track active OkHttp Calls by request ID. Cancellation must call `Call.cancel()`, close the response body, and be idempotent.
7. Return normalized headers and a bridge-safe body representation, then adapt it to the JavaScript `Uint8Array` contract.
8. Add Kotlin tests for redirect behavior, TLS hostname verification, cancellation, timeout, and streamed byte limits.
9. Keep the Android prebuild/Gradle build and `testDebugUnitTest` task in CI. A green workflow will prove compilation and the unit tests that Gradle discovers; it still will not prove device-level socket behavior.

## References

- Expo local modules are discovered from the app's `modules/` directory by Expo Autolinking.
- OkHttp supports a custom `Dns` implementation; this module uses it to prevent a second unconstrained hostname lookup.
- OkHttp redirect handling must remain disabled because JavaScript revalidates every redirect destination through SafeUrlGuard.
