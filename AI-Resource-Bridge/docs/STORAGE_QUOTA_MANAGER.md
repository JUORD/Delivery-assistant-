# Storage quota manager

## Scope

This change introduces a SQLite-backed reservation ledger. It does not silently delete resources and does not claim the configured quota equals the device's free disk space.

## Accounting model

- `usedBytes`: sum of local resources in `AVAILABLE`, `DELETE_PENDING`, and `QUARANTINED` states. Quarantined files still occupy disk space and therefore remain charged to the quota.
- `reservedBytes`: sum of active `RESERVED` download reservations.
- `availableBytes`: configured application quota minus used and reserved bytes.
- A reservation is created before a download starts, inside an exclusive SQLite transaction.
- Concurrent reservations serialize through SQLite's exclusive transaction API, so two operations cannot both claim the same remaining capacity.
- Usage and reservation totals in a quota snapshot are read within one exclusive transaction, avoiding mixed snapshots across concurrent state changes.
- Capacity comparisons use subtraction-based bounds and reject invalid aggregate totals rather than relying on potentially unsafe integer addition.
- Reservations are idempotent only for the same operation ID and exact byte count.
- Commit verifies actual bytes do not exceed the reservation; unused reserved capacity is released by changing the reservation out of RESERVED state.
- Release affects only active reservations.

## Limits

- Default quota: 512 MiB.
- Configurable quota maximum: 2 GiB.
- Single reservation maximum: 50 MiB, matching the native transport limit.
- Callers must reserve the trusted inspected size cap, not a model-supplied untrusted size.
- A reservation must be released on cancellation/failure, or reconciled at startup if its operation is terminal.

## Lifecycle integration

- Local-storage initialization creates the quota ledger after the resource schema migration.
- Startup first recovers interrupted `COMMITTING` resources, then reconciles reservations against terminal SQLite operation/resource states, and only then reports storage ready.
- The download service reserves the inspected maximum byte count before starting the approved download.
- Failures before `COMMITTING` release the reservation and mark the operation failed.
- The reservation is committed only after native promotion and the SQLite `AVAILABLE` transition both succeed.
- If the app stops after `AVAILABLE` but before quota commit, startup reconciliation commits the reservation. Failed/cancelled operations release their reservations. In-flight operations are deliberately left reserved.
- If the quota ledger commit fails after a resource is already `AVAILABLE`, the service returns the usable resource with `quotaReconciliationPending: true`; it does not delete or misreport the committed file.

This is application-quota accounting, not a measurement of device free space. In-flight interrupted operations in AWAITING_APPROVAL, DOWNLOADING, or VERIFYING are now marked FAILED after seven days during startup; quota reconciliation then releases their reservations. COMMITTING remains excluded from stale expiry and is recovered first.
