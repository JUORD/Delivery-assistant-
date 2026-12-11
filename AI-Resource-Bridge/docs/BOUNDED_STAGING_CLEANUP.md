# Bounded staging cleanup and stale operation recovery

## Status

The Android native staging inventory, token-only deletion adapter, bounded cleanup executor, and startup stale-operation recovery are implemented in this branch. Startup replays `COMMITTING` resources first, expires stale pre-commit operations, plans and executes staging cleanup, then reconciles quota reservations before reporting local storage ready.

## Native staging inventory

Android exposes only metadata for direct children of the app-private staging directory:

- opaque generated token matching `resource-<random>.part`;
- fixed kind `staging-file`;
- regular-file boolean;
- last-modified timestamp.

It never returns absolute paths, file contents, arbitrary names, or committed-resource locations. Native enumeration ignores entries that fail canonical parent/name checks and caps returned metadata at 4096 entries in deterministic oldest-first order. Symbolic links and path escapes are excluded. The deletion API repeats token and canonical path checks and refuses to delete directories or symlinks.

## Cleanup policy

- Retention age: 7 days.
- Default deletion batch: 32 files.
- Maximum configured batch: 128 files.
- Only regular staging files with valid opaque tokens are eligible.
- Active and recoverable operation tokens are protected.
- The planner sorts oldest first and deterministically breaks ties by token.
- Native deletion revalidates each token immediately before unlinking.
- A failed deletion is reported and retried by a later startup; it does not block the remaining bounded batch.
- Committed resources are outside this API and cannot be deleted by staging cleanup.

The cleanup service fails closed if the SQLite protection query or native inventory fails. It does not guess paths or fall back to broad directory deletion.

## Stale operation recovery

At startup, after replaying `COMMITTING` rows, operations in `AWAITING_APPROVAL`, `DOWNLOADING`, or `VERIFYING` whose last update is at least seven days old are moved to `FAILED` with the sanitized error code `STALE_OPERATION_EXPIRED`. `COMMITTING` is deliberately excluded because it may be the only metadata capable of recovering a verified file after an interrupted rename.

Quota reconciliation runs after this transition and releases reservations for failed operations. Tokens still attached to any active/recoverable operation are excluded from cleanup.

## Limits and non-goals

- This is bounded cleanup of app-private staging files, not deletion of saved resources.
- It does not measure free device storage.
- It is not antivirus scanning or full GLB/image parsing.
- It does not clean arbitrary cache files or user documents.
- The 4096-entry inventory cap means a very large staging directory is processed over multiple app launches.
- Device-level Android filesystem behavior still requires real-device testing.
