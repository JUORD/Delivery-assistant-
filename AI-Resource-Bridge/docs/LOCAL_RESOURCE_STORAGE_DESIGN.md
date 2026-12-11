# Local Resource Storage and Atomic Promotion Design

## Status

Partially implemented foundation. Expo SDK 58 compatible `expo-sqlite` and `expo-file-system` dependencies, the version-1 migration, a typed SQLite repository, an approval-to-promotion coordinator, and Android app-private atomic promotion are implemented. A recovery service now replays `COMMITTING` rows, and native promotion is idempotent when the rename completed but the SQLite `AVAILABLE` transaction did not. The Android app startup now runs the schema migration and recovery pass before reporting local storage ready. Verified lookup also checks file containment, signature, size, and SHA-256, and moves missing/corrupt rows out of `AVAILABLE`. SQLite quota reservations are now initialized at startup, reserved before the approved download, committed after the resource becomes `AVAILABLE`, and reconciled after startup recovery. Bounded staging-file deletion and stale pre-commit operation recovery are now implemented: startup protects active/COMMITTING tokens, fails pre-commit operations older than seven days, and deletes only old regular staging files through the native token-validated API. Deletion reconciliation for committed resources and a consumer-safe content handle remain outstanding. Do not treat this foundation as a production-complete local-resource library.

## Goals

- Keep downloaded bytes in app-private storage.
- Never expose a partial download as an available resource.
- Make metadata and file state recoverable after process death.
- Bind every committed resource to its inspected source and user-approved download parameters.
- Keep model-visible identifiers opaque and avoid exposing local filesystem paths.

## Storage layout

Use an app-private directory with separate staging and committed areas:

- `cacheDir/delivery-assistant/resource-downloads/`: native temporary staging files; never returned by `get_local_resource`.
- `filesDir/delivery-assistant/resources/`: committed files; only files with a matching `AVAILABLE` database row are visible.
- `filesDir/delivery-assistant/resources/.quarantine/`: files whose metadata, signature, or integrity state is uncertain.

Generate filenames from an application-owned random local resource ID, not from remote filenames or URL paths. Keep the original display name only as sanitized metadata. Do not use external/shared storage for this pipeline.

## SQLite metadata model

The implementation uses `expo-sqlite`, enables foreign keys, and uses parameterized statements. The current tables are:

### `resources`

- `local_resource_id TEXT PRIMARY KEY` — opaque app-generated ID.
- `candidate_id TEXT NOT NULL`
- `source_id TEXT NOT NULL`
- `source_url TEXT NOT NULL` — exact inspected URL; restrict access to trusted app code.
- `display_name TEXT NOT NULL`
- `media_type TEXT NOT NULL`
- `extension TEXT NOT NULL CHECK(extension IN ('glb','png','jpg','jpeg'))`
- `byte_size INTEGER NOT NULL CHECK(byte_size > 0)`
- `sha256 TEXT NOT NULL`
- `relative_path TEXT NOT NULL UNIQUE` — app-relative path, never an arbitrary absolute path.
- `state TEXT NOT NULL CHECK(state IN ('STAGING','VERIFYING','COMMITTING','AVAILABLE','MISSING','QUARANTINED','DELETE_PENDING'))`
- `created_at INTEGER NOT NULL`
- `updated_at INTEGER NOT NULL`
- `verified_at INTEGER`
- `last_error_code TEXT`

### `download_operations`

- `operation_id TEXT PRIMARY KEY`
- `candidate_id TEXT NOT NULL`
- `local_resource_id TEXT`
- `staging_file_token TEXT` — opaque native staging filename token retained only while the operation is COMMITTING, so startup recovery can retry promotion; never an absolute path.
- `state TEXT NOT NULL CHECK(state IN ('AWAITING_APPROVAL','DOWNLOADING','VERIFYING','COMMITTING','COMPLETED','FAILED','CANCELLED'))`
- `expected_extension TEXT NOT NULL`
- `max_bytes INTEGER NOT NULL`
- `approval_consumed_at INTEGER`
- `created_at INTEGER NOT NULL`
- `updated_at INTEGER NOT NULL`
- `error_code TEXT`

Store no approval token in SQLite. Approval is ephemeral, in-memory, one-time state. Never store auth headers, cookies, provider credentials, or secrets in these tables.

## Atomic promotion protocol

Filesystem operations and SQLite transactions cannot form one cross-system atomic transaction. Use a recoverable state machine instead:

1. Create a `download_operations` row in `AWAITING_APPROVAL`.
2. Obtain explicit user approval and consume the one-time approval token immediately before starting the native download.
3. Insert/update operation state to `DOWNLOADING`; stream bytes to a uniquely named staging file.
4. On completion, move to `VERIFYING`; validate response metadata, extension, file signature, byte count, and streaming SHA-256.
5. Flush and close the staging file. Ensure it resides on the same filesystem/volume as the committed directory.
6. In a short SQLite transaction, create the resource row in `COMMITTING` with its generated local ID and intended relative path; set operation to `COMMITTING`.
7. Atomically rename/move the verified staging file to its final unique path. Never overwrite an existing file.
8. In a second SQLite transaction, mark resource `AVAILABLE` and operation `COMPLETED`.
9. Only `AVAILABLE` rows whose committed file exists and whose relative path resolves within the app-private resource directory may be returned by `get_local_resource`.

