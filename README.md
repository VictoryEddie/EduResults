# EduResults

Student result management for a single school: teachers enter and publish assessments, parents view linked children, and administrators manage school records. Built with Next.js 16, React 19, Firebase Authentication, and Firestore.

## Local setup

1. Install Node.js **22.13.0 or newer within the Node 22 release line** and run `npm ci` in this directory. The repository declares `>=22.13.0 <23`: Firebase Admin requires Node 22.12+ and the locked development toolchain requires Node 22.13+. Node 22.17.1 is the locally verified runtime. npm reports engine mismatches by default; use an environment that enforces package engines in CI.
2. Copy `.env.example` to `.env.local`. Configure Firebase client and Admin SDK credentials for the **same project**. Never commit the private key or SMTP/Redis credentials.
3. Enable Firebase email/password authentication. Configure the application's domain in Firebase Authentication.
4. Configure Gmail SMTP with `GMAIL_USER` and a Google App Password in `GMAIL_APP_PASSWORD` for result notifications. Firebase Authentication sends mailbox-verification emails separately.
5. Configure Upstash Redis for rate limits shared across server instances. Without it, limits are per process and reset on restart.
6. Run `npm run dev` and visit `http://localhost:3000`.

## Checks

```sh
npm test
npm run typecheck
npm run lint
npm run build
```

The Node tests exercise real route handlers with isolated, synthetic Auth/Firestore/SMTP substitutes. They never use `.env.local` or contact production. They verify policy, transaction ordering, rollback, notification retries, and result calculations; they do not replace emulator tests.

The Firestore rules integration test uses the repository-pinned Firebase CLI and requires a supported Java runtime. Run from this directory:

```sh
npm run test:rules
```

The integration test refuses non-loopback emulator hosts. Without `FIRESTORE_EMULATOR_HOST`, the normal test command explicitly skips that integration test.

## Identity and permissions

- A teacher's six-digit access key is checked and consumed in the same Firestore transaction as their profile and class reservation. Used keys cannot be reused. Provision unused keys through trusted administration tooling, with `{ used: false }` in `accessKeys/{key}`.
- A parent can register only with an email linked to an active student. Both parents and teachers must verify their mailbox before obtaining an ordinary portal session or reading student/result data.
- Client-supplied email, role, actor ID, and calculated grades never establish access rights. Sensitive writes use authenticated server routes; Firestore denies direct profile, student, and result writes.
- Parent access uses the **current student's parent email**, matched to the signed and verified Firebase identity. The email cached in an old result is informational and grants no access.
- Only results explicitly marked `published: true` are visible to parents. Saving or editing a result returns it to draft, clears its old rank, preserves historical fields, and requires republishing.
- Student archival removes it from the active class and temporarily removes parent result access. Administrative reassignment restores access through the new owner while retaining the historical result author and class.
- Signing in clears the other portal's cookie. Ambiguous legacy sessions must sign in again. Admin logout also deletes its server-side session record.

## Demo environments

Demo login is disabled in `.env.example`. Enable it only in a **dedicated Firebase project containing sample data**, using `ENABLE_DEMO_LOGIN=true` and `NEXT_PUBLIC_ENABLE_DEMO_LOGIN=true`.

Teacher and parent demo identities are exact entries in `lib/policies.ts`. The server issues demo-scoped tokens only for those identities. Ordinary login cannot turn a demo account into a writable account. Admin demo identity is `DEMO_ADMIN_EMAIL`, falling back to `demo.admin@eduresults.com`; legacy demo-admin sessions are also treated as read-only. Demo administrators can read admin data, so never mix the public demo and real school records in one Firebase project.

## Publication and email recovery

Publication computes ranks from all saved results in the class for that term, regardless of the selected publishing subset. Tied totals receive the same competition rank (1, 1, 3). Class size includes active students without results. Scores and grades are recalculated on the server.

The publication transaction also writes its audit entry and durable `resultNotifications` jobs. SMTP delivery happens after the transaction commits. Failed mail does not undo publication or report the publication itself as failed. Publishing the same selection again retries pending/failed jobs without resending completed jobs. There is no scheduled queue worker; use this retry operation to recover delivery.

SMTP cannot guarantee exactly-once delivery across a process crash after sending but before recording success. Claims prevent concurrent delivery and expire after five minutes. Check queue status before retrying an ambiguous crash. Delivery rechecks the current parent link, publication status, and result revision so stale jobs are cancelled.

Publication currently supports classes of at most 200 active students per transaction. Larger classes need a partitioned workflow rather than a partial publication.

## Firebase configuration and rollout

`firestore.rules` and `firestore.indexes.json` **in this application directory** are authoritative. The application's `firebase.json` and the workspace-root `firebase.json` point to these files. The deprecated root rules file denies all access if deployed accidentally.

Before a production rollout:

1. Run the emulator permission tests and the application checks in a staging environment.
2. Back up Firestore, inspect existing teacher profiles created before this fix, and review parent-email assignments. Existing data is not automatically trusted or deleted by a migration.
3. Existing ordinary users must verify their email and sign in again. Old results without an explicit published flag remain hidden until reviewed and published. Existing exact class-name conflicts need administrative correction; reservations are created as classes are registered or changed.
4. In a maintenance window, release the application and its rules together. Old browser versions that write directly to Firestore will be denied by the new rules and must refresh.
5. Deploy the checked rules and indexes explicitly to the intended Firebase project. Confirm collection-group parent lookup indexes are ready, then test legitimate and cross-parent access with synthetic staging accounts.

No production deployment, live migration, real email, or real-user modification is performed by the local test suite. See `SECURITY_FIXES.md` for the implementation record and verification limitations.


## Recovery and administrative retries

If registration is interrupted, submit the same email/password again. The application proves ownership and resumes profile creation without overwriting a completed profile or consuming a second key. If verification email delivery fails, sign in again to request another link; requests that are throttled preserve the account and sign out cleanly.

Administrative account creation can also be retried after a network/database failure. Recovery retains the existing password and reports that fact. Removing an account revokes database access transactionally; if Auth cleanup is temporarily unavailable, the existing delete dialog stays available for a retry. A removed identity cannot restore its own profile. Recreated accounts receive new UIDs.

Preview, print, parent results, and exports now use shared report data, including historical class/teacher snapshots and saved published rankings. See `WORKFLOW_FIXES.md` for the before/after logic and test coverage.
