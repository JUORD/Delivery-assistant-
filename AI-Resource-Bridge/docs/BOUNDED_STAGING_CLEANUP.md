# Bounded staging cleanup policy

## Status

A pure, deterministic cleanup planner is implemented. It is deliberately not a filesystem deleter and is not yet wired into Android startup. The native listing/deletion adapter and operation-state reconciliation remain required before enabling automatic cleanup.

## Safety rules

- Only entries explicitly classified by the native layer as regular files in the dedicated staging directory are eligible.
- Tokens must match the application-generated `resource-*.part` format. Paths are never accepted.
- Files younger than the retention window are retained.
- Tokens referenced by active or recoverable operations must be passed as protected tokens.
- A bounded batch (default 32, hard maximum 128) prevents cleanup from monopolizing startup.
- Oldest files are selected first, with deterministic tie-breaking.
- Committed resources, directories, symlinks/non-regular entries, malformed tokens, and entries outside the native staging listing are excluded.

## Required native integration

The caller must obtain the staging listing from the native storage module, derive the protected token set from all non-terminal operations (especially COMMITTING), and re-check canonical parent, regular-file status, and token immediately before deletion. A failed deletion is a sanitized per-item result and must not abort unrelated cleanup. Never pass arbitrary paths from JavaScript to native deletion.

## Important limitation

This planner does not prove that a staging file is orphaned. It only identifies old candidates after the caller supplies authoritative native metadata and protected operation tokens. Do not schedule deletion until reconciliation and native revalidation are implemented.