If the process stops between steps 6 and 8, `createLocalResourceRecoveryService` reads the `COMMITTING` rows and calls the native idempotent promotion method. If only staging exists, it revalidates and renames it. If the final file already exists and staging is absent, it rechecks signature, byte count, and SHA-256, then returns the same promotion result. Only after that result matches the stored metadata does the recovery service call the transactional `markAvailable`. If any step fails, the row remains `COMMITTING` with its opaque staging token for a later retry. Never infer availability from file existence alone.

## Path and file integrity rules

- Resolve only application-generated relative paths beneath the designated resource directory.
- Reject path separators, `..`, absolute paths, symlinks, and unexpected canonical paths in any externally influenced filename.
- Generate opaque filenames; do not trust a remote `Content-Disposition` filename as a path.
- Use same-volume atomic rename semantics. If the platform cannot guarantee atomic promotion, do not silently fall back to copy-and-delete while claiming atomicity; implement a verified copy protocol with an explicit non-atomic state instead.
- Recompute SHA-256 during recovery before promoting a `COMMITTING` file to `AVAILABLE`.
- The current GLB/PNG/JPEG checks are shallow format identification, not full decoding or sandboxed parsing.

## Cleanup and quotas

- Enforce a total app-private storage quota with SQLite reservations before download, plus the native per-download size limit during streaming. The current reservation ledger is application quota accounting, not device free-space measurement.
- Expire stale pre-commit operations after seven days and delete old regular staging files using a bounded native listing/deletion API. COMMITTING tokens are protected for recovery.
- Never delete an `AVAILABLE` file as ordinary staging cleanup.
- For deletion, mark `DELETE_PENDING`, delete the file, then delete/update the metadata row. Reconcile interrupted deletions on startup.
- Keep cleanup bounded per launch so a large stale directory cannot block app startup.
- Record sanitized error codes only; never persist raw exception messages, remote response bodies, or secrets.

## Query contract

`get_local_resource(localResourceId)` must:

1. Validate the opaque local ID.
2. Query only a row in `AVAILABLE`.
3. Ask the native verifier to resolve the generated filename under the app-private root and verify containment.
4. Confirm the file exists and has the recorded size.
5. Revalidate the allowed signature/MIME and recompute SHA-256.
6. On missing/corrupt/mismatched files, move the row to `MISSING` or `QUARANTINED` and return no resource.
7. Return structured metadata and a relative app-owned identifier; a consumer-safe content handle/URI is still required. Never expose arbitrary filesystem paths to the model.

## Required tests before production

- Successful stream → validation → promotion → SQLite `AVAILABLE`.
- Process interruption at every state transition and deterministic startup recovery.
- Staging cleanup never removes committed resources.
- Native staging listing excludes symlinks/path escapes, returns metadata only, and caps each inventory at 4096 entries; deletion revalidates the opaque token and canonical path.
- Startup order: recover COMMITTING rows → fail stale AWAITING_APPROVAL/DOWNLOADING/VERIFYING operations → bounded staging cleanup → quota reservation reconciliation.
- No partial file is returned by local lookup.
- Duplicate names and concurrent downloads receive unique local IDs and filenames.
- Path traversal, absolute path, symlink, and canonical-path escape attempts are rejected.
- File corruption, size mismatch, and SHA mismatch quarantine the file.
- Disk full, permission denial, cancellation, and app termination clean up safely.
- SQLite transaction failures before and after rename recover without false availability.
- Quota enforcement under concurrent downloads, reservation release on pre-commit failure, and startup reconciliation after a crash between `AVAILABLE` and quota commit.
- Deletion interruption and cleanup idempotency.

## Implementation sequence

1. [Partially complete] Add and pin `expo-sqlite` compatible with the project's Expo SDK and implement the version-1 schema migration.
2. [Partially complete] Add schema migrations and typed repository methods for operation creation, conditional state transitions, commit preparation, AVAILABLE promotion metadata, and recovery queries.
3. [Partially complete] Implement the Android native promotion primitive and app-private path validation. The application-level adapter validates opaque identifiers and metadata; the Android module enforces app-private canonical paths.
4. [Partially complete] Native streaming writes into a controlled staging directory and returns opaque staging tokens; a native promotion method now moves validated files into the private resources directory.
5. [Partially complete] Implement the recoverable promotion state machine and idempotent recovery for the rename/SQLite gap.
6. [Partially complete] Connect the trusted approval callback to the gate, consume immediately before download, and coordinate download/verification/promotion/AVAILABLE transitions.
7. [Partially complete] Invoke schema migration, quota ledger initialization, resource recovery, stale pre-commit operation expiry, bounded native staging cleanup, and quota reconciliation automatically during app startup. Deletion reconciliation for committed resources remains.
8. Add Android device tests for process death, disk errors, rename behavior, and concurrent downloads.

## Security boundary

A database row is not proof that a file is safe, and a file on disk is not proof that it is approved or complete. Availability requires both a valid committed file and a matching `AVAILABLE` record. Parsing/importing 3D assets remains a separate sandboxed subsystem and is outside this storage design.