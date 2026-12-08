# Security and logic repair record

Scope: repair the reviewed authentication, permissions, data integrity, calculation, performance, and maintenance issues. Existing visual layout, branding, components, and styles are preserved. Accessibility/design refinements are deferred as requested.

## Implemented

| Area | Result |
| --- | --- |
| Demo login | Exact identity allowlist, demo token claim, server/rules write denial, legacy demo-admin protection |
| Teacher admission | Server validation and transactional one-use access keys/class reservations; admin creation uses the same class reservation |
| Parent identity | Email verification required; signed identity rather than mutable profile email controls links |
| Database rules | Canonical deployable rules/indexes inside the app; root configuration corrected; obsolete rules fail closed |
| Draft privacy | Parents can only read explicitly published results through the current student link |
| Parent reassignment | Old cached result email no longer grants access |
| Student archival | Server transaction combines archival, active-record removal, and authenticated audit entry |
| Result saves | Server validation and recalculation; merged updates preserve history/promotion; edits return to draft |
| Sessions | Role-specific verification, revocation checks, opposite-cookie cleanup, identity consistency, admin logout revocation |
| Ranking | Entire class cohort, deduplicated selected IDs, competition ties, authoritative derived totals |
| Auditing | Browser-authored audit submissions disabled; sensitive mutations create their own actor-bound audit entries |
| Notifications | Durable claimed delivery jobs; safe retries; publication/audit atomicity; stale recipient/revision checks |
| Read efficiency | Parent counts aggregated once; parallel class result reads rather than sequential waterfalls |
| Grade consistency | Shared grade thresholds including E for 40–49 |
| Async correctness | Cancelled stale result fetches; assessment saves require the loaded student/term to match |
| Maintenance | Explicit error types replace lint errors; safe CSV formula text; setup and recovery documentation; Node regression tests |

The application retains its existing API route contracts to avoid an unrelated Server Actions migration during the security repair.

## Verification

- Before/after proof: the real-account demo-token test, teacher-admission-without-key test, and unverified-parent-session test all fail against the original checked-in route handlers (HTTP 200 instead of 403), and pass against the repaired handlers.
- Route and policy tests use local substitutes for Firebase and SMTP. Their Firestore substitute checks that reads precede writes and that failed transactions do not leave partial mutations. This is useful regression coverage, not a claim of production integration coverage.
- An additional rules integration test exercises real Firebase SDK access against the local Firestore emulator: legitimate reads, draft denial, unverified identity denial, forged profile email denial, direct write denial, demo write denial, and old-parent revocation.
- This machine has no usable Java/Firestore emulator, so that integration test is explicitly skipped locally. Run it before deploying the rules.
- The production build cannot fetch the existing Inter font from Google Fonts in this execution environment. No fonts or visual styles were changed to bypass that failure.

## Operational limits and remaining verification

- No live Firebase data, users, indexes, credentials, or deployed rules were modified. The fixes take effect remotely only after an authorized rollout.
- Existing unauthorized teacher profiles must be inspected administratively. Existing unverified users must verify and sign in again. Auth account creation and Firestore are separate services: registration failures retain the Auth identity for password-authenticated recovery rather than risking deletion after a successful commit. See WORKFLOW_FIXES.md for the subsequent recovery implementation.
- The system still uses email-based linkage. It now binds that email to a verified identity and a server-managed student record. A future transition to explicit parent UIDs would require a separately planned data migration.
- Notification delivery is retried by republishing; no worker or scheduler was added. SMTP has an unavoidable ambiguous crash window after sending and before persisting success.
- Production rate limiting requires Redis configuration. Public demos require a separate sample-data project.
- Build success, live mailbox verification/delivery, deployed rules, backup restoration, load performance, and browser journeys still need staging verification.

## First repair check results

