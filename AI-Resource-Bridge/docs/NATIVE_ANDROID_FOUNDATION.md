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
- bounds cancellation bookkeeping (up to 128 pending cancellation IDs and 512 recent completed IDs) to avoid unbounded growth;
- rejects fractional timeout and byte-limit values instead of silently truncating them;
- returns normalized response headers and a Base64 body for bridge-safe conversion to `Uint8Array`.

The JavaScript adapter is in `src/security/native-http-client.mjs`. The typed Expo module entry point is `modules/secure-http-transport/index.ts`. The Android app declares INTERNET permission.

## Security boundaries and limitations

- This is Android-only. There is no iOS implementation.
- IPv6 pinned addresses remain deliberately unsupported; the native DNS policy fails closed.
- The bridge currently returns the response body as Base64. This duplicates memory during conversion, so large-file downloads should move to a native file-stream/storage API rather than raising the current byte limit.
- The native module executes a single hop only. Redirects must be returned to JavaScript and revalidated by SafeUrlGuard before another call.
- OkHttp's default TLS verification is retained. No permissive trust manager or hostname verifier is installed.
- Kotlin unit tests cover request validation, canonical/public IPv4 parsing, DNS hostname isolation, CR/LF header rejection, and integer-only limits. CI #75 successfully compiled the Android app and ran the module's unit tests.
- Deterministic local HTTPS integration tests are being validated separately before merge. A successful JVM test run does not replace device-level tests for the Expo bridge, socket pinning on Android, TLS behavior, cancellation races, or real streaming limits.

## CI

The Android CI job runs Expo prebuild, compiles the Android app, and invokes Gradle's `testDebugUnitTest`. Instrumentation tests on an Android emulator/device remain a separate validation step.

## Next validation

1. Add deterministic HTTPS integration tests using a local test server and a test-only certificate authority.
2. Verify redirect responses are not followed by OkHttp.
3. Verify TLS hostname mismatch is rejected.
4. Verify cancellation closes an in-flight socket and response stream.
5. Verify streamed byte limits reject unknown-length bodies.
6. Exercise the module from an Android development build before connecting it to any production download workflow.
