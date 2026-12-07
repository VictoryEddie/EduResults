# Recovery, administration, reports, cleanup, and regression coverage

Scope: complete the five agreed areas without redesigning the interface, changing hosting, or migrating the database. The earlier security repair remains in place.

## 1. Account recovery

**Before:** A successful Firebase Auth signup followed by a lost network response or rejected profile write could strand the user. Retrying signup produced “email already in use.” Verification delivery errors could leave Firebase signed in without a server session. Password reset could reveal whether an email exists.

**Now:** Shared registration logic authenticates an existing account with its password before resuming profile creation. The profile endpoint handles a completed retry without overwriting fields, consuming another key, or writing another registration audit. Failures retain the identity for recovery rather than deleting it after an uncertain commit. Registration always signs out; login signs out unless a server session was established. Verification throttling and delivery failures give distinct recovery instructions. Password-reset responses do not reveal account existence, and inboxes are normalized.

Primary code: `lib/authFlows.ts`, `lib/apiClient.ts`, `app/api/create-profile/route.ts`, teacher/parent registration, login, and password-reset pages.

## 2. Administrative operations

**Before:** Parent creation wrote Auth, the profile, and audit separately. Teacher creation could delete an Auth identity after an ambiguous database failure. Removal wrote the audit after deleting records and swallowed Auth failures, so the interface could report failure after a successful deletion or hide incomplete cleanup.

**Now:** Both roles share one account-management service. A private provisioning record stores a random UID before Auth creation. Retrying resumes that identity without adopting another account or resetting a password. Profile/class/audit writes are transactional. An account recreated after removal gets a fresh UID, so the old identity is not revived.

Removal atomically archives teacher students, releases the class reservation, removes the profile, creates an actor-bound audit, and records a private removal marker. Auth cleanup follows separately. A transient cleanup failure returns successful access removal with `authCleanupPending`; the pending identity remains visible in the administrator list after reload and permits retry without duplicate archival or audit entries. A removed identity cannot recreate its own profile while cleanup is pending.

Class changes reserve names case-insensitively and avoid duplicate events for no-op retries. Student reassignment preserves historical class/author snapshots and tolerates a repeated successful request. Mutation handlers release loading state on network errors.

New private collections: `accountProvisioning` and `removedAccounts`. Neither stores passwords. Existing default-deny Firestore rules prevent browser access.

Teacher removal supports up to 200 active students per transaction; larger operations fail before mutation and require a partitioned archival workflow.

## 3. Consistent results and exports

**Before:** Preview and bulk export recomputed rankings while print/parent screens could use published positions. Exports used the current teacher/class or URL hints instead of historical result data. Different screens trusted stored derived totals and grades. A failed download could leave the export button loading indefinitely.

**Now:** `lib/reportData.ts` and `lib/reportClient.ts` provide shared report data for teacher preview, print, bulk export, and parent viewing. Published reports use their saved rank and class size; drafts use a provisional rank. Scores are validated and totals/grades are recalculated consistently. Historical class and teacher names take precedence over current account details. Parent downloads use authenticated database records instead of query-string names/classes. CSV, XLSX, and PDF normalize scores through the same validation before generating output.

Shared average calculations use two decimal places. Term selection parses the full academic-year key and uses actual First/Second/Third Term ordering rather than document order. Parent result/comparison queries and teacher dashboard queries are keyed by identity and selection, preventing a previous selection's request from replacing the current result. Save/export handlers check the selected assessment before applying an asynchronous response. Export loading state is released on failures.

The PDF tests inspect the data passed to the renderer; they do not establish visual print or PDF layout quality. Existing layouts and styling were preserved.

## 4. Code cleanup

Unused imports, inactive state, and unused callback parameters were removed. Hook dependency warnings were resolved through stable callbacks and identity/term-specific queries. Archived scratch files are excluded from active application linting. No lint rule was relaxed to hide an application error.

ESLint is down from the previous 47 warnings to **8 warnings, zero errors**. All eight remaining warnings concern existing `<img>` optimization. They were reviewed and left outside the requested logic-only work; no image, font, or layout changes were made.

## 5. Verification

The current local regression suite contains **53 passing tests** plus one Firestore emulator integration test that is skipped by the ordinary Node command when `FIRESTORE_EMULATOR_HOST` is absent. Most tests use synthetic local Firebase Auth, Firestore, and mail substitutes; the separate rules test uses real Firebase Admin and client SDKs against a loopback Firestore emulator.

Added coverage includes:

- Interrupted signup recovery, wrong-password denial, verification throttling, failed session responses, and normalized/non-enumerating password resets.
- Admin creation recovery, refusal to adopt unrelated identities, fresh UIDs after recreation, deletion rollback, cleanup retries, and removed-profile resurrection denial.
- Case-insensitive class conflicts, transactional audit failures, reassignment retries, and ordinary/demo denial on admin mutation routes.
- Identical teacher/parent historical report data, published versus provisional rankings, canonical class summaries, academic-year/term ordering, CSV/XLSX/PDF score consistency, zero scores, and CSV formula protection.