- Node regression tests: 22 passed; one emulator integration test skipped because no local Firestore emulator/Java runtime is available.
- TypeScript: passed with strict settings and no emitted files.
- ESLint: zero errors, 47 remaining warnings (mainly existing unused state/imports, hook dependencies, and image optimization advice). Visual changes were intentionally excluded.
- Historical production-build blocker: Google Inter retrieval failed at this checkpoint; later resolved by the local/system font correction and the final build below.
- Git whitespace check: passed.


## Subsequent workflow completion

See `WORKFLOW_FIXES.md` for the five-area follow-up. The current local regression suite has 43 passing tests plus one skipped emulator integration test. TypeScript passes; ESLint has zero errors and eight existing image-optimization warnings. Earlier unused-code and hook-dependency warnings have been resolved. Production verification limitations remain.

## Phase 1A dependency and production-readiness closure — 2026-12-03

Status: **COMPLETE for the approved local Phase 1A scope as of 2026-12-05**. Privacy, export, cache/logout, demo maintenance, runtime/dependency, emulator, browser-journey, and independent-review gates are complete. External deployment and service checks remain explicitly outside the verified local scope below.

### Resolved

- **RESOLVED — production dependency audit:** the starting `npm audit --omit=dev` result was 30 vulnerabilities (3 critical, 11 high, 15 moderate, 1 low). The final result is 0 vulnerabilities.
- **RESOLVED — Next.js and Firebase ownership paths:** Next.js is pinned to 16.4.6. Firebase remains pinned to the Node 22-compatible 12.11.0 line, Firebase Admin is 14.5.1, and vulnerable reachable transitive packages are constrained with explicit overrides. `npm ls` confirms the resolved ownership chains, including Firebase Database to `websocket-driver`, Firebase Admin/Firestore to gRPC and protobuf, and jsPDF to DOMPurify and fflate.
- **RESOLVED — spreadsheet package:** the unmaintained npm-registry `xlsx` 0.18.5 package was replaced by the official SheetJS 0.20.3 distribution. CSV formula-like text is prefixed and safely quoted; XLSX keeps the original value in a native string cell with no formula. Numeric zero scores remain numeric.
- **RESOLVED — mail dependency:** Resend was removed from the manifest, lockfile, and setup documentation. Nodemailer 10.6.2 remains the only application result-mail transport; Firebase Authentication continues to own verification email delivery.
- **RESOLVED — offline production font:** the build no longer downloads Google Inter. It uses the existing local/system sans-serif stack, and the Google font hosts were removed from the content security policy.
- **RESOLVED — lint toolchain drift:** `eslint-plugin-react-hooks` is held at the repository-compatible 7.0.1 through an override. This preserves zero lint errors under the existing Next 16.2.2 lint preset without unrelated screen rewrites.

### Verification evidence

- `npm audit --omit=dev` — passed, 0 vulnerabilities.
- `npm test` — 48 tests: 47 passed, 1 intentionally skipped because `FIRESTORE_EMULATOR_HOST` is not configured. Authentication, Firebase policy/route substitutes, notification recovery, score validation, and CSV/XLSX/PDF exports passed.
- `npm run typecheck` — passed.
- `npm run lint` — passed with 0 errors and the same 8 existing `@next/next/no-img-element` warnings.
- `npm run build` — passed with Next.js 16.4.6; 52 static pages were generated and all authentication, admin, teacher, parent, result, and mail routes compiled.
- Manifest/lock synchronization assertion — passed; Resend is absent from both roots.
- Focused source search — no `next/font/google`, Google font host, or Inter class references remain. The only case-insensitive `resend` substring is ordinary documentation wording about avoiding duplicate sends.
- `git diff --check` — passed; Git reported only existing line-ending conversion notices, not whitespace errors.

### Limits

