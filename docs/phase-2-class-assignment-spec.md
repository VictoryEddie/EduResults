# Phase 2 class-assignment specification

Status: frozen for Work Package 2.1 on 2026-12-13
Scope source: `IMPLEMENTATION_PHASE_BACKLOG.md` Phase 2
Implementation state: specification only; the class-owned model and exchange service are not implemented in this package.

## 1. Decision and boundary

EduResults will move from teacher-owned roster paths to class-owned records. A class is a stable operational container whose identity does not change when its display name or teacher changes. Teacher identity remains the authentication principal and historical author identity, but is not a roster identifier.

The target ownership boundary is:

```text
teachers/{teacherId} -> assignedClassId -> classes/{classId}
classes/{classId}/students/{studentId}
classes/{classId}/subjects/{termKey}
results/{studentId}/terms/{termKey} -> classId plus immutable historical snapshots
```

This decision is required because the existing `teachers/{teacherId}/students` and `subjects` paths cannot exchange ownership without copying or moving subcollections. The class-owned model also supports a vacant class or later teacher replacement without changing student, subject or result identity.

Out of scope for Work Package 2.1: creating these records, migrating data, implementing the exchange endpoint, changing rules, or changing application behaviour.

## 2. Canonical identifiers and normalization

### 2.1 `classId`

- Type: non-empty Firestore document ID string, maximum 128 characters.
- Meaning: permanent identity of one class roster and its operational work.
- New classes: server-generated opaque Firestore auto ID.
- Unambiguous legacy migration: `legacy_` followed by the first 32 lowercase hexadecimal characters of SHA-256 over `eduresults:class:` plus `normalizedClassName`. This makes a dry run and interrupted migration converge on the same ID.
- Never derived from teacher UID.
- Never changes after creation, including after rename, exchange, replacement, vacancy or reversal.
- Never accepted as authoritative merely because a client supplied it.

### 2.2 Class-name normalization

`normalizedClassName` is computed only by trusted server or migration code:

1. require a string;
2. Unicode-normalize with NFKC;
3. trim leading/trailing whitespace;
4. collapse every internal whitespace run to one ASCII space;
5. lowercase with JavaScript `toLowerCase()`;
6. require 1–100 characters after normalization.

The normalized value is represented by `classAssignments/{normalizedClassKey}`, where `normalizedClassKey` is `n_` plus the full lowercase SHA-256 hexadecimal digest of `normalizedClassName`. The document also stores the normalized value so a digest collision can be detected and rejected. Existing `encodeURIComponent(lowercaseName)` reservation IDs are legacy lookup keys only. Names whose old key is `.`, `..`, matches `__.*__`, or otherwise violates Firestore document-ID constraints are reported as `INVALID_LEGACY_RESERVATION_KEY`; no invalid key is created. Any legacy names that normalize to the same value are a blocking collision and are never merged automatically.

## 3. Frozen data contracts

All timestamps described as `Timestamp` are Firestore server timestamps. ISO strings remain compatibility-only until migrated. Client clock values are never authoritative.

### 3.1 `classes/{classId}`

```ts
interface ClassRecord {
  className: string;                    // display name, 1–100 chars
  normalizedClassName: string;          // canonical uniqueness value
  currentTeacherId: string | null;      // null only for an intentional vacancy
  assignmentVersion: number;            // integer >= 1; operation-monotonic
  lifecycleState: "active" | "vacant" | "archived";
  migrationState: "legacy" | "copying" | "verifying" | "ready" | "blocked";
  authoritativeSource: "legacy" | "class";
  readinessIssues: string[];             // bounded machine codes; empty when ready
  legacySource?: {
    teacherId: string;
    classAssignmentKey: string | null;
  };
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}
```

Rules:

- `currentTeacherId` is the sole current teacher assignment on the class record.
- `assignmentVersion` represents the class side of the assignment pair. An assignment-changing operation computes one `resultingVersion = max(all participating teacher and class versions) + 1` and writes it to every resulting teacher/class pair. Replacement into a vacant class uses the maximum of the incoming teacher and class versions plus one. Versions never decrease or repeat for a participating entity.
- `migrationState === "ready"`, `authoritativeSource === "class"` and an empty `readinessIssues` are required for exchange.
- `authoritativeSource` changes from `legacy` to `class` only after copy reconciliation succeeds while the maintenance fence is held. It is the single read-selection marker during compatibility.
- `legacySource` is server/admin-only compatibility metadata and is never authorization input after migration.
- Counts are computed/reconciled rather than stored as unbounded arrays.

### 3.2 `teachers/{teacherId}` assignment fields

Existing identity fields such as `name`, normalized `email`, `isDemo` and `createdAt` remain. The frozen additions are:

```ts
interface TeacherAssignmentFields {
  assignedClassId: string | null;
  assignmentVersion: number;             // integer >= 1; must equal the assigned class version
  accountStatus: "active" | "suspended";
  assignmentMigrationState: "ready" | "blocked";
  assignmentReadinessIssues: string[];
  className?: string;                    // compatibility/display cache only
}
```

Rules:

- A registered active teacher has at most one `assignedClassId`.
- `assignedClassId === null` is allowed for an active unassigned teacher, but that teacher is not exchange-eligible.
- `className` remains temporarily for old readers and is never an authorization source after class ownership is enabled.
- Removed teachers have no active teacher profile; `removedAccounts/{teacherId}` remains the removal marker.
- Authentication email verification is read from the verified Firebase Authentication token/user record, not a client boolean.
- A legacy profile without `accountStatus` is not automatically exchange-ready. Preflight may propose `active` only when the profile is not removed/cleanup-pending/demo, Firebase Auth exists and is enabled, the profile email matches Auth, and email verification is true. Missing or conflicting evidence blocks migration.

### 3.3 `classAssignments/{normalizedClassKey}`

