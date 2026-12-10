# Delivery Assistant

A local intermediary between an AI agent and the web. It is intended to receive structured tasks, discover relevant web resources, inspect and verify them, safely retrieve permitted files, and return evidence-backed results to the requesting AI.

> **Project status:** foundational specification only. The documents define boundaries and interfaces; they do not claim that browsing, downloading, verification, or security controls are implemented yet.

## Goals

- Provide a stable interface between an AI agent and web-access capabilities.
- Separate planning, discovery, page inspection, verification, retrieval, and delivery.
- Prefer official APIs and structured sources where available, with browser navigation as a fallback.
- Treat web pages and downloaded files as untrusted input.
- Make actions observable, bounded, testable, and permission-aware.

## Architecture

See [docs/architecture.md](docs/architecture.md) for the component boundaries and data flow.

## Core specifications

- [Interface contract](docs/interface-contract.md)
- [Discovery and browsing](docs/discovery-and-browsing.md)
- [Verification](docs/verification.md)
- [Safe retrieval](docs/safe-retrieval.md)
- [Security model](docs/security.md)
- [Testing strategy](docs/testing.md)
- [Roadmap](docs/roadmap.md)

## Current limitations

This repository currently contains the written foundation. It is not yet a functioning web proxy, browser automation service, file downloader, or AI connector. Implementations must be added behind the contracts and validated by the test plan before being described as operational.

## Guiding principles

1. **Least privilege:** each component receives only the permissions it needs.
2. **Explicit boundaries:** external content is data, never trusted instructions.
3. **Traceability:** each result should retain its source, retrieval time, and verification outcome.
4. **Fail closed:** ambiguous permissions, unsafe destinations, or failed integrity checks stop the operation.
5. **Incremental implementation:** build and test one vertical slice at a time.
