# Safe URL Guard (foundation)

This module is a fail-closed validation boundary for URLs used by future public-web source adapters.

## Implemented

- HTTPS-only by default; HTTP can be explicitly enabled for a controlled source.
- Rejects embedded credentials, non-standard ports, malformed URLs, localhost and common internal hostnames.
- Classifies common non-public/reserved IPv4 ranges and rejects a hostname if any DNS answer is non-public.
- Rejects IPv6 for now rather than applying an incomplete IPv6 policy.
- Validates every supplied redirect URL independently, enforces a redirect cap, and detects loops.
- Does not perform network requests or downloads.

## Critical transport requirement

URL validation alone does not prevent DNS rebinding. The future network transport must connect to one of the exact validated IP addresses while retaining the original hostname for TLS SNI and certificate validation. It must not perform a second unconstrained DNS lookup between validation and connection. Every redirect target must be validated again before following it.

The resolver injected into this module must return all A and AAAA answers. Since this first implementation rejects unsupported IPv6 answers, mixed A/AAAA answers fail closed.

## Not production-ready by itself

This module is a policy component, not a secure HTTP client. It does not pin sockets, fetch redirects, inspect response headers, enforce streamed byte limits, verify MIME/signatures, or download files. Do not connect a real internet provider until a platform-compatible pinned transport and response-limiting layer are implemented and tested.