```ts
interface ClassNameReservation {
  classId: string;
  className: string;
  normalizedClassName: string;
  currentTeacherId: string | null;
  assignmentVersion: number;
  state: "active" | "vacant" | "archived";
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}
```

The reservation, class record and teacher assignment must agree in one transaction. A rename creates the new normalized reservation and removes the old reservation atomically. A reservation is not sufficient authorization without the class and teacher records.

### 3.4 `classes/{classId}/students/{studentId}`

```ts
interface ClassStudent {
  name: string;
  parentEmail: string;                   // normalized lowercase email
  createdAt: FirebaseFirestore.Timestamp | null;
  updatedAt: FirebaseFirestore.Timestamp | null;
  reassignedAt?: FirebaseFirestore.Timestamp;
  previousClassId?: string;
  previousTeacherName?: string;          // compatibility display only
}
```

- The path supplies authoritative class membership; no client-provided class ID is trusted.
- `studentId` remains stable during class exchange because the student document does not move.
- Parent linkage is the normalized `parentEmail` plus a valid parent profile/session. It does not depend on current teacher identity.
- Student reassignment between classes is a separate audited server transaction and is not part of teacher exchange.

### 3.5 `classes/{classId}/subjects/{termKey}`

```ts
interface ClassSubjects {
  list: string[];                        // 0–50 unique, validated names
  updatedByTeacherId: string | null;      // null for legacy data with no provable editor
  assignmentVersion: number;
  updatedAt: FirebaseFirestore.Timestamp | null;
}
```

All subject mutations move behind a server endpoint in Work Package 2.4. Direct browser writes are denied. The supplied `assignmentVersion` is a precondition, never the authority.

For a valid legacy subject row, migration initializes `assignmentVersion` to the class version at cutover, converts a valid source timestamp to the same instant, and otherwise leaves `updatedAt`/`updatedByTeacherId` null. A non-list value, non-string/blank/overlength subject, duplicate after normalization, more than 50 subjects, or invalid `termKey` blocks that class. Migration preserves the source row untouched and does not guess, drop or deduplicate entries; controlled repair must supply a reviewed valid replacement.

### 3.6 `results/{studentId}/terms/{termKey}`

Existing score, remark, publication, rank and promotion fields remain. Meanings are frozen as follows:

```ts
interface ResultOwnershipFields {
  classId: string | null;                // null only for unresolved/archived legacy terms
  assignmentVersion: number | null;      // null until an archived term is safely relinked
  teacherId: string | null;              // original author ID; historical/unknown
  teacherName: string | null;            // original author snapshot; historical/unknown
  className: string | null;              // historical class snapshot/unknown
  ownerTeacherId?: string;               // legacy compatibility only
  lastEditedByTeacherId: string | null;
  lastEditedByTeacherName: string | null;
  revision: number;
  createdAt?: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp | null;
  publishedAt?: FirebaseFirestore.Timestamp;
}
```

- Assignment changes never rewrite scores, publication state, rank, `teacherId`, `teacherName`, `className`, `publishedAt` or prior audit history.
- Future edits preserve original author snapshots and record the current editor separately.
- After migration, `classId` is the operational ownership key. `ownerTeacherId` is read only for unmigrated compatibility and is not an authorization source once the class is ready.
- Legacy results missing historical snapshots must display “Historical teacher unavailable” or “Historical class unavailable”; they must not inherit the incoming teacher as history.
- The current mutable-result behaviour remains: a later result edit can return a published result to draft. Immutable publication editions are not introduced by this phase unless separately approved.
- Migration assigns `classId` from the authoritative current roster path, not from historical author fields. Missing `teacherId`, `teacherName`, `className`, editor or timestamp data remains null/unknown unless source evidence proves it. A valid legacy ISO timestamp converts to a Firestore Timestamp representing the identical instant; an invalid timestamp is a blocking issue and is never replaced with migration time.
- Results retained for deliberately archived/orphaned students are expected archives. They are reported separately from results whose student identity cannot be resolved anywhere.
- A missing legacy `revision` initializes to `0`; a valid non-negative integer is preserved, and an invalid value blocks migration. Active linked results receive the authoritative class ID and cutover assignment version. Expected archived terms remain top-level with `classId` and `assignmentVersion` null and are not parent/teacher readable through class rules until a controlled student relink transaction assigns the operational class. Relink updates only operational fields and preserves historical snapshots.

### 3.7 `resultNotifications/{jobId}`

Result notification identity is frozen as SHA-256 over the canonical tuple:

```text
[classId, studentId, termKey, resultRevision, normalizedGuardianEmail]
```

The record retains `publisherTeacherId` for attribution but never uses it as roster ownership. Reservation and dispatch re-read the current class student and result. Existing `sending` means delivery is uncertain and is never automatically reclaimed.

Migration also creates `resultNotificationAliases/{legacyJobId}` containing the canonical class-based job ID and cutover run ID. Preflight groups legacy jobs by the canonical tuple after resolving the authoritative class. Status precedence is:

1. any `sending` job -> canonical `sending`, blocking `LEGACY_NOTIFICATION_UNCERTAIN`, no automatic delivery;
2. otherwise any `sent` job -> canonical `sent`;
3. otherwise any `pending` or `reserved` job -> canonical `pending`;
4. otherwise any `failed` job -> canonical `failed`;
5. only cancelled jobs -> canonical `cancelled`.

Different guardian emails or result revisions remain different canonical jobs. An unresolved/ambiguous class mapping blocks migration. Once a class is ready, workers ignore aliased legacy jobs and only the canonical record may dispatch, preventing a new digest from resending an already sent or uncertain notification.

### 3.8 `teacherAssignmentOperations/{operationId}`

