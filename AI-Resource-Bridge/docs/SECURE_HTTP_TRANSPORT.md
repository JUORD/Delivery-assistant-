# Secure HTTP transport boundary

## Status

The JavaScript policy orchestrator and Android native single-hop HTTP implementation are present.

- JavaScript validates each destination through Safe URL Guard immediately before every hop.
- The Expo Android module executes one HTTPS hop through OkHttp.
- Native DNS is pinned to the validated IPv4 address list supplied by JavaScript. The native resolver never falls back to system DNS.
- OkHttp automatic redirects and connection-failure retries are disabled.
- Default TLS trust management and hostname verification are retained; production code does not install a permissive trust manager.
- Native request cancellation maps request IDs to active OkHttp Calls and invokes Call.cancel().
- Android/JVM integration tests use MockWebServer over local HTTPS to exercise redirect handling, hostname mismatch rejection, streaming byte limits, and cancellation.

This is not yet a complete download pipeline. The current bridge buffers the bounded response in native memory and returns Base64 across the React Native bridge. Do not use it for large assets until native-to-file streaming, integrity validation, and atomic storage are implemented.

## Responsibilities and policy

- JavaScript validates each destination through Safe URL Guard immediately before every hop.
- Only GET and HEAD are accepted.
- Request headers are allowlisted to Accept and Accept-Language. Cookies, Authorization, proxy credentials, and arbitrary headers are not exposed.
- Defaults: 5 MiB response cap, 15-second timeout, and 3 redirects. Hard limits: 50 MiB, 60 seconds, and 5 redirects.
- Redirects are manual: native executes one hop only. JavaScript reads Location, resolves it against the current URL, validates the next destination including DNS answers, then calls native again.
- Native accepts HTTPS only, requires the configured port (443 in production), rejects URL credentials and fragments, and verifies the supplied hostname matches the URL.
- Native revalidates the pinned address syntax/ranges. IPv6 remains unsupported and is rejected (fail-closed).
- Response bytes are bounded while streaming, including chunked responses without Content-Length. JavaScript checks the returned byte length again.

## Android implementation

The local Expo module lives in modules/secure-http-transport.

- SecureHttpTransportModule creates SecureHttpTransport() using production defaults. Test-only constructor seams are internal Kotlin parameters and are not exposed through the Expo JS module.
- SecureHttpTransport creates a dedicated OkHttp client per hop, disables redirects and retries, applies timeouts, and reads the response stream up to the configured byte cap.
- PinnedDns returns only the supplied validated IP addresses for the expected hostname. It does not perform a second DNS lookup.
- The URL hostname remains the TLS peer hostname, so normal SNI and certificate hostname checks remain in force.
- cancel(requestId) cancels the registered OkHttp Call. Bounded request-ID tracking handles cancellation scheduling races and prevents unbounded tombstone growth.

## Native bridge cancellation contract

AbortSignal objects do not cross the React Native native-module boundary. The bridge therefore uses an explicit request ID:

1. JavaScript assigns a unique-in-process requestId to each native hop.
2. Native executeOnce(request) registers the active OkHttp Call under that ID and returns a promise for exactly one hop.
3. JavaScript invokes native cancel(requestId) when its AbortSignal fires.
4. Native cancellation calls Call.cancel(), terminating the in-flight call; the pending execute operation fails.
5. Native cancellation is idempotent. A late cancel for an already-finished request is a no-op.

The JavaScript layer also rejects promptly on abort; native cancellation remains mandatory to stop network and stream work rather than merely abandoning the promise.

## Test boundary

The automated checks cover different layers:

- JavaScript unit tests use an injected fake native client to verify policy orchestration, redirect revalidation, limits, and cancellation signaling.
- Kotlin validation tests cover request IDs, HTTPS-only URLs, credentials, ports, fragments, hostname matching, pinned address policy, method/header allowlists, timeout, and byte-limit inputs.
- Kotlin/JVM HTTPS integration tests use MockWebServer and test certificates to verify:
  1. A redirect response is returned without following the next hop.
  2. A certificate for the wrong hostname is rejected.
  3. A chunked response without a known content length is stopped at the configured byte cap.
  4. Cancelling an in-flight request interrupts the pending call.

These tests plus Android compilation provide stronger evidence than a compile-only check, but they do not replace instrumentation or testing on a physical Android device/emulator. They do not yet establish behavior across every Android version, network stack, proxy/VPN configuration, or real public DNS environment.

## Remaining work before production downloads

1. Add native streaming directly to an app-private temporary file; avoid buffering and Base64 duplication for large resources.
2. Verify content length while streaming, calculate a cryptographic digest, validate MIME/extension and expected resource type, then atomically move the completed file into managed storage.
3. Delete partial files on cancellation, timeout, size violation, or integrity failure.
4. Add device/emulator instrumentation tests for real socket cancellation, TLS hostname verification, DNS pinning, redirects, and memory behavior.
5. Reconcile the JavaScript and Kotlin public-IP deny lists against the current IANA special-purpose address registries; the current explicit lists are conservative but may not cover every special-use allocation.
6. Add persistence, provenance, retention, consent, and audit behavior before exposing resource downloads to an AI caller.

No AI-generated request may grant itself download approval. User/application consent must remain a trusted decision outside model-controlled input.
