# Committed Resource Deletion

## Lifecycle

A deletion is initiated only by the application's explicit user-confirmation handler through
`deleteAfterUserConfirmation(localResourceId)`. The service first changes the SQLite resource
state from `AVAILABLE` to `DELETE_PENDING`; lookups therefore stop exposing the resource
before any filesystem mutation begins.

The native Android layer accepts only an opaque local resource identifier plus the stored
extension, media type, byte count, and SHA-256 digest. It derives the one permitted filename
inside the app-private resource directory. It never accepts a caller-provided path.

Before unlinking, native code checks the canonical parent/name, regular-file status, byte count,
format signature, and SHA-256. If the file is absent, deletion is treated as idempotent success.
If any identity or integrity check fails, native code returns `IDENTITY_MISMATCH` and leaves
the file untouched; the metadata is moved to `QUARANTINED`.

After successful deletion, SQLite moves the resource to `MISSING` rather than physically
removing its metadata row. This tombstone preserves provenance and operation foreign keys.
Quota accounting excludes `MISSING` rows and therefore releases the resource's used bytes
only after deletion completion is durably recorded.

## Crash recovery

Startup scans `DELETE_PENDING` rows after COMMITTING resource recovery and before quota
reconciliation. It retries native deletion using the exact stored identity metadata. If the
process died after unlink but before the SQLite transition, the missing-file result completes
the transition safely. Native or database errors leave the row pending for another startup.
Identity mismatches are quarantined, never force-deleted.

## Guarantees and limits

- No arbitrary paths or filenames cross the native bridge.
- The model-facing identifier is opaque; absolute filesystem paths are never returned.
- The native layer refuses to delete content whose size, format, or digest differs from SQLite.
- A failed deletion remains quota-accounted as `DELETE_PENDING`.
- The feature does not silently delete `QUARANTINED`, `COMMITTING`, or `AVAILABLE` files.
- The application UI must call the service only after a clear, explicit user confirmation.
- Real-device filesystem behavior still requires Android device validation.