```ts
interface AssignmentPair {
  teacherA: { teacherId: string; classId: string; className: string; assignmentVersion: number };
  teacherB: { teacherId: string; classId: string; className: string; assignmentVersion: number };
}

interface AssignmentOperationReceipt {
  operationId: string;
  operationType: "exchange" | "reversal";
  idempotencyKeyHash: string;
  requestFingerprint: string;
  actorAdminEmail: string;
  status: "completed";
  teacherAId: string;
  teacherBId: string;
  before: AssignmentPair;
  after: AssignmentPair;
  auditEventId: string;
  reversesOperationId?: string;
  createdAt: FirebaseFirestore.Timestamp;
  completedAt: FirebaseFirestore.Timestamp;
}
```

Operation documents are immutable after completion. A matching replay returns the stored result before current-version validation. Reuse with a different actor or fingerprint fails.

### 3.9 `assignmentNotificationJobs/{jobId}`

```ts
interface AssignmentNotificationJob {
  operationId: string;
  teacherId: string;
  classId: string;
  assignmentVersion: number;
  recipientEmail: string;
  notificationType: "class_assigned" | "class_exchange_reversed";
  status: "pending" | "reserved" | "sending" | "sent" | "failed" | "cancelled";
  attemptCount: number;
  createdAt: FirebaseFirestore.Timestamp;
  reservedAt?: FirebaseFirestore.Timestamp;
  dispatchStartedAt?: FirebaseFirestore.Timestamp;
  sentAt?: FirebaseFirestore.Timestamp;
  lastErrorCode?: string;
}
```

The deterministic job ID is SHA-256 over `[operationId, teacherId, notificationType]`. Jobs contain no student, guardian, score or result data. Delivery failure never reverses assignment state.

### 3.10 Control records

`adminConfig/phase2AssignmentFeature`:

```ts
{
  exchangeEnabled: boolean;
  repairEnabled: boolean;
  updatedAt: Timestamp;
  updatedByAdminEmail: string;
}
```

`systemState/classAssignmentMigration`:

```ts
{
  phase: "idle" | "preflight" | "backup_required" | "maintenance" | "migrating" | "verifying" | "blocked" | "complete";
  maintenanceLock: boolean;
  runId: string | null;
  reasonCode: string | null;
  startedAt: Timestamp | null;
  updatedAt: Timestamp;
  updatedByAdminEmail: string;
}
```

Only server/admin migration code may write either record. Both feature flags default to false when the document or field is absent. When `maintenanceLock` is true, all ordinary assignment-scoped mutations, class creation/rename/removal, teacher removal and orphan reassignment fail with `ASSIGNMENT_MAINTENANCE_ACTIVE`. Legacy writers must also check this lock until removed. Migration and repair code may proceed only through a run-fenced exception: the request is server-authorized for that operation type, the stored `runId` matches, the phase permits it, and the transaction re-reads the lock. A mismatch returns `REPAIR_FENCE_MISMATCH` or `MIGRATION_FENCE_MISMATCH` without writes.

## 4. Frozen invariants

1. One non-archived class has zero or one current teacher.
2. One active teacher has zero or one assigned class.
3. For an assigned ready pair, `class.currentTeacherId`, `teacher.assignedClassId`, both `assignmentVersion` values and the active reservation agree.
4. Assignment versions are positive integers. Every assignment-changing operation sets every participating teacher/class pair to `max(all participating versions) + 1`; no participant retains or receives a version it previously used.
5. Students and subjects belong to stable class paths, never teacher paths in the final model.
6. Assignment changes do not move or rewrite students, subjects, results, published snapshots or prior audits.
7. Historical author/class snapshots are immutable during assignment operations.
8. Parent-child linkage is derived from class-owned students and verified parent identity, never current teacher identity.
9. Every assignment-scoped mutation supplies both the expected class ID and expected version. The server compares both with the teacher, class and reservation inside the same transaction.
10. A stale, offline, delayed or replayed mutation cannot write to a different or later assignment.
11. Demo identities and demo administrators cannot participate in real assignment operations.
12. Ambiguous legacy data fails closed and receives a readiness issue; it is never guessed or auto-merged.
13. Direct clients cannot create/update/delete classes, reservations, assignment fields, results, students, audit records, operation receipts or jobs.
14. Subject writes become server-only before migrated classes accept writes.
15. A completed idempotent operation is returned on an identical retry and cannot be applied again.

## 5. Exchange eligibility

Both targets must pass every check at transaction time:

| Check | Failure code | Administrator explanation |
|---|---|---|
| Distinct valid teacher IDs | `INVALID_EXCHANGE_TARGETS` | Select two different teachers. |
| Teacher profile exists | `TEACHER_NOT_FOUND` | One selected teacher no longer exists. Refresh the list. |
| `accountStatus === "active"` | `TEACHER_INACTIVE` | The teacher is suspended or inactive. |
| Firebase Auth user exists and is not disabled at the immediate precheck | `TEACHER_AUTH_INACTIVE` | The teacher’s sign-in account is unavailable. |
| Email is verified for non-demo portal use at the immediate precheck | `TEACHER_EMAIL_UNVERIFIED` | The teacher must verify their email first. |
| Not `isDemo` and email is not in the demo registry | `DEMO_TEACHER_FORBIDDEN` | Demo teachers cannot receive real class assignments. |
| No `removedAccounts/{id}` marker | `TEACHER_REMOVED` | A removed teacher cannot participate. |
| No cleanup-pending marker | `TEACHER_CLEANUP_PENDING` | Complete account cleanup before exchanging classes. |
| Exactly one non-null assigned class | `TEACHER_UNASSIGNED` | Both teachers must have one current class. |
| Different class IDs | `SAME_CLASS` | Select teachers assigned to different classes. |
| Teacher/class/reservation versions agree | `ASSIGNMENT_CONFLICT` | Assignment data changed or is inconsistent. Refresh and reconcile. |
| Both class records are active and ready | `CLASS_NOT_READY` | Resolve the class readiness issues first. |
| No blocking readiness issue | `MIGRATION_CONFLICT` | Legacy data requires controlled reconciliation. |
| No conflicting operation/maintenance lock | `ASSIGNMENT_LOCKED` | Another assignment operation or maintenance task is active. Retry after it finishes. |
| School IANA timezone valid | `SCHOOL_TIMEZONE_REQUIRED` | Configure a valid school timezone before exchanging classes. |

