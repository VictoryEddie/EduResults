# Phase 2 migration preflight runbook

Status: WP2.2 tooling and procedure only. Production migration, production repair, and backup execution remain WP2.5 work.

## Safety boundary

`scripts/phase2-assignment-preflight.cjs` is an offline, reservation-focused component of the eventual migration readiness report. It reads a bounded JSON snapshot and does not initialize a Firebase client. Its report is explicitly marked `reportKind: "legacy-assignment-reservation-preflight"` and `scopeComplete: false`; it must not be treated as the full readiness gate defined in the frozen specification. It hashes record identifiers and excludes names, emails, student data, scores, remarks, credentials, and tokens.

Report generation is read-only for every source. Repair apply is restricted in code to `synthetic` or `emulator` input whose project ID is exactly `demo-eduresults`. It additionally requires a matching control record with `maintenanceLock: true`, `phase: "maintenance"`, and the readiness `runId`. The only apply-capable repairs before WP2.3 are creation or canonical-key normalization of an unambiguous legacy class reservation. Output files use create-only semantics and cannot overwrite an existing file.

## Snapshot contract and dry run

The input JSON contains `metadata`, the migration `control`, `teachers`, and `reservations`. A separate read-only export adapter may later produce this shape for staging or production; it must keep raw production identifiers and personal data out of the checked-in workspace. The offline command is:

```powershell
node scripts/phase2-assignment-preflight.cjs --input <snapshot.json> --report <report.json> --plan <plan.json>
```

For a disposable emulator/demo snapshot only, add `--apply-output <repaired.json>`. Re-run preflight on that output and require zero unexpected blocking issues. Delete raw snapshots and generated reports after their review evidence has been reduced to aggregate counts and fingerprints.

The report detects missing class names/reservations, case-variant reservation keys, normalized-name collisions, owner or stored-class conflicts, multiple reservations per teacher, and orphan reservations. Blocking issues are never guessed or silently merged. Its `reservationReadyAssignments` count means only that these reservation checks passed; it does not assert complete migration readiness for rosters, subjects, results, notifications, Auth, or configuration.

## Backup and restore validation procedure (WP2.5 execution)

1. Record the intended Firebase project, database, storage location, operator, change ticket, tool versions, and UTC start time. A second operator verifies the project identity.
2. Enable the maintenance lock and prove all affected application/server writers reject mutations. Do not rely on a UI banner alone.
3. Start a managed Firestore export to a new, access-restricted location. Record the operation ID and immutable object generation/version metadata. Do not reuse an earlier export path.
4. Wait for successful completion and inventory all required collection groups: teachers and their students/subjects, class assignments, results/terms, notification records, account-removal markers, audit records, and migration-control records. Compare document counts with the preflight snapshot.
5. Restore the export into a separate recovery project/database, never over production. Run the same sanitized preflight against the restore and require matching aggregate counts and evidence fingerprint. Sample only opaque IDs; do not put personal or result data in logs.
6. Exercise authenticated teacher, parent, admin, and notification read paths in the isolated recovery environment. Keep external delivery disabled.
7. Record export completion, inventory comparison, restore target, restore preflight fingerprint, validation results, and approvers. A completed export without an isolated restore validation is not a verified backup.

## Maintenance lock procedure

1. Precondition: reviewed preflight report, approved repair plan, verified backup/restore evidence, rollback owner, and a fixed change window.
2. Transactionally set the control record to `maintenanceLock: true`, `phase: "maintenance"`, and the approved `runId`.
3. Verify teacher/admin mutations, background publications, reservation changes, account cleanup, and migration writers fail closed or pause. Parent reads use only the last verified source described in the frozen specification.
4. Re-run preflight after lock acquisition. If its fingerprint differs from the approved report, stop and regenerate the plan.
5. Execute only the approved package. For WP2.2 this means offline/emulator dry runs; production apply is prohibited.
6. Reconcile counts and issue fingerprints. On failure, leave the lock in `blocked`, preserve evidence, and follow the reviewed restore/rollback decision; do not improvise manual Firestore edits.
7. Unlock only after verification succeeds and the owner records the result. Update the control record atomically; workers must re-read it before resuming.

## WP2.2 exit evidence

- `node --test tests/phase2-assignment-preflight.test.cjs`
- A synthetic CLI dry run produces a sanitized report and plan, applies only to a demo snapshot behind the fence, and reconciles cleanly.
- The full readiness analyzer and a production read-only adapter/run are intentionally not represented as complete by this package. Production conflict counts and non-reservation readiness checks remain explicit open gates before WP2.2 can be declared operationally complete; no production migration has started.