- **RESOLVED 2026-12-03 — URL privacy:** parent-result links now include only the URL-encoded opaque student ID. The result page no longer reads or displays child names or classes from query-string hints; it displays identity only from the authorized report response.
- **RESOLVED 2026-12-03 — diagnostic data logging:** the person-specific `scripts/check-babatunde.ts` was removed. The remaining `scripts/demo-audit.ts` is read-only and reports only generic account slots, status flags, and aggregate counts; it does not output names, emails, UIDs, paths, or scores.
- **RESOLVED 2026-12-04 — shared-browser cache:** the client Firestore instance now uses memory-only local caching. Startup attempts to delete IndexedDB data left by older releases before mounting data-reading UI. Manual and inactivity logout paths verify the server response, clear React Query, broadcast session end to other tabs, and perform a full-page replacement. Admin pages now participate in inactivity logout. Cleanup failure is surfaced to the user; the browser cookies are expired even if the admin-session record cannot be deleted.
- **RESOLVED 2026-12-03 — demo configuration ownership:** `lib/demoAccounts.ts` is the single application/script registry for demo teacher and parent identities and the default demo-admin email. Login screens, server allowlisting, demo counts, audit, and repair scripts consume it. Firestore Rules retain an explicit duplicate allowlist because the rules runtime cannot import TypeScript.
- **RESOLVED 2026-12-03 — export correction:** CSV now quotes fields containing either carriage returns or line feeds. Its regression parser confirms a carriage return remains inside the original remark cell. XLSX keeps native strings unchanged; a real SheetJS workbook write/read round trip confirms formula-like text remains a string cell with no formula and numeric zero remains numeric.
- **RESOLVED 2026-12-05 — runtime/override documentation:** the full checkout declares Node 22.13+ within Node 22, broad Firebase compatibility/database overrides were removed, and the remaining narrow gRPC/protobuf security overrides passed Firestore-emulator coverage.
- **RESOLVED — independent review performed:** a separate read-only reviewer was requested on `gpt-6.2-astra` with high reasoning effort. It reviewed the dependency, Firebase/auth boundary, export, font/CSP, diagnostic-script, and deep-link paths. No file changes were delegated to the reviewer.
- **NOT VERIFIED:** Gmail SMTP delivery, deployed rules/indexes, and production deployment behavior. Historical local Firestore-emulator and live demo-authenticated Edge runs are recorded below. The live admin demo journey necessarily created an admin-session record and audit entry, so the earlier statement that it performed no external data mutation was incorrect; no deployment or production-data migration was performed.
- The working tree already contained extensive application changes before this phase. They were preserved; this phase did not attempt unrelated cleanup.

### Focused correction verification — 2026-12-03

- Focused CSV/XLSX/parent-link tests — 3 passed.
- Full Node regression suite — 49 tests: 48 passed, 1 skipped because the Firestore emulator is not configured.
- TypeScript — passed.
- ESLint — 0 errors and the same 8 existing image-optimization warnings.
- Next.js production build — passed; all 52 pages generated and `/parent/results` compiled.
- Focused whitespace check — passed with line-ending conversion notices only.

### Cache and demo-maintenance verification — 2026-12-03

- Focused memory-cache/logout/demo-registry tests — 2 passed.
- Full Node regression suite — 51 tests: 50 passed, 1 skipped because the Firestore emulator is not configured.
- TypeScript — passed, including both operator scripts.
- ESLint — 0 errors and the same 8 existing image-optimization warnings.
- Next.js production build — passed; all 52 pages generated.
- The privileged demo audit and repair commands were not executed against Firebase. Their compilation and static contracts were verified without reading or mutating external data.

### Cache/logout correction review — 2026-12-04