TypeScript passes, and ESLint reports zero errors with eight existing image-optimization warnings. The earlier Google Inter build blocker was resolved by switching to the documented local/system font stack. No production deployment or live-data migration was performed. Actual mail delivery and deployed Firestore permissions still require staging verification; the browser history suite has historical passing evidence but its 2026-12-06 rerun was blocked during demo login by external Firebase fetch failure.

## Login session timing correction

Firebase auth observers now wait for registration or login to finish before requesting the server profile. Regular and demo teacher/parent logins use the same transition guard; overlapping attempts are rejected, stale observer results are ignored, and failed demo sessions sign Firebase out before releasing the guard. This prevents the observed profile request from racing the session-cookie POST without weakening server authorization. Four regression cases cover delayed regular/demo sessions, failed-demo cleanup, and overlapping attempts. The final 2026-12-06 verification is recorded below. Console Ninja websocket logging is separate from this fix.

## Final authentication and logout review — 2026-12-06

Status: **RESOLVED locally, with external emulator/browser rerun limits recorded below.**

- A separate read-only `gpt-6.2-astra` reviewer inspected authentication restoration, Firebase overrides, emulator evidence, logout failure, and browser history. It found origin-local logout state was not durable across new tabs, account replacement did not invalidate already-open dashboards, stale validation responses could reveal an old document, and the Force Log Out history fixture did not deterministically exercise its claimed path.
- Logout now stores a terminal marker in both tab and origin storage before cleanup. A successful new login clears it. Receiving tabs hide and clear their own protected state without rewriting shared storage, so a delayed old notification cannot poison a newer login.
- Successful and partially failed session replacements notify other tabs. Protected views revalidate the exact UID or admin email on account-change messages and window focus. Validation is fail-closed, bounded to three seconds, generation-checked, and rechecks the terminal marker after awaiting the server.
- The Force Log Out browser fixture now retains a genuinely previous protected entry and deliberately creates the dashboard error that exposes the forced action.
- The reviewer rechecked the corrections and reported no remaining material finding. Its independently rerun focused suite passed 9 of 9 tests.

Final local evidence:

- `npm test`: 54 total, 53 passed, 1 skipped because `FIRESTORE_EMULATOR_HOST` is unset.
- Focused authentication/logout/history checks: 9 passed, 0 skipped.
- `npm run typecheck`: passed.
- `npm run lint`: 0 errors, 8 pre-existing `<img>` optimization warnings.
- `npm audit --omit=dev`: 0 vulnerabilities using the live registry.
- `npm ls @grpc/grpc-js protobufjs --all`: resolved `@grpc/grpc-js` 1.14.7 and `protobufjs` 7.6.6 through Firebase client, Admin, and tooling ownership paths.
- Firestore emulator rerun: **BLOCKED** on this machine because Java is not installed. The test source covers ten denied operations and four allowed client operations using real SDKs and synthetic emulator claims; it does not prove Firebase Auth issuance or deployed-rule behavior.
- Edge logout/history rerun: **BLOCKED before the first login completed** because the configured live demo Firebase fetch failed, then the harness timed out waiting for `/teacher/dashboard`. This is not a browser-journey pass. Historical passing evidence remains useful but does not replace this failed current rerun.

## Reconciliation finding remediation — 2026-12-07

Status: **RESOLVED locally, with external emulator/browser/SMTP limits recorded below.**

- Login and logout cookie mutations are serialized across tabs with an origin-wide browser lock. Logout events carry their marker and are ignored after a newer login clears it; unsupported browsers fail closed for login while logout still conceals data and attempts server revocation.
- Teacher profile documents are client-readable only by their owning teacher identity; parent reports use the historical teacher snapshot already stored with the result.
- Admin self-registration reserves the normalized email deterministically and commits the admin record with its audit entry in one transaction.
- Ranking compares the same two-decimal aggregate displayed in reports.
- SMTP acceptance and Firestore receipt recording are separate outcomes. Jobs are revalidated immediately before dispatch, unresolved sends remain visibly pending, and terminal states cannot be downgraded or automatically retried.
- Pending Authentication cleanup is returned by the admin APIs and remains visible after reload for an explicit retry.
- Republishing after a guardian change creates the current recipient's job and cancels only stale, definitely-unsent work. Returning to an earlier guardian safely reactivates only their unsent job.
- The teacher publication UI treats queue or receipt uncertainty as a warning even when no recipient is classified as failed.

Final evidence: the regression suite has 64 passing tests and one Firestore-emulator skip; the production build and TypeScript pass; ESLint reports zero errors and the same eight existing image warnings. A separate read-only `gpt-6.2-astra` reviewer found cross-tab and notification race defects, which were corrected and rechecked. Firestore-emulator execution remains blocked because Java is not installed. Real SMTP delivery, deployed Firestore rules, and live two-tab browser timing were not exercised. No deployment, migration, or remote push was performed.
