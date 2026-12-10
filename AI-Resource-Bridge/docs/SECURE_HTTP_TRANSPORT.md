# Secure HTTP transport boundary

## Status

This change defines and tests the JavaScript policy orchestrator and native single-hop interface. It does **not** add a real HTTP implementation. No public-web source or download flow may use it until the Android native implementation exists and is independently tested.

## Responsibilities

- JavaScript validates each destination through Safe URL Guard immediately before every hop.
- Only GET and HEAD are accepted. Request headers are allowlisted to Accept and Accept-Language; cookies, Authorization, and arbitrary headers are not exposed.
- Defaults: 5 MiB response cap, 15-second timeout, and 3 redirects. Hard limits: 50 MiB, 60 seconds, and 5 redirects.
- Redirects are manual: native executes one hop only. JavaScript reads Location, resolves it against the current URL, validates the next destination including DNS answers, then calls native again.
- Response bytes and status are checked again at the JavaScript boundary.

## Required Android implementation (not present)

1. Disable OkHttp automatic redirects and execute exactly one HTTP hop.
2. Resolve/consume only the supplied validated IP set for the connection; never perform an unconstrained second DNS lookup. Revalidate address syntax/ranges natively.
3. Preserve the original hostname for TLS SNI and certificate/hostname verification. Never disable certificate validation.
4. Enforce timeout and response byte cap while reading the stream, before returning bytes across the React Native bridge. Reject excessive Content-Length early, but do not rely on it as the only size control.
5. Honor cancellation and close response/body/socket on cancellation, timeout, or limit violation.
6. Return normalized headers and raw bytes for that single hop. Never follow Location natively.
7. Do not forward cookies, Authorization, proxy credentials, or ambient app credentials.

## Expo integration decision

The app currently has no Android native module. The interface is platform-neutral. Add the Android implementation as a local Expo module with a config plugin or a documented prebuild/bare workflow, then verify an Android build. A JavaScript fetch fallback is forbidden because it cannot guarantee use of the validated IP addresses.

## Test boundary

Tests use an injected fake native client to verify policy orchestration, redirect revalidation, limits, and fail-closed behavior. They do not prove DNS pinning, TLS behavior, socket cancellation, or Android native correctness.
