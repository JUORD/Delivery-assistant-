# Storage quota manager

## Scope

This change introduces a SQLite-backed reservation ledger. It does not silently delete resources and does not claim the configured quota equals the device's free disk space.

## Accounting model

- `usedBytes`: sum of local resources in `AVAILABLE` and `DELETE_PENDING` states.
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

## Integration requirement

The caller must initialize the quota table after database migration, reserve before starting native download, commit only after verified file promotion and database resource transition, and release on failed/cancelled operations. The quota ledger is not yet wired into the download executor or startup recovery in this PR.