The verified admin session is the actor. A demo admin receives `DEMO_ADMIN_FORBIDDEN`.

Firebase Authentication and Firestore do not share a transaction. The server performs one batched Auth lookup immediately before the Firestore transaction, then transactionally rechecks profile status, email, removal/cleanup markers, class readiness, versions and locks. An Auth disable or email change after that lookup can therefore race the exchange; the exchange remains data-atomic, but the Auth observation is only a precheck. The post-operation reconciler reports drift as `AUTH_STATE_DRIFT`; it never silently re-enables access or reverses an exchange.

Managed suspension is fail-closed at the Firestore boundary: first transactionally set the teacher profile `accountStatus` to `suspended`, then disable the Auth user and revoke refresh tokens. Rules and server checks reject the profile immediately after the Firestore commit. A disable performed out of band in the Firebase console does not instantly invalidate an already issued ID token; access can persist until token refresh/expiry (normally bounded by the token's roughly one-hour lifetime) unless the reconciler writes the Firestore suspension sooner. Assignment exchange itself still revokes the old class authorization at its transaction commit because rules check the current teacher/class/version relationship.

## 6. Authorization freeze

### 6.1 Administrator

- Validate the hashed `admin-token` against `adminSessions` and expiry.
- Re-read actor identity on every privileged request.
- Demo admins are read-only.
- Exchange/repair endpoints are rate-limited by actor and IP; frozen exchange limit: 10 attempts per actor and 20 per IP per hour. Readiness report: 30 per actor and 60 per IP per hour. Notification retry: 20 per actor per hour.
- An administrator cannot bypass eligibility or expected-version checks.

### 6.2 Teacher

- Verify the Firebase session cookie with revocation checking.
- Resolve the teacher profile and authoritative class on the server for every mutation.
- Treat client `classId`, `teacherId` and `assignmentVersion` only as claimed preconditions.
- Read access in Firestore rules requires a verified, non-demo or isolated-demo session; an active, ready teacher profile; the profile’s `assignedClassId` to equal the requested class; `class.currentTeacherId` to equal the authenticated UID; and teacher, class and reservation versions to agree.
- Direct writes are denied; server Admin SDK performs validated mutations.

### 6.3 Parent

- Resolve the parent from the verified parent session and normalized token/profile email.
- Query student candidates by `parentEmail` using the collection-group index, then resolve each candidate through the authoritative-source rules below and re-read the authoritative student before returning/counting it.
- Read a result only if it is published, its `classId` points to a class containing that student, and the student’s current guardian email matches the verified parent.
- Historical display comes from result snapshots, not the current teacher profile.

### 6.4 Stale tabs and offline writes

- Authoritative access changes at the assignment transaction commit.
- Open teacher clients subscribe to their own profile assignment version. A change hides and unmounts assignment-scoped UI, cancels/ignores old response generations, clears query/component state, refetches the server profile, then loads the new class.
- Focus, `pageshow`, Back/Forward restoration and reconnect trigger fail-closed server revalidation.
- Every mutation carries the class ID and version displayed when the work began. Either mismatch returns `409 STALE_ASSIGNMENT` without writes.
- Direct Firestore writes are denied, so queued offline SDK writes cannot later mutate a class.
- Previously rendered pixels or downloaded exports on a disconnected device cannot be remotely recalled; no new access or write is authorized while disconnected.

### 6.5 Background jobs

- Jobs resolve current class ownership at reservation and again immediately before an external effect.
- Job identity uses stable class/student/result identity, not current teacher UID.
- Jobs stop or cancel when membership, guardian, revision or operation identity no longer matches.
- Uncertain external delivery is never automatically repeated.

### 6.6 Mixed-path authority during migration

- `classes/{classId}.migrationState === "ready"`: only `classes/{classId}/students` and `subjects` are authoritative. Matching teacher-owned documents are ignored for authorization, parent lookup, counts and jobs, and legacy writes are denied.
- No class record or a preflight-only unambiguous mapping: the original `teachers/{teacherId}` subcollections remain authoritative until maintenance begins.
- `blocked`, maintenance, migrating or verifying: assignment-scoped reads and writes fail closed except explicitly fenced migration/repair operations. Parent reads may continue only from the last verified authoritative source recorded before the lock; if none exists, return a temporary unavailable state rather than merge candidates.
- Dual copies are never merged at read time. Server candidate resolvers deduplicate by stable student ID, reject duplicate IDs across authoritative classes, ignore stale non-authoritative paths, and recheck normalized guardian email on the authoritative document.
- Parent registration, child lists, admin parent counts, demo counts and report reads all use the same resolver. A guardian change on a stale copy has no effect.

### 6.7 Privacy and logging

- Assignment operations and teacher notification jobs contain teacher/class identifiers and required delivery metadata only.
- Do not include students, guardian emails, scores, remarks or result content in exchange audits, assignment emails, logs or monitoring events.
- API errors expose stable codes and safe explanations, never stack traces, credentials, tokens or raw provider errors.

## 7. School timezone

No school timezone field exists in the current application. Add `timeZone: string` to `adminConfig/schoolSettings` in a later compatible package.

- Value must be a configured IANA timezone accepted by `Intl.DateTimeFormat` (for example, `Africa/Lagos`).
- There is no silent production default and no inference from server location.
- Canonical persisted times remain Firestore server timestamps representing UTC instants.
- Audit UI, teacher notices and notification wording convert those instants only for display using the configured timezone.
- Missing/invalid timezone is a readiness blocker for exchange and reversal: `SCHOOL_TIMEZONE_REQUIRED`.
- Existing unrelated application flows may continue showing their current UTC/ISO values until their scheduled compatibility update; they must not write a guessed timezone.

## 8. Exchange and reversal contracts

### 8.1 Exchange API

`POST /api/admin/teachers/exchange-classes`

Header: `Idempotency-Key: <UUID v4>`

```json
{
  "teacherAId": "teacher-a",
  "teacherBId": "teacher-b",
  "expected": {
    "teacherA": { "classId": "class-a", "assignmentVersion": 4 },
    "teacherB": { "classId": "class-b", "assignmentVersion": 9 }
  }
}
```

Success is `200` with `operationId`, `replayed`, `auditEventId`, effective canonical timestamp and both resulting assignments/versions. The transaction reads the receipt first, validates eligibility and expected state, computes `resultingVersion = max(teacher A, class A, teacher B, class B versions) + 1`, swaps two teacher/class pairs, writes that version to both resulting pairs and reservations, creates one audit event, creates two notification jobs and stores the receipt. All reads precede writes.

Errors use `{ error: string, code: string, retryable: boolean }`. In addition to eligibility codes: `400 INVALID_REQUEST`, `401 UNAUTHORISED`, `409 STALE_ASSIGNMENT`, `409 IDEMPOTENCY_KEY_REUSED`, `409 ASSIGNMENT_LOCKED`, `429 RATE_LIMITED`, `500 EXCHANGE_FAILED`.

### 8.2 Idempotency

- Idempotency keys are globally scoped UUID v4 values for assignment operations. `operationId` is SHA-256 over `eduresults:teacher-assignment:` plus the idempotency key, so reuse by another administrator resolves to the same receipt document and is detectable.
- `requestFingerprint` is SHA-256 over the canonical ordered request including both expected versions.
- A completed receipt with matching actor/fingerprint returns the stored response before checking present versions.
- The same key with a different actor or fingerprint returns `IDEMPOTENCY_KEY_REUSED`.
- A new key with stale versions returns `STALE_ASSIGNMENT`; it cannot swap the teachers back.

### 8.3 Audit event

One immutable `auditLog/{auditEventId}` record is created in the transaction:

```ts
{
  action: "teacher_classes_exchanged" | "teacher_class_exchange_reversed";
  operationId: string;
  actorAdminEmail: string;
  teacherA: { id: string; name: string; oldClassId: string; oldClassName: string; newClassId: string; newClassName: string };
  teacherB: { id: string; name: string; oldClassId: string; oldClassName: string; newClassId: string; newClassName: string };
  previousVersions: { teacherA: number; teacherB: number };
  resultingVersions: { teacherA: number; teacherB: number };
  reversesOperationId?: string;
  occurredAt: Timestamp;
  timestamp: string;                    // same instant as ISO UTC for legacy audit ordering
  schoolTimeZone: string;
}
```

Until the audit reader migrates, every new event writes both `occurredAt` and legacy `timestamp` for the identical instant. The current API continues ordering/cursoring by `timestamp`; the compatible reader later prefers `occurredAt` for display and retains the string cursor until all historical events have a Timestamp. No event may omit `timestamp` while the current query uses `orderBy("timestamp")`.

### 8.4 Reversal

A reversal calls the same service as a new `operationType: "reversal"` with a new UUID idempotency key and `reversesOperationId`.

- Both current assignments and versions must exactly equal the original operation’s `after` state.
- The original teachers/classes must still be eligible and ready.
- Otherwise return `409 REVERSAL_UNSAFE` with a safe reason and make no writes.
- The reversal swaps current assignments back, increments versions, creates a linked audit event and new teacher notification jobs.
- The original receipt/audit remain unchanged.
- Students, subjects, results and any work created since the original exchange remain with their stable classes.
- If later assignment changes occurred, the administrator must review and submit a new ordinary operation rather than force reversal.
- Reversal uses `resultingVersion = max(all four current teacher/class versions) + 1`; it never restores old version numbers.

## 9. Readiness, repair and interface contracts

### 9.1 Readiness report

`GET /api/admin/class-assignment-readiness` returns aggregate counts and bounded issue rows only; it never returns scores, remarks, guardian emails, credentials or tokens.

```ts
interface ReadinessReport {
  schemaVersion: 1;
  runId: string;
  generatedAt: string;
  source: "synthetic" | "emulator" | "staging" | "production-read-only";
  summary: {
    teachers: number; projectedClasses: number;
    legacyStudents: number; projectedStudents: number; archivedStudents: number;
    legacySubjects: number; projectedSubjects: number;
    reservations: number; results: number; archivedResults: number;
    readyAssignments: number; blockedAssignments: number;
  };
  issues: Array<{
    fingerprint: string;
    code: ReadinessIssueCode;
    severity: "blocking" | "warning";
    entityType: "configuration" | "teacher" | "class" | "reservation" | "student" |
      "subject" | "result" | "resultNotification" | "archive" | "operation";
    entityId: string;
    relatedIds: string[];
    explanation: string;
    proposedRepair: RepairKind | null;
    observed: { pathKinds: string[]; versions: number[]; evidenceHash: string };
  }>;
}
```

`fingerprint` is SHA-256 over the issue code and canonical observed evidence, excluding display text and generation time. The report distinguishes source counts from projected target counts and classifies intentional archives separately from broken references.

Blocking issue codes: `MISSING_CLASS_NAME`, `INVALID_CLASS_NAME`, `INVALID_LEGACY_RESERVATION_KEY`, `NORMALIZED_CLASS_COLLISION`, `CASE_VARIANT_CLASS_COLLISION`, `DUPLICATE_CLASS_TEACHERS`, `MISSING_RESERVATION`, `ORPHAN_RESERVATION`, `RESERVATION_OWNER_MISMATCH`, `TEACHER_WITH_MULTIPLE_CLASSES`, `MISSING_ACCOUNT_STATUS`, `ASSIGNMENT_VERSION_MISMATCH`, `PARTIALLY_MIGRATED_ASSIGNMENT`, `ORPHAN_ROSTER`, `ORPHAN_SUBJECTS`, `INVALID_SUBJECT_LIST`, `INVALID_TERM_KEY`, `DUPLICATE_SUBJECT_NAME`, `SUBJECT_COUNT_EXCEEDED`, `DUPLICATE_STUDENT_ID`, `INVALID_STUDENT_NAME`, `INVALID_GUARDIAN_EMAIL`, `RESULT_WITHOUT_STUDENT`, `AMBIGUOUS_RESULT_OWNER`, `INVALID_RESULT_REVISION`, `INVALID_LEGACY_TIMESTAMP`, `LEGACY_NOTIFICATION_UNCERTAIN`, `AMBIGUOUS_NOTIFICATION_OWNER`, `DEMO_REAL_ASSIGNMENT`, `REMOVED_TEACHER_ASSIGNED`, `CLEANUP_PENDING_ASSIGNED`, `AUTH_STATE_DRIFT`, `TIMEZONE_MISSING`, `TIMEZONE_INVALID`.

Warnings include `CASE_VARIANT_SAME_ASSIGNMENT` when one teacher/reservation pair differs only in presentation case, `LEGACY_SUBJECT_METADATA_UNKNOWN`, `LEGACY_RESULT_AUTHOR_UNKNOWN`, and `EXPECTED_ARCHIVED_RESULT`. An archived student with retained result terms is expected when its orphan/archive record proves the relationship; it is not `RESULT_WITHOUT_STUDENT`.

`ReadinessIssueCode` is the closed union of the blocking and warning codes listed above. `RepairKind` is the closed union `CREATE_MISSING_LEGACY_RESERVATION | NORMALIZE_LEGACY_RESERVATION | DETACH_REMOVED_TEACHER | LINK_UNAMBIGUOUS_ORPHAN_ROSTER | RESOLVE_EXPLICIT_COLLISION`. The first two are the only pre-foundation apply-capable kinds. The remaining kinds are plan-only until the class-owned foundation exists; the final kind additionally requires an explicit administrator-selected resolution and a separately reviewed request. Preflight never proposes an ambiguous resolution automatically.

### 9.2 Repair operation

The WP2.2 repair tool defaults to plan-only. Before the class-owned foundation exists, apply mode is hard-disabled for production and staging and may run only against an explicitly identified Firebase emulator/demo project. Apply re-reads and requires `maintenanceLock === true`, `phase === "maintenance"`, and `runId === report.runId` inside the repair transaction; every other phase is plan-only. Its only allowed effects are creating a missing legacy reservation at `classAssignments/{classKey(sourceTeacher.className)}` or transactionally replacing an unambiguous legacy reservation at that same canonical safe legacy key, using the existing exact `{teacherId, className}` shape. Here `classKey(value)` is exactly `encodeURIComponent(value.trim().toLowerCase())`; an unsafe/invalid key is blocking and is never written. It cannot create `classes`, move students/subjects, rewrite results, detach teachers, link orphan rosters or resolve collisions. Those effects remain plan-only until the compatible foundation is deployed and the later migration package is authorized.

The future `POST /api/admin/class-assignment-repairs` endpoint is disabled unless `repairEnabled` is true, the maintenance lock is active, the control record phase and run ID match the readiness run, and the requested kind is allowed for the deployed foundation phase. It requires admin authorization, a UUID idempotency key, readiness run ID, issue fingerprint and an allow-listed repair kind.

```json
{
  "runId": "readiness-run-id",
  "issueFingerprint": "sha256",
  "repairKind": "CREATE_MISSING_LEGACY_RESERVATION",
  "expected": {
    "teacherId": "teacher-id",
    "normalizedClassName": "jss 1",
    "observedEvidenceHash": "sha256"
  },
  "resolution": {}
}
```

The transaction re-reads the maintenance fence, feature flag and all evidence represented by the fingerprint. Changed evidence returns `409 REPAIR_EVIDENCE_STALE`.

Repair receipts use a separate `classAssignmentRepairs/{repairId}` schema because a repair may concern one teacher, one reservation or an orphan rather than two teachers:

```ts
interface AssignmentRepairReceipt {
  repairId: string;
  idempotencyKeyHash: string;
  requestFingerprint: string;
  actorAdminEmail: string;
  runId: string;
  issueFingerprint: string;
  repairKind: RepairKind;
  targetRefs: string[];
  beforeEvidenceHash: string;
  afterEvidenceHash: string;
  auditEventId: string;
  completedAt: FirebaseFirestore.Timestamp;
}
```

After the class-owned foundation is deployed, allowed repair kinds remain limited to operations that do not guess: create a missing reservation for one unambiguous teacher/class pair, normalize an unambiguous reservation, detach a removed teacher into a vacant class, or link an unambiguous orphan roster. Collisions, duplicate owners and ambiguous results require an administrator to choose an explicit target in a separately reviewed request. Every applied repair produces a receipt and audit event. Manual Firestore edits are not part of recovery. Production migration and production repair application remain Work Package 2.5 or later, not WP2.2.

### 9.3 Admin dashboard states

`loading`, `ready`, `blocked`, `maintenance`, `submitting`, `completed`, `notification_pending`, `conflict`, `rate_limited`, and `failed`. Before confirmation the UI shows both teachers, both classes, student/subject counts, versions, eligibility and the exact before/after assignment. A conflict forces refresh and reconfirmation.

### 9.4 Teacher states

`current`, `assignment_change_detected`, `revalidating`, `loading_new_class`, `ready`, `stale_work_rejected`, and `blocked`. Previous-class content is hidden at detection. A successful revalidation preserves login and loads the new class automatically.

Persistent teacher history is stored at `teachers/{teacherId}/assignmentHistory/{operationId}` with old/new class IDs and names, resulting version, operation type, effective Timestamp, school timezone and `acknowledgedAt: Timestamp | null`. It contains no other teacher’s email and no student/guardian/result data. The server creates history with the assignment operation. `POST /api/teacher/assignment-history/{operationId}/acknowledge` verifies the teacher/session and current history owner, then sets `acknowledgedAt` idempotently. The dashboard returns a scoped DTO containing only the signed-in teacher’s entries.

### 9.5 Parent continuity

Parents receive no exchange controls or assignment notification. Their child list continues through class-owned student records. Published report snapshots remain unchanged. A teacher exchange alone never creates a result notification.

### 9.6 Assignment-notification retry

`POST /api/admin/assignment-notifications/{jobId}/retry` requires a non-demo admin and rate limit. `failed` before external acceptance or `pending` may be reset to `pending` idempotently after current operation/recipient validation. `sending` is indeterminate and cannot be retried; it returns `409 DELIVERY_UNCERTAIN` until an explicit reconciliation records `sent` or safely confirms no acceptance. `sent` returns the stored success, and `cancelled` requires a new job-producing operation rather than revival.

Admin assignment history returns privacy-safe operation summaries and notification status only. It excludes recipient email unless the administrator is opening the specific delivery record for an authorized retry; ordinary tables show masked delivery state.

## 10. Current-system affected-path inventory

“Change” means a later Phase 2 package must update the path or assumption; Work Package 2.1 does not make that change.

| Reader/writer | Current path | Trusted identity and assumption | Later change |
|---|---|---|---|
| `lib/teacherClasses.ts` `reserveClass` | `classAssignments/{classKey}`, all `teachers` | Server transaction; class name uniquely belongs to teacher UID | Create/rename class records and preserve class ID/version/reservation invariants |
| `app/api/create-profile/route.ts` `POST` | `teachers/{uid}`, `accessKeys`, `classAssignments`, `removedAccounts`, `auditLog`; parent uses collection-group `students` | Verified Firebase token; new teacher owns class named in profile | Create a stable class and assignment pair; obey maintenance lock |
| `lib/accountManagement.ts` `createManagedAccount` | `accountProvisioning`, `teachers`, `classAssignments`, `auditLog` | Verified non-demo admin actor; teacher UID becomes roster parent | Create class-owned assignment and compatible profile fields |
| `lib/accountManagement.ts` `removeManagedAccount` | `teachers/{uid}/students`, `classAssignments`, `orphanedStudents`, `orphanedTeachers`, `removedAccounts`, `auditLog` | Admin; physical teacher subtree is current roster | Resolve assigned class, make class vacant/archive per reviewed action, never archive another teacher’s class |
| `app/api/admin/teachers/class-name/route.ts` `POST` | teacher profile and class reservation | Admin; rename is teacher profile mutation | Rename stable class and reservation atomically; increment appropriate metadata version; lock-aware |
| `app/api/validate-class/route.ts` `POST` | query `teachers.className` | Unauthenticated/rate-limited; teacher profile is uniqueness source | Check normalized reservation through safe server response |
| `app/api/admin/teachers/route.ts` `GET/POST/DELETE` | teachers and per-teacher student subcollections | Admin; count below teacher UID | Resolve class-owned counts/readiness; creation/removal uses class service |
| `app/api/admin/stats/route.ts` `GET` | teachers, parents, orphaned records, each teacher’s students | Admin; teacher UID partitions students | Count class-owned students without double counting |
| Admin Teachers page | `/api/admin/teachers`, class-name route | Admin session and returned teacher/class coupling | Show readiness and, later, exchange UI; no direct Firestore |
| Admin Orphaned page | orphan/teacher APIs | Admin; assign target is teacher UID | Target stable class and expected assignment version |
| `app/api/admin/orphaned/assign/route.ts` `POST` | `orphanedStudents`, target teacher students, result terms, audit | Admin; moving to teacher subtree grants ownership | Move to class path; set operational `classId`; preserve history; version/lock check |
| `app/api/teacher/students/route.ts` `mutate` | `teachers/{session.uid}/students`, orphaned students, audit | Verified teacher session UID is roster | Resolve assigned class inside transaction and require expected version |
| Teacher Students page | direct read of teacher students; mutations through server | `user.uid` is roster; component state remains after assignment change | Read class path; assignment generation remount; pass expected version |
| Teacher Results page student reads | teacher students and result terms | `user.uid` is roster | Read assigned class students and bind async generation/version |
| Teacher Results page subject reads/writes | teacher subjects; direct `setDoc` | Rule-authorized teacher UID path | Move subjects to class path and all writes to version-checked server API |
| Teacher Results page save/publish | results and publish APIs | Server later rechecks teacher UID roster | Supply expected version; server resolves class transactionally |
| Teacher Preview page | direct teacher-student reads; result API | `user.uid` is roster | Read class students; expected version on edits; cancel stale generations |
| Teacher Print page | `reportClient` using teacher UID | `user.uid` is roster | Use assigned class; exports retain historical snapshots |
| Teacher Dashboard page | teacher subjects and `loadClassSummary(user.uid)` | Teacher UID identifies subjects/students | Query assigned class and key cache by class/version |
| `lib/reportClient.ts` teacher readers | teacher students, teacher profile, result terms | Teacher UID is roster and current metadata fallback | Accept class ID; never relabel missing historical snapshots |
| `app/api/teacher/results/route.ts` `POST` | teacher student, result, audit | Session UID both author and current owner | Resolve class/version; preserve original history; record current editor |
| `app/api/publish-results/route.ts` `POST` | teacher students, results, notifications, settings, audit, profile cache | Session UID defines cohort and notification identity | Resolve class/version; class-based job identity; class cache/readiness |
| `lib/notifications.ts` worker | job, teacher student, result | Job teacher UID remains roster owner | Resolve class membership twice; publisher only attribution |
| `app/api/send-email/route.ts` | teacher profile and school settings | Verified teacher; sends only to own email | No roster dependency; use timezone for assignment notices in separate jobs |
| `app/api/get-children/route.ts` | parent profile; collection-group students; physical teacher parent | Parent token email; teacher parent supplies current metadata | Query class students; current metadata from class/current teacher; history from result snapshots |
| `app/api/check-parent-email/route.ts` | collection-group students by parent email | Rate-limited email claim; existence only | Same query against class-owned students; retain privacy-safe response |
| `app/api/admin/parents/route.ts` `GET` | collection-group students filtered to physical `teachers` parents | Admin; only teacher-owned paths count children | Use shared authoritative-source resolver and count each authoritative student once |
| `app/api/demo-parent-counts/route.ts` `GET` | collection-group students by configured demo parent email | Public aggregate response; every matching path currently counts | Restrict to authoritative isolated demo classes and deduplicate; never count real-class data through demo identities |
| Parent dashboard | `/api/get-children` | Verified parent session | No path knowledge; continuity response remains compatible |
| `lib/reportClient.ts` parent reader | result then `teachers/{owner}/students` | result teacher owner identifies student path | Use result `classId` and class student; legacy fallback only before class ready |
| Parent Results page | report client | Published result plus linked student | No exchange UI; preserve snapshots and access continuity |
| `firestore.rules` teacher profile | `teachers/{uid}` | Auth UID owns profile | Continue own-profile read; assignment fields server-only |
| `firestore.rules` students/subjects | teacher subcollections | Path teacher ID is owner; subjects browser-writable | Authorize class path via assigned class/version; deny all direct writes |
| `firestore.rules` results | result owner teacher plus teacher student existence | Teacher UID/path proves class membership | Check stable result/class/student relationship and current assignment |
| `lib/verifySession.ts` / `app/api/session` | Firebase Auth and teacher/parent profile | Profile existence/email verification authorizes portal | Include status, assignment ID/version/readiness; suspended/blocked fail closed for class work |
| `app/api/auth/me/route.ts` | profile | Verified session | Return assigned class ID/version/state; no trust in client cache |
| Teacher protected layout / `ProtectedHistoryGuard` | session plus `/api/auth/me` | Exact principal check; no assignment check | Validate assignment version; subscribe and fail closed on change |
| `AuthContext` | `/api/auth/me` | Current Firebase UID must match server profile | Store assignment ID/version and replace state by generation |
| `QueryProvider` / client-session helpers | memory query cache and cross-tab login/logout events | Session events clear query cache | Assignment event also hides/remounts all assignment-scoped state |
| `lib/firebase.ts` | memory Firestore cache; clears legacy IndexedDB | No persistent current cache | Retain memory-only policy; offline direct writes removed |
| `app/api/admin/login`, demo-login, `verifyAdminSession` | admins, adminSessions, audit | Hashed cookie and expiry; demo flag controls mutations | Exchange/repair checks non-demo actor; session record remains authoritative |
| `lib/demoAccounts.ts`, `policies.ts`, Firestore `demo()` | static demo email registry and claims | Shared demo identities are read-only | Demo teachers always ineligible for real classes; rules preserve isolation |
| `auditLog` writers and admin audit reader | audit collection ordered by timestamp | Server mutation creates actor record | New assignment audits use Timestamp plus timezone metadata; no client writes |
| `app/api/admin/audit/route.ts` and admin Audit page | `auditLog.orderBy(timestamp)` with string cursor | Admin session; visible events require ISO `timestamp` | Dual-write `timestamp`/`occurredAt`; later migrate reader, cursor and assignment display fields |
| `resultNotifications` | durable result-email queue | Teacher UID currently in identity/ownership | Class-based identity and membership validation; no duplicate from exchange |
| Existing background work | result notification delivery only | Retry state in job document | Add assignment notification worker later; both re-resolve authoritative state |
| `scripts/demo-audit.ts` | Auth, teacher/parent profiles, teacher students, collection-group students, results | Explicit configured demo identities; teacher UID is roster | Resolve isolated demo classes through the compatibility reader; remain read-only and sanitized |
| `scripts/demo-fix.ts` | Auth, parent profiles, configured demo teacher students, results | Privileged script directly edits guardian links and publication | Obey maintenance fence and class/version checks; disable legacy writes once a demo class is ready; never run in production without separate authorization |

## 11. Compatibility and rollout requirements

1. Expand before contract: deploy readers that understand class-owned and legacy records before any production migration.
2. The migration maintenance lock blocks legacy and new assignment writers; a fallback reader alone is insufficient.
3. Before a class is `ready`, compatibility readers may use only the unambiguous teacher-owned source recorded by preflight. During a fenced copy, parent-facing reads use the last verified source marker rather than combining copies. After ready, legacy paths cannot authorize, count or accept writes.
4. Teacher `className`, result `ownerTeacherId`, ISO timestamp strings and teacher subcollections are temporary compatibility fields/paths only.
5. No compatibility fallback is allowed for ambiguous, duplicate, removed, demo or cleanup-pending ownership.
6. Parent queries require a collection-group `parentEmail` index on class-owned students; the existing collection-group field override is reusable because the collection ID remains `students`. Every candidate is canonicalized through migration state before use.
7. No composite exchange index is required when operation, teacher, class and reservation documents are direct reads. Any later filtered operation-history query must declare its actual index before deployment.
8. Rules and application are deployed in compatible order; stricter rules are not enabled before all relevant browser writes have moved to server APIs.
9. Production backup and migration belong to Work Packages 2.5 and later, not 2.2.
10. Legacy notification aliases and status precedence are established before class-owned publication can dispatch a canonical job.
11. Privileged maintenance scripts are readers or writers for compatibility purposes and must use the same fence and authoritative-source resolver as application routes.

## 12. Work Package 2.1 acceptance record

- Class-owned schema and compatibility meanings are frozen above.
- Invariants, eligibility, authorization, timezone and reversal behaviour are explicit.
- API, receipt, audit, job, readiness, repair, feature flag, maintenance lock and UI state contracts are explicit.
- The affected reader/writer inventory identifies every current ownership path found in application code and rules.
- No unresolved product decision materially changes migration preflight design.
