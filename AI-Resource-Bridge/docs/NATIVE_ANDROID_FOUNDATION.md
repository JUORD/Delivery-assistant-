# Native Android secure HTTP transport

## Implemented

The Android Expo module now exposes:

- `executeOnce(request)`: one HTTPS GET or HEAD request through OkHttp;
- `cancel(requestId)`: cancellation of the matching active OkHttp Call.

The implementation:

- revalidates URL, HTTPS scheme, standard port, hostname match, request ID, method, headers, timeout, byte limit, and pinned addresses inside Kotlin;
- uses a per-request OkHttp client with a custom `PinnedDns` resolver;
- disables both automatic redirect modes and connection retry;
- preserves OkHttp's default TLS trust manager, SNI, and hostname verifier;
- enforces Content-Length when known and counts actual streamed response bytes;
- tracks calls by request ID and calls `Call.cancel()` on cancellation;
- returns normalized response headers and a Base64 body for bridge-safe conversion to `Uint8Array`.

The JavaScript adapter is in `src/security/native-http-client.mjs`. The typed Expo module entry point is `modules/secure-http-transport/index.ts`. The Android app declares INTERNET permission.

## Security boundaries and limitations

- This is Android-only. There is no iOS implementation.
- IPv6 pinned addresses remain deliberately unsupported; the native DNS policy fails closed.
- The bridge currently returns the response body as Base64. This duplicates memory during conversion, so large-file downloads should move to a native file-stream/storage API rather than raising the current byte limit.
- The native module executes a single hop only. Redirects must be returned to JavaScript and revalidated by SafeUrlGuard before another call.
- OkHttp's default TLS verification is retained. No permissive trust manager or hostname verifier is installed.
- Unit tests cover the address policy and DNS hostname isolation. A successful Gradle build does not replace device-level tests for socket pinning, TLS behavior, cancellation races, or real streaming limits.

## CI

The Android CI job runs Expo prebuild, compiles the Android app, and invokes Gradle's `testDebugUnitTest`. Instrumentation tests on an Android emulator/device remain a separate validation step.

## Next validation

1. Add deterministic HTTPS integration tests using a local test server and a test-only certificate authority.
2. Verify redirect responses are not followed by OkHttp.
3. Verify TLS hostname mismatch is rejected.
4. Verify cancellation closes an in-flight socket and response stream.
5. Verify streamed byte limits reject unknown-length bodies.
6. Exercise the module from an Android development build before connecting it to any production download workflow.


## Deterministic HTTPS integration coverage

The native transport has internal-only test seams for a local DNS mapping,
a test HTTPS port, and a test trust store. The Expo module uses the default
constructor, which retains the production IPv4 pinning policy, port 443, and
OkHttp's platform TLS trust configuration.

SecureHttpTransportIntegrationTest uses MockWebServer and a test certificate
to verify that redirects are returned as single-hop responses, TLS hostname
mismatches fail, unknown-length chunked bodies respect byte limits, and
cancellation interrupts an in-flight call. These are JVM integration tests;
they do not replace Android-device tests of the Expo bridge or real network
behavior.
