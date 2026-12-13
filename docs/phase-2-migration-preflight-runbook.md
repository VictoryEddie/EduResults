# Phase 2 migration preflight runbook

Status: WP2.2 tooling and procedure only. Production migration, production repair, and backup execution remain WP2.5 work.

## Safety boundary

`scripts/phase2-assignment-preflight.cjs` is the offline migration readiness analyzer. Complete snapshots produce `reportKind: "class-assignment-readiness"` and `scopeComplete: true`; older reservation-only fixtures remain explicitly marked incomplete. Reports hash record identifiers and exclude names, emails, scores, remarks, credentials, and tokens.

`scripts/phase2-readiness-snapshot.cjs` is the separate read-only Firebase adapter. It uses paginated reads, requires an explicit project/source/output, and requires `--confirm READ_ONLY:<project>` before a production read. It has no write or repair code. Raw snapshots contain protected source data, are created with restricted permissions and must remain outside version control.

Report generation is read-only for every source. Repair apply is restricted in code to `synthetic` or `emulator` input whose project ID is exactly `demo-eduresults`. It additionally requires a matching control record with `maintenanceLock: true`, `phase: "maintenance"`, and the readiness `runId`. The only apply-capable repairs before WP2.3 are creation or canonical-key normalization of an unambiguous legacy class reservation. Output files use create-only semantics and cannot overwrite an existing file.

## Snapshot contract and dry run

The adapter command is:

```powershell
node scripts/phase2-readiness-snapshot.cjs --project <project> --source <emulator|staging|production-read-only> --output <snapshot.json> [--confirm READ_ONLY:<project>]
```

The offline analyzer command is:

```powershell
node scripts/phase2-assignment-preflight.cjs --input <snapshot.json> --report <report.json> --plan <plan.json>
```

For a disposable emulator/demo snapshot only, add `--apply-output <repaired.json>`. Re-run preflight on that output and require zero unexpected blocking issues. Delete raw snapshots and generated reports after their review evidence has been reduced to aggregate counts and fingerprints.

The complete report covers assignment reservations, account/Auth state, removed and cleanup-pending teachers, timezone configuration, rosters, subjects, results and notification ownership/delivery uncertainty. Blocking issues are never guessed or silently merged.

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
- `node --test tests/phase2-readiness-fixtures.test.cjs` covers every frozen blocking issue with synthetic data.
- `npm run test:phase2:emulator` runs the database-backed snapshot, fenced repair, reconciliation and restore-validation journey against `demo-eduresults` only.
- A synthetic CLI dry run produces a sanitized report and plan, applies only to a demo snapshot behind the fence, and reconciles cleanly.
- The full analyzer and read-only adapter are implemented, but no production read has been run. Production conflict counts therefore remain an explicit open gate before WP2.2 can be declared operationally complete; no production migration has started.

### 2026-12-13 dry-run record

- Synthetic fixture matrix: PASS, 38 tests, including one regression for each frozen blocking issue plus duplicate-notification precedence.
- Firestore emulator journey: PASS. One missing legacy reservation was planned and applied behind the matching maintenance fence; the re-read report had zero blocking issues.
- Unrelated-state check: the complete before/after snapshot was identical after removing only the approved reservation delta.
- Failure injection: mismatched maintenance run ID, stale teacher evidence, and a newly introduced class-name collision were rejected before mutation by a fresh live readiness fingerprint plus transaction-time target checks.
- Normalization repair: case/spacing-variant legacy reservation evidence reconciled through the same NFKC and whitespace rules as preflight.
- Restore validation: the repaired reservation was deleted, restored from the synthetic backup representation and produced the identical readiness fingerprint.
- External effects: no SMTP/email worker, production Firebase project, deployment or push was used.

### 2026-12-13 production read-only preflight

- Verified project: `eduportal-70f70`; source: `production-read-only`.
- Command shape: `node scripts/phase2-readiness-snapshot.cjs --project eduportal-70f70 --source production-read-only --output <protected-temp-path> --confirm READ_ONLY:eduportal-70f70`, followed by the offline analyzer. The raw snapshot was stored outside the repository and was not committed.
- Run ID: `99703e7d-26bf-4cc3-962c-b71fb6182209`.
- Sanitized report fingerprint: `6ce9304f6b5f70cba912e6e9ae3b156ba4b6886ab02d22f2f24c8f6c689ee0c3`.
- Inventory: 4 teachers, 4 projected classes, 39 students, 41 subject records, 418 result terms, 0 reservations, 0 notification jobs and 0 archived result/student records.
- Readiness: 0 ready assignments, 4 blocked assignments, 10 unique blocking issues, 0 warnings; no issue rows were truncated.
- Blocking classifications: 4 `MISSING_RESERVATION` (safe proposal recorded but not applied), 4 `MISSING_ACCOUNT_STATUS`, 1 `INVALID_TERM_KEY`, and 1 `TIMEZONE_MISSING`.
- Unresolved work: configure timezone; review and correct the invalid legacy term key; establish verified account statuses; and defer production reservation repair until an authorized later package with backup/maintenance controls.
- Limitations: the report records current observed state only. It does not authorize or prove backup, restore, migration, repair, deployment, email delivery or ongoing absence of concurrent changes.
- Production effects: read operations only. No backup, repair, migration, deployment, email or push was performed.
- Verification: focused preflight and fixture tests passed 60/60; the complete suite passed 125/127 with 2 intentional skips; type checking passed; lint completed with 0 errors and 8 existing `no-img-element` warnings; `git diff --check` passed.
- Independent review: `/root/wp22_production_gate_review` reviewed the complete analyzer, sanitized production report, production isolation and repair guards read-only on 2026-12-13. Result: PASS with no blocking findings. The reviewer noted that external Firebase audit history cannot be independently reconstructed and the report remains a point-in-time observation.
