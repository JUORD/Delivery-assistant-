# Secure HTTP transport boundary

## Status

The JavaScript policy orchestrator and native single-hop contract are implemented and tested with a fake client. A production Android HTTP implementation is **not yet present**. No public-web source or download flow may use this transport until the Android implementation exists and is independently tested.

## Responsibilities

- JavaScript validates each destination through Safe URL Guard immediately before every hop.
- Only GET and HEAD are accepted. Request headers are allowlisted to Accept and Accept-Language; cookies, Authorization, and arbitrary headers are not exposed.
- Defaults: 5 MiB response cap, 15-second timeout, and 3 redirects. Hard limits: 50 MiB, 60 seconds, and 5 redirects.
- Redirects are manual: native executes one hop only. JavaScript reads Location, resolves it against the current URL, validates the next destination including DNS answers, then calls native again.
- Response bytes and status are checked again at the JavaScript boundary.

## Native bridge cancellation contract

AbortSignal objects do not cross the React Native native-module boundary. The bridge therefore uses an explicit request ID:

1. JavaScript assigns a unique-in-process requestId to each native hop.
2. Native `executeOnce(request)` registers the active OkHttp Call under that ID and returns a promise for exactly one hop.
3. JavaScript invokes native `cancel(requestId)` when its AbortSignal fires.
4. Native cancellation calls `Call.cancel()`, closes the active response/body/socket, and rejects the pending executeOnce promise with a stable cancellation error.
5. Native cancellation is idempotent. A late cancel for an already-finished request is a no-op.

The JavaScript layer also rejects promptly on abort; native cancellation remains mandatory to stop network and stream work rather than merely abandoning the promise.

## Required Android implementation

1. Use a local Expo module in `modules/secure-http-transport`, registered through Expo Autolinking.
2. Disable OkHttp automatic redirects and execute exactly one HTTP hop.
3. Resolve/consume only the supplied validated IP set for the connection; never perform an unconstrained second DNS lookup. Revalidate address syntax/ranges natively.
4. Preserve the original hostname for TLS SNI and certificate/hostname verification. Never disable certificate validation.
5. Enforce timeout and response byte cap while reading the stream, before returning bytes across the React Native bridge. Reject excessive Content-Length early, but do not rely on it as the only size control.
6. Honor cancellation and close response/body/socket on cancellation, timeout, or limit violation.
7. Return normalized headers and raw bytes for that single hop. Never follow Location natively.
8. Do not forward cookies, Authorization, proxy credentials, or ambient app credentials.

## Test boundary

Current JavaScript tests use an injected fake native client to verify policy orchestration, redirect revalidation, limits, and cancellation signaling. They do not prove DNS pinning, TLS behavior, socket cancellation, or Android native correctness. Those require Android/JVM tests and a real Android build.