- The first independent review identified four blocking connected-path findings: unchecked logout failure, cross-tab protected state, missing admin inactivity handling, and an unsafe demo-repair candidate scan. All four were corrected.
- The demo repair now resolves the configured demo teachers exactly and mutates only their rosters. A sample student can be assigned only when its current parent link is blank; result publication is likewise limited to those verified demo rosters and configured demo parents.
- Focused logout/cache/demo safety tests — 5 passed.
- Full Node regression suite — 53 tests: 52 passed, 1 skipped because the Firestore emulator is not configured.
- TypeScript — passed. ESLint — 0 errors and the same 8 existing image-optimization warnings.
- Next.js production build — passed; all 52 pages generated.
- `git diff --check` — passed with line-ending conversion notices only.
- **RESOLVED 2026-12-04 — final independent recheck:** the separate `gpt-6.2-astra` read-only reviewer found a teacher-dashboard Force Log Out bypass and possible Firestore Rules/demo-registry drift. The forced action now uses the same centralized cleanup as teacher/parent Navbar and inactivity logout and always replaces the page with `/`, including when cleanup or dialogs fail. A regression assertion now keeps the Rules allowlist synchronized with `lib/demoAccounts.ts`. The reviewer rechecked both corrections and reported no remaining blocking or material finding.
- Final verification after those corrections: 53 tests (52 passed, 1 Firestore-emulator skip), TypeScript passed, ESLint passed with 0 errors and the same 8 image-optimization warnings, the Next.js 16.4.6 production build passed with all 52 pages, and `git diff --check` passed with line-ending notices only.
- **SUPERSEDED 2026-12-05:** the earlier browser multi-tab limitation was closed by the live Edge journey recorded below. Legacy IndexedDB deletion remains covered by code contracts rather than a seeded legacy-browser profile. The privileged demo scripts were not run against external Firebase data.

### Runtime, dependency, and logout-browser closure — 2026-12-05

- **RESOLVED — supported runtime:** `package.json` requires Node `>=22.13.0 <23`, matching both Firebase Admin and the locked development toolchain, and the README explains that npm only reports engine mismatches unless CI enforces them. The final checks used Node 22.17.1.
- **RESOLVED — Firebase override reassessment:** the broad Firebase application/database compatibility overrides were removed. The remaining gRPC and protobuf overrides are narrow security constraints. Real Firebase SDK authorization behavior passed against the local Firestore emulator after this change.
- **RESOLVED — live logout journeys:** a repeatable headless Microsoft Edge suite now covers teacher, parent, and admin manual logout; teacher Force Log Out; inactivity logout; refresh; explicit Back and Forward traversal; copied protected URLs; parent multi-tab logout; and failed restoration-guard revalidation. Every post-logout scenario redirected to a public route or otherwise refused restoration of the protected route.
- **RESOLVED — browser harness ownership:** `npm run test:browser:logout` uses the installed Edge browser through `playwright-core`; it does not download or bundle a second browser. Demo mode and the documented in-memory development rate limiter were enabled only in a temporary local environment file, which was removed after the run. The local limiter prevents external Upstash DNS availability from deciding whether the browser assertions execute.
- **RESOLVED — final automated verification:** `npm test` completed 54 tests (53 passed; the emulator test is intentionally skipped outside `npm run test:rules`), `npm run typecheck` passed, ESLint passed with 0 errors and the same 8 image warnings, the Next.js 16.4.6 production build passed with all 52 routes, and `git diff --check` passed with line-ending notices only.
- **RESOLVED — dependency and lockfile consistency:** `npm install --package-lock-only --ignore-scripts --no-audit --no-fund` reported the lockfile up to date, `npm ls --all` exited successfully, and `npm audit --omit=dev` reported 0 vulnerabilities. Platform-specific optional packages were absent as expected; npm also reported stale extraneous platform packages in the existing `node_modules`, which are not manifest or lockfile dependencies.
- **RESOLVED — independent completion review:** the separate `gpt-6.2-astra` high-reasoning read-only review found that restored documents accepted a different account with the same role, late guard mounts could miss `pageshow`, the browser harness did not genuinely exercise Forward and launched Chromium with its back-forward cache disabled, and Node 22.12 was below one locked development dependency's engine floor. Restored pages are now bound to the exact server-verified UID/admin email, protected children remain unmounted until required validation completes, navigation type is checked on mount, the harness explicitly exercises Back/Forward with the disabling browser flag removed, and the Node floor is 22.13. The failed-validation test aborts and asserts the guard's no-cache request rather than an unrelated profile request. The review's logout-recovery copy finding was also corrected. Its recheck identified one overly broad teacher Back assertion; the final suite now requires an allowlisted public destination with visible public-page content and gives teacher, parent, admin, and Force Log Out a retained protected history entry before logout.
- **RESOLVED — post-review verification:** 54 Node tests completed (53 passed, 1 emulator skip), TypeScript passed, and the corrected live Edge suite passed. One first browser rerun was interrupted by an external Upstash DNS failure during session creation; an immediate full rerun passed. The failure was retained here rather than being presented as a product-test pass.
- **NOT VERIFIED:** deployed production behavior, Gmail SMTP delivery, deployed Firebase rules/indexes, a real network-offline browser transition, and an observed `pageshow.persisted === true` BFCache restoration were not exercised. Back/Forward navigation with the browser's BFCache-disabling launch flag removed passed, and the failed-session case aborts the guard's validation request, but those checks do not prove that Edge selected BFCache for a particular traversal.

