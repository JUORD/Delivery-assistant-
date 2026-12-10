# IANA IP Address Policy Audit

**Audit date:** 2026-12-10  
**Policy scope:** IPv4 destination filtering in Safe URL Guard and Android pinned DNS. IPv6 remains fail-closed and unsupported.

## Authoritative registry basis

The policy was reviewed against the live IANA special-purpose registries:

- [IANA IPv4 Special-Purpose Address Registry](https://www.iana.org/assignments/iana-ipv4-special-registry) — last updated 2026-12-08.
- [IANA IPv6 Special-Purpose Address Registry](https://www.iana.org/assignments/iana-ipv6-special-registry) — last updated 2025-10-09.
- [RFC 6890](https://www.rfc-editor.org/rfc/rfc6890) defines the registry fields, including **Globally Reachable**.

IANA explicitly warns that registry prefixes are not guaranteed to be routable in every local or global context. Therefore this code's check is a conservative destination-address filter, not a proof that a remote host is reachable or trustworthy. DNS pinning, TLS hostname verification, redirect revalidation, and transport limits remain required.

## Current implementation comparison

The JavaScript `IPV4_BLOCKED` list and Kotlin `PinnedAddressPolicy.deniedRanges` list match. Both reject:

| Denied prefix | Reason |
| --- | --- |
| 0.0.0.0/8 | This network / special-use |
| 10.0.0.0/8 | Private-use |
| 100.64.0.0/10 | Shared address space |
| 127.0.0.0/8 | Loopback |
| 169.254.0.0/16 | Link-local |
| 172.16.0.0/12 | Private-use |
| 192.0.0.0/24 | IETF protocol assignments; deliberately denied as a whole |
| 192.0.2.0/24 | Documentation |
| 192.88.99.0/24 | Deprecated 6to4 relay block |
| 192.168.0.0/16 | Private-use |
| 198.18.0.0/15 | Benchmarking |
| 198.51.100.0/24 | Documentation |
| 203.0.113.0/24 | Documentation |
| 224.0.0.0/4 | Multicast |
| 240.0.0.0/4 | Reserved, including limited broadcast |

### Deliberately conservative overblocking

The implementation denies all of `192.0.0.0/24`, even though the current IANA table marks a few specific host prefixes inside it (including `192.0.0.9/32` and `192.0.0.10/32`) as globally reachable. This is intentional fail-closed behavior: the application does not need these exceptional protocol anycast destinations to discover or download ordinary web assets.

The current IANA table also contains globally reachable special-purpose prefixes outside that denied set, including `192.31.196.0/24`, `192.52.193.0/24`, and `192.175.48.0/24`. The policy does not blanket-deny these ranges. Their IANA status does not imply guaranteed reachability or trustworthiness.

## IPv6 status

IPv6 is rejected at URL parsing and by the native pinned-address parser. This avoids incomplete IPv6 range handling, including IPv4-mapped, unique-local, link-local, documentation, discard-only, and other special-purpose ranges. Do not enable IPv6 until a canonical parser and a registry-backed policy are implemented consistently in JavaScript and Kotlin, with DNS A/AAAA mixed-answer tests.

## Audit conclusions

1. The current JavaScript and Kotlin IPv4 deny lists are identical.
2. The listed denied ranges cover the non-global/private, loopback, link-local, shared, documentation, benchmarking, multicast, reserved, and deprecated blocks reviewed in the current IANA IPv4 registry.
3. The broad `192.0.0.0/24` denial intentionally blocks a small number of IANA globally reachable exceptions. This is acceptable for the current resource-discovery use case and should not be narrowed without a concrete product requirement.
4. IPv6 remains disabled by design.
5. Registry review is time-sensitive. Recheck IANA before expanding address support or materially changing the deny list.

## Required regression checks

- Keep JavaScript and Kotlin denied-range test vectors synchronized.
- Include examples of globally reachable special-purpose prefixes outside the denied blocks, so a future blanket filter does not silently broaden.
- Continue rejecting a hostname if any DNS answer is non-public or unsupported.
- Keep native DNS pinned to the validated address list; never fall back to system DNS.
- Revalidate every redirect destination and its DNS answers.