### Independent authentication/logout re-review — 2026-12-06

- **RESOLVED — failed-logout recovery:** a logout terminal marker now survives in origin storage as well as the initiating tab. If all server logout requests fail and an HttpOnly cookie remains valid, a new tab still fails closed. Only a confirmed new login clears the marker.
- **RESOLVED — account replacement:** teacher, parent, demo, and admin logins announce completed replacement to other tabs. Teacher/parent flows also announce after the prior server session is deleted, so a failed replacement cannot leave an old dashboard trusted. Protected views bind to the exact principal, revalidate on account-change and focus, and hide while validation is pending.
- **RESOLVED — stale validation race:** restoration checks use a generation guard, ignore superseded/page-hidden results, recheck the terminal marker after the response, and fail closed after a three-second request deadline. Receiving tabs no longer recreate a shared logout marker from delayed notifications.
- **RESOLVED — browser harness validity:** the Force Log Out scenario now places a protected page behind the dashboard and deterministically exposes the forced action by aborting only the ordinary profile request, not the guard's no-cache validation.
- **RESOLVED — independent gate:** a separate read-only `gpt-6.2-astra` reviewer identified the findings above, rechecked every correction, independently reran the focused suite (9 passed), and reported no remaining material finding in the reviewed paths.
- **RESOLVED — dependency review:** `npm ls` resolves `@grpc/grpc-js` 1.14.7 and `protobufjs` 7.6.6 through Firebase client/Admin/tooling paths; the live `npm audit --omit=dev` result is 0 vulnerabilities. `protobufjs` satisfies the inspected consumer ranges. Firebase client Firestore declares `@grpc/grpc-js ~1.9.0`, so 1.14.7 remains an intentional security override outside that narrow declared range; emulator coverage is evidence for the exercised Firestore transport/rules path, not proof of whole-SDK compatibility.
- **CURRENT VERIFICATION:** `npm test` completed 54 tests (53 passed, 1 emulator skip), the focused authentication/logout/history set passed 9 of 9, TypeScript passed, and ESLint completed with 0 errors and the same 8 image warnings.
- **BLOCKED — emulator rerun:** Java is not installed on this machine. The real-SDK rules test could not be rerun on 2026-12-06. Its executable scope is ten denied and four allowed client operations against a loopback emulator using synthetic claims; it excludes Firebase Auth issuance and deployed rules.
- **BLOCKED — Edge rerun:** the corrected Edge suite reached the configured live demo login on 2026-12-06, but external Firebase fetches failed and the first teacher login timed out. This run is recorded as a failure to establish the prerequisite session, not a browser-history pass. Historical passing results remain above.
