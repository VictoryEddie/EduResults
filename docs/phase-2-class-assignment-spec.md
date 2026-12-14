# Phase 2 identity, enrolment, assignment, and result contract

Status: amended and frozen for WP2.1 on 2026-12-14

Authority: `IMPLEMENTATION_PHASE_BACKLOG.md` Phase 2

Implementation: specification only; this package creates no records and changes no application behavior or rules.

## 1. Boundary and common rules

The earlier class-nested student proposal is superseded. Teacher-owned and class-owned roster paths are legacy migration inputs and temporary compatibility views only. The authoritative model is:

```text
students/{studentId}              teachers/{teacherId}
guardians/{guardianId}            academicYears/{academicYearId}
terms/{termId}                    classSections/{classSectionId}
enrollments/{enrollmentId}        teacherAssignments/{assignmentId}
guardianLinks/{linkId}            subjectOfferings/{offeringId}
results/{resultId}                resultRevisions/{revisionId}
resultCorrectionRequests/{id}     operations/{operationId}
auditEvents/{eventId}             notifications/{notificationId}
migrationState/{scopeId}
```

Relationship records, not current pointers or snapshots, are authoritative. Every privileged mutation resolves current authority on the server using transaction-consistent reads.

- `Timestamp` is a Firestore server timestamp stored in UTC; client clocks are not authoritative.
- Required fields are non-null unless their type includes `null` or `?`.
- IDs are immutable, non-empty Firestore document IDs of at most 128 characters.
- `version` is an integer >= 1 and increments once per successful aggregate mutation.
- Normalization is Unicode NFKC, trim, collapsed internal whitespace, and lowercase.
- Mutable names and emails never define document identity.
- Current pointers are caches. Missing or conflicting pointers fail closed for writes and never override relationships.
- `sourceLegacyRefs` are server-only migration evidence and never authorize access.
- Every target document includes required integer `schemaVersion`; version 1 is the initial entity contract unless a section explicitly declares version 2 (readiness/repair reports). Readers reject unknown future versions rather than guessing.

### Approved product decisions

The project owner approved these on 2026-12-14. Technical work must implement them and must not reopen them:

1. An already-corrected result may be corrected again only through a new request and approval; each success creates an immutable revision.
2. A retracted result requires separately authorized reopening and republication before correction.
3. Correction approval expires after 48 hours or first successful use.
4. Only the current authorized teacher may request/carry out correction; former authorship remains visible.
5. A parent may submit a suspected-error ticket but never edits a result.
6. Mid-term transfer preserves old-class submissions; the new teacher gets controlled continuation access without rewriting old work.
7. Pre-transfer published results remain attached to old enrolment/class/teacher snapshots; new work uses the new enrolment.
8. Authorized historical parent access continues after withdrawal/graduation unless link or retention policy ends it.
9. Probable duplicates are never auto-merged; admin review/approval is mandatory.
10. Class rename preserves section ID and records history.
11. Admin sees full assignment history; teacher sees own history; parent sees none.
12. Initial configurable timezone is `Africa/Lagos`, never a hard-coded runtime assumption.
13. Unknown historical grading/report configuration remains explicitly unknown/legacy and is never guessed.
14. Correction/retraction creates a privacy-safe parent notice containing no scores.
15. One bulk approval may cover the same error across multiple students only after admin reviews the exact students, records, and fields.

### Standing decision policy

Classify each issue as product or technical. Ask the owner only when product behavior, permissions, academic/legal/privacy/retention policy, pricing/cost, approved scope, or an approved decision would change. For technical issues: state realistic options, recommend the smallest safe option for the current Firestore/Next.js architecture, record evidence and trade-offs, identify affected contracts/packages, and verify proportionately. Technical convenience never silently expands Phase 2.

## 2. Permanent identities

### `students/{studentId}`

```ts
interface StudentRecord {
  studentId: string;
  admissionNumber: string;
  normalizedAdmissionNumber: string;
  legalName: { given: string; middle?: string; family: string };
  preferredName?: string;
  dateOfBirth?: string; // YYYY-MM-DD
  sex?: "female" | "male" | "other" | "unspecified";
  identityFingerprint: string; // duplicate signal, not authority
  status: "active" | "withdrawn" | "transferred" | "graduated" | "archived";
  statusReason?: string;
  currentEnrollmentId: string | null; // cache
  mergedIntoStudentId: string | null;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  statusChangedAt: Timestamp;
  sourceLegacyRefs?: string[];
}
```

`normalizedAdmissionNumber` is school-wide unique across non-merged records, including archived students. Identity correction changes fields/version, never `studentId`. Duplicate detection is only a signal. A controlled merge selects a survivor, checks all relationship versions, preserves both IDs/audit, archives the duplicate, and refuses conflicting enrolments or results. It never silently merges.

Transitions: `active -> withdrawn|transferred|graduated|archived`; `withdrawn|transferred -> active|archived`; `graduated -> archived`; `archived -> active` only by approved restore with a valid new/current enrolment. Restore never revives expired relationships.

### `teachers/{teacherId}`

```ts
interface TeacherRecord {
  teacherId: string; // Firebase Auth UID
  displayName: string;
  normalizedEmail: string; // mutable login/contact cache
  accountStatus: "active" | "suspended" | "removed" | "cleanup_pending" | "archived";
  isDemo: boolean;
  currentPrimaryAssignmentId: string | null; // cache
  assignmentVersion: number;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  sourceLegacyRefs?: string[];
}
```

The verified, enabled Auth identity must match profile UID/email. Suspension/removal preserves history. Restore does not revive ended assignments.

### `guardians/{guardianId}`

```ts
interface GuardianRecord {
  guardianId: string; // Firebase Auth UID
  displayName: string;
  normalizedEmail: string;
  accountStatus: "active" | "suspended" | "removed" | "cleanup_pending" | "archived";
  isDemo: boolean;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  sourceLegacyRefs?: string[];
}
```

Guardian access comes only from an effective active guardian link. Email matching may identify a migration candidate but never grants access after cutover.

## 3. Academic structure

```ts
interface AcademicYearRecord {
  academicYearId: string;
  label: string;
  startsOn: string; endsOn: string; // YYYY-MM-DD in school timezone
  state: "planned" | "open" | "closed" | "archived";
  schoolTimeZone: string; // valid IANA name
  version: number;
  openedAt: Timestamp | null; closedAt: Timestamp | null;
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface TermRecord {
  termId: string;
  academicYearId: string;
  code: string; displayName: string; sequence: number;
  startsOn: string; endsOn: string;
  state: "planned" | "open" | "closed" | "archived";
  configurationVersion: number;
  version: number;
  openedAt: Timestamp | null; closedAt: Timestamp | null;
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface ClassSectionRecord {
  classSectionId: string;
  academicYearId: string;
  levelCode: string; armCode: string;
  displayName: string; normalizedLevelArm: string;
  state: "planned" | "open" | "closed" | "archived";
  currentPrimaryTeacherAssignmentId: string | null; // cache
  assignmentVersion: number;
  version: number;
  predecessorSectionIds: string[];
  successorSectionIds: string[];
  createdAt: Timestamp; updatedAt: Timestamp;
}
```

Years and terms transition `planned -> open -> closed -> archived`. Reopening is a scoped, expiring, audited server operation. A term cannot be open outside an open year. `[academicYearId, code]` and `[academicYearId, sequence]` are unique. `[academicYearId, normalizedLevelArm]` is unique for non-archived sections, so JSS 1A in different years is distinct. Rename changes display fields only. Split/merge uses predecessor/successor IDs plus explicit enrolment movements.

## 4. Time-bound relationships

Intervals are half-open `[effectiveFrom, effectiveTo)`. At T, old access ends when `T >= effectiveTo`; new access starts when `T >= effectiveFrom`. Transfers normally use the same server timestamp, producing no overlap or gap.

### `enrollments/{enrollmentId}`

```ts
interface EnrollmentRecord {
  enrollmentId: string;
  studentId: string; academicYearId: string; classSectionId: string;
  entryTermId: string; exitTermId: string | null;
  status: "scheduled" | "active" | "completed" | "withdrawn" | "transferred" | "graduated" | "cancelled" | "archived";
  movementType: "admission" | "promotion" | "arm_transfer" | "mid_term_transfer" | "repetition" | "re_enrollment" | "withdrawal" | "graduation" | "archive";
  movementReason: string;
  effectiveFrom: Timestamp; effectiveTo: Timestamp | null;
  previousEnrollmentId: string | null; nextEnrollmentId: string | null;
  exceptionCode?: string;
  version: number;
  createdByActorId: string;
  createdAt: Timestamp; updatedAt: Timestamp;
  sourceLegacyRefs?: string[];
}
```

Transitions: `scheduled -> active|cancelled`; `active -> completed|withdrawn|transferred|graduated|archived`; terminal records never reactivate. Re-enrolment, promotion, repetition, and transfer create a new linked record. One active enrolment per student/academic period is allowed unless an approved exception is stored and audited. Historical reads may use past intervals; operational writes require the current active enrolment and version.

### `teacherAssignments/{assignmentId}`

```ts
interface TeacherAssignmentRecord {
  assignmentId: string;
  teacherId: string; classSectionId: string;
  role: "primary" | "subject" | "substitute";
  subjectOfferingId: string | null;
  status: "scheduled" | "active" | "ended" | "reversed" | "cancelled" | "archived";
  effectiveFrom: Timestamp; effectiveTo: Timestamp | null;
  previousAssignmentId: string | null;
  replacedByAssignmentId: string | null;
  reversalOfAssignmentId: string | null;
  version: number;
  createdByActorId: string;
  createdAt: Timestamp; updatedAt: Timestamp;
}
```

Transitions: `scheduled -> active|cancelled`; `active -> ended|reversed`; terminal history is immutable. Exchange ends two primary assignments and starts two new ones atomically. Replacement ends old/starts new; vacancy ends without replacement; substitute never changes the primary pointer. Reversal creates compensating assignments. Pointer synchronization is transactional.

### `guardianLinks/{linkId}`

```ts
interface GuardianLinkRecord {
  linkId: string;
  guardianId: string; studentId: string;
  relationship: "parent" | "guardian" | "sponsor" | "other";
  status: "pending" | "active" | "revoked" | "replaced" | "disputed" | "suspended" | "archived";
  effectiveFrom: Timestamp; effectiveTo: Timestamp | null;
  replacedByLinkId: string | null;
  version: number;
  createdByActorId: string;
  createdAt: Timestamp; updatedAt: Timestamp;
}
```

Transitions: `pending -> active|revoked|disputed`; `active -> revoked|replaced|disputed|suspended`; `suspended|disputed -> active|revoked`; `revoked|replaced -> archived`. Multiple guardians/children are allowed; overlapping duplicate active pair links are not. Student movement does not alter a link. Revocation ends access immediately.

### `subjectOfferings/{offeringId}`

```ts
interface SubjectOfferingRecord {
  offeringId: string;
  classSectionId: string; academicYearId: string; termId: string;
  subjectCode: string; subjectNameSnapshot: string;
  assignedTeacherAssignmentId: string | null;
  state: "planned" | "active" | "closed" | "archived";
  version: number;
  createdAt: Timestamp; updatedAt: Timestamp;
}
```

`[classSectionId, termId, subjectCode]` is unique. Assignment changes update the current offering/version but never historical results.

## 5. Results and immutable revisions

```ts
interface ResultRecord {
  resultId: string;
  studentId: string; enrollmentId: string; classSectionId: string;
  academicYearId: string; termId: string;
  subjectOfferingId: string | null;
  scope: "subject" | "term_summary";
  state: "draft" | "submitted" | "published" | "corrected" | "retracted" | "closed";
  closedFromState: "published" | "corrected" | "retracted" | null;
  currentRevisionId: string; revisionNumber: number;
  enrollmentVersion: number;
  assignmentId: string; assignmentVersion: number;
  continuationOfResultId: string | null;
  transferBoundaryAt: Timestamp | null;
  publicationSnapshot: ResultPublicationSnapshot | null;
  version: number;
  createdAt: Timestamp; updatedAt: Timestamp; publishedAt: Timestamp | null;
}

interface ResultPublicationSnapshot {
  studentDisplayName: string; admissionNumber: string;
  classDisplayName: string; teacherDisplayName: string;
  academicYearLabel: string; termDisplayName: string;
  subjectName: string | null;
  gradingConfiguration: HistoricalConfigurationReference;
  reportConfiguration: HistoricalConfigurationReference;
  schoolTimeZone: string;
}

type HistoricalConfigurationReference =
  | { kind: "versioned"; version: number; snapshotFingerprint: string }
  | { kind: "legacy_unknown"; migrationSnapshotFingerprint: string };

interface ResultRevisionRecord {
  revisionId: string; resultId: string; revisionNumber: number;
  kind: "draft" | "publication" | "correction" | "retraction";
  state: "staged" | "current" | "superseded" | "abandoned";
  parentVisible: boolean;
  scores: Array<{ subjectCode?: string; ca: number; exam: number; total: number; grade: string }>;
  remark: string;
  rankSnapshot: { rank: number | null; cohortSize: number; cohortFingerprint: string } | null;
  authoredByTeacherId: string | null;
  authorizedByAssignmentId: string | null;
  authorizedByAssignmentVersion: number | null;
  sourceRevisionId: string | null;
  originalTeacherId: string | null;
  continuingTeacherId: string | null;
  gradingConfiguration: HistoricalConfigurationReference;
  reportConfiguration: HistoricalConfigurationReference;
  correctionRequestId: string | null;
  supersedesRevisionId: string | null;
  contentFingerprint: string;
  createdAt: Timestamp;
}
```

Report DTOs and exports carry the same `HistoricalConfigurationReference` for grading and report layout. Migration mappings store its canonical fingerprint. Readiness emits warning `LEGACY_CONFIGURATION_UNKNOWN` when the explicit unknown variant is safe for historical display, and blocking `RESULT_CONFIGURATION_REFERENCE_INVALID` when neither discriminant validates. The variants are mutually exclusive; no numeric placeholder is permitted for `legacy_unknown`.

Result transitions are defined only by the explicit registry in section 13.8; there is no generic return-to-previous-state transition. Correction-request states remain separate. Publication creates an immutable revision/snapshot. Correction appends a revision and marks the prior revision superseded; nothing overwrites published history. Revisions are append-only. Ranking uses the exact section/term/scope cohort and records a cohort fingerprint.

### `resultCorrectionRequests/{requestId}`

```ts
interface ResultCorrectionRequestBase {
  schemaVersion: 1;
  requestId: string;
  origin: "current_teacher" | "guardian_dispute" | "admin";
  requesterActorId: string; routedToAdmin: boolean; reason: string;
  state: "pending" | "approved" | "staging" | "partially_staged" | "staged" |
    "finalizing" | "finalized" | "rejected" | "revoked" | "expired" | "cancelled";
  authorizationTokenHash: string | null;
  authorizedTeacherId: string | null;
  authorizedAssignmentId: string | null;
  approvedTargetListFingerprint: string | null;
  expiresAt: Timestamp | null; finalizedAt: Timestamp | null;
  decidedByAdminId: string | null; decidedAt: Timestamp | null;
  version: number;
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface SingleResultCorrectionRequest extends ResultCorrectionRequestBase {
  kind: "single";
  state: "pending" | "approved" | "staging" | "staged" | "finalizing" |
    "finalized" | "rejected" | "revoked" | "expired" | "cancelled";
  studentId: string;
  resultId: string;
  requestedRevisionId: string;
  expectedResultVersion: number;
  permittedFieldPatchFingerprint: string;
}

type ResultCorrectionRequest = SingleResultCorrectionRequest;

// Stored only at bulkCorrectionOperations/{parentOperationId}. It never embeds
// child IDs or target payloads; those live in the immutable child subcollection.
interface BulkCorrectionOperation {
  schemaVersion: 1;
  parentOperationId: string;
  manifestFingerprint: string;
  approvalArtifactFingerprint: string | null;
  approvalArtifactVersion: number | null;
  approvalArtifactStatus: "absent" | "verified" | "invalid";
  rankingPlanFingerprint: string | null;
  rankingPlanVersion: number | null;
  rankingPlanStatus: "absent" | "verified" | "invalid";
  expectedChildCount: number;
  stagedChildCount: number;
  conflictCount: number;
  failureCount: number;
  finalizedCount: number;
  state: "draft" | "awaiting_approval" | "approved" | "staging" |
    "partially_staged" | "ready_to_finalize" | "finalizing" | "finalized" |
    "cancelled" | "expired" | "revoked" | "failed";
  approvalIdentityFingerprint: string | null;
  approvalExpiresAt: Timestamp | null;
  leaseGeneration: number;
  leaseOwner: string | null;
  leaseExpiresAt: Timestamp | null;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  finalizedAt: Timestamp | null;
  lastErrorCode: string | null;
}

interface BulkCorrectionChild {
  schemaVersion: 1;
  childId: string;
  parentOperationId: string;
  studentId: string;
  resultId: string;
  expectedRevisionId: string;
  expectedResultVersion: number;
  permittedFieldPatchFingerprint: string;
  operationId: string;
  state: "pending" | "staged" | "conflict" | "failed" | "cancelled" | "finalized";
  stagedRevisionId: string | null;
  outcomeCode: string | null;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  finalizedAt: Timestamp | null;
}

interface BulkApprovalCalculationArtifact {
  schemaVersion: 1;
  artifactVersion: number;
  parentOperationId: string;
  manifestFingerprint: string;
  childCount: number;
  serializedParentBytes: number;
  documentReadBytes: number;
  documentWriteBytes: number;
  documentDeleteBytes: number;
  indexEntryAddBytes: number;
  indexEntryDeleteBytes: number;
  transformCount: number;
  relatedOperationWriteBytes: number;
  transactionReadCount: number;
  transactionWriteCount: number;
  aggregateRequestBytes: number;
  limitPolicyVersion: number;
  artifactFingerprint: string;
  createdAt: Timestamp;
}

interface BulkRankingPlanArtifact {
  schemaVersion: 1;
  artifactVersion: number;
  parentOperationId: string;
  manifestFingerprint: string;
  cohortFingerprint: string;
  entryCount: number;
  entriesFingerprint: string;
  artifactFingerprint: string;
  createdAt: Timestamp;
}

interface ResultReopeningAuthorization {
  schemaVersion: 1;
  authorizationId: string;
  resultId: string;
  retractedRevisionId: string;
  expectedResultVersion: number;
  authorizedTeacherId: string;
  authorizedAssignmentId: string;
  state: "approved" | "consumed" | "revoked" | "expired";
  tokenHash: string;
  expiresAt: Timestamp;
  approvedAt: Timestamp;
  consumedAt: Timestamp | null;
  version: number;
}

interface ResultRepublicationRequest {
  schemaVersion: 1;
  requestId: string;
  resultId: string;
  draftRevisionId: string;
  expectedResultVersion: number;
  requesterTeacherId: string;
  requesterAssignmentId: string;
  state: "pending" | "approved" | "rejected" | "revoked" | "expired" | "consumed";
  tokenHash: string | null;
  expiresAt: Timestamp | null;
  decidedByAdminId: string | null;
  decidedAt: Timestamp | null;
  consumedAt: Timestamp | null;
  version: number;
}
```

## 6. Published-result correction workflow

1. Server verifies the exact result/revision/student/term. Teacher origin requires the current eligible assignment; guardian origin requires an effective active link. Former teachers gain no class access.
2. A pending request is exact-scope and idempotent. Competing open requests are shown to the administrator.
3. Approval re-reads versions and records one current teacher/assignment. It stores only a hash of a random, expiring, single-use token. Approval grants submission only, not browsing.
4. Revocation, expiry, assignment end, suspension/removal, result-version change, or term re-closure invalidates unused approval.
5. Submission checks token and every request/result/revision/assignment version. A single request stages then atomically finalizes one correction; a bulk request follows section 6.2 and cannot expose partial staging.
6. Expected versions permit exactly one winner per target. Lost-response retry replays the same parent or child operation receipt.
7. Finalization recalculates the exact cohort and creates durable guardian notifications. Notification failure never rolls back a finalized correction.
8. Retraction, reopening, and republication use separate scoped, expiring, audited authorizations and never make history mutable.

### 6.1 Retracted-result reopening and republication

Reopening authorization is stored at `results/{resultId}/reopeningAuthorizations/{authorizationId}`. Admin approval targets the exact retracted current revision, result version, current teacher, and assignment. It expires exactly 48 hours after approval and is single-use. Consumption transactionally verifies token, time, current result/revision/version/teacher/assignment; creates a new draft revision with `sourceRevisionId` equal to the retraction revision; changes result `retracted -> draft`; records `result_reopened_for_republication`; and consumes the authorization. Parent visibility remains false and no parent notification is created. Failure codes are `REOPENING_STALE_RESULT`, `REOPENING_TEACHER_CHANGED`, `REOPENING_EXPIRED`, `REOPENING_ALREADY_USED`, and `REOPENING_FORBIDDEN`. Same key/request replays; no state change occurs on failure.

Republication request is stored at `results/{resultId}/republicationRequests/{requestId}`. The current teacher submits the exact completed draft revision and expected result version. Admin independently approves or rejects it. Approval expires exactly 48 hours after decision and authorizes only that revision/version. Consumption verifies current teacher/assignment, token, revision fingerprint, version, cohort, and configuration; appends a new immutable publication revision; changes `submitted -> published`; preserves all earlier publication/retraction revisions; recalculates the exact cohort; records `result_republished`; consumes approval; restores parent visibility; and creates a privacy-safe notification with no scores. Failure codes are `REPUBLICATION_STALE_REVISION`, `REPUBLICATION_STALE_RESULT`, `REPUBLICATION_EXPIRED`, `REPUBLICATION_ALREADY_USED`, `REPUBLICATION_COHORT_CONFLICT`, and `REPUBLICATION_FORBIDDEN`. Reopening approval can never satisfy republication approval.

### 6.2 Single and bulk correction execution

A `single` request stages one correction revision, then finalizes it atomically with result pointer, cohort/rank, request state, audit, and notification jobs. Approval expires after 48 hours or first successful finalization.

A bulk correction is rooted at `bulkCorrectionOperations/{parentOperationId}` with children at `bulkCorrectionOperations/{parentOperationId}/children/{childOperationId}`. The parent contains only the fields in `BulkCorrectionOperation`; in particular, it contains no child-ID array, calculation components, ranking entries, or target payload. It stores only artifact fingerprints, versions, and status summaries. Children form an immutable, queryable manifest ordered by `childOperationId`. The parent `manifestFingerprint` is SHA-256 over the ordered canonical child fingerprints and `expectedChildCount`. Adding, removing, reordering, or changing any child or permitted-field fingerprint after approval returns `BULK_APPROVAL_INVALIDATED`, clears the approval identity/expiry, marks both artifact statuses `invalid`, and requires new artifacts and approval. Child ID is SHA-256 over canonical `["bulk-correction-child-v1", parentOperationId, resultId, expectedRevisionId, expectedResultVersion, permittedFieldPatchFingerprint]`. Each child has its own operation receipt.

The immutable calculation summary is stored at `bulkCorrectionOperations/{parentOperationId}/artifacts/approvalCalculation`; any per-child calculation evidence is stored at `.../artifacts/approvalCalculation/entries/{childOperationId}`. The immutable ranking summary is stored at `bulkCorrectionOperations/{parentOperationId}/artifacts/rankingPlan`; its per-child/cohort entries are stored at `.../artifacts/rankingPlan/entries/{entryId}`. Summary documents implement the two artifact interfaces above. Entry documents contain `schemaVersion`, `artifactVersion`, `parentOperationId`, the child/cohort identity, exact calculation or ranking inputs/outputs, `entryFingerprint`, and `createdAt`. Summary `artifactFingerprint` is SHA-256 over canonical `[schemaVersion, artifactVersion, parentOperationId, manifestFingerprint, orderedEntryFingerprints, summaryFields]`. Create-or-compare permits an identical replay; any mutation or differing replay is `BULK_ARTIFACT_IMMUTABLE`. The parent fields must exactly equal the stored summary versions/fingerprints before their statuses may become `verified`.

The only parent states are `draft`, `awaiting_approval`, `approved`, `staging`, `partially_staged`, `ready_to_finalize`, `finalizing`, `finalized`, `cancelled`, `expired`, `revoked`, and `failed`. Each child staging transaction verifies the approved manifest and expiry, stages at most one hidden immutable revision, and transactionally changes that child plus exactly one matching parent counter. Retrying the same child operation compares the stored receipt and makes no second counter change. A reconciliation transaction recomputes counters from the child query before `ready_to_finalize`; disagreement returns `BULK_COUNTER_MISMATCH` and moves the parent to `failed`. Partial staging never changes a current result pointer or parent visibility.

Finalization requires every immutable child staged, zero conflict/failure/cancelled children, and both parent artifact statuses `verified`. Immediately before approval and again before acquiring the finalization lease, the server re-reads both immutable artifact summaries and their entry fingerprints and proves their versions/fingerprints equal the parent, the calculation artifact binds the current manifest, the ranking artifact binds the same manifest and current cohort, approval is unexpired/unrevoked, and manifest fingerprint/count equal the complete child query. Any mismatch is `BULK_ARTIFACT_MISMATCH` and writes no approval or lease. Transition to `finalizing` acquires a versioned, generation-checked lease. The activation transaction re-reads the parent, every child, both artifact summaries, every result/current revision/cohort record, the manifest and counters, then switches all result pointers and visibility atomically; it also changes every child to `finalized`, updates `finalizedCount`, changes the parent to `finalized`, and creates the audit and notification jobs in that successful atomic commit. No bounded group is pre-activated and no job exists for an uncommitted activation. If the transaction fails before commit, the lease owner transactionally returns the parent to `ready_to_finalize`, records a safe error code, and increments version and lease generation. If the worker crashes, an expired lease is reclaimed only after a reread proves the parent is still `finalizing` and no activation committed; recovery performs the same return to `ready_to_finalize`. The recovered parent may then be retried, cancelled, expired, or revoked. While a finalization lease is active, cancellation, revocation, and expiry return `BULK_FINALIZATION_IN_PROGRESS` and wait for its outcome. After `finalized`, they are forbidden. Cancellation, revocation, or expiry before `finalizing` transactionally abandons staged revisions and leaves current publications unchanged. Lost-response retry reads and returns the stored finalized receipt.

Boundedness is checked before the request may enter `awaiting_approval`, again before approval is committed, and immediately before entering `finalizing`. The approval-calculation artifact records the serialized parent size, immutable child-document count, complete activation read/write counts, bytes for every document read, written, or deleted, bytes for every index entry added or deleted, transform count, bytes for audit/notification/operation and all other related writes, and their aggregate request estimate. The 8 MiB estimate is the sum of those document, index-mutation, transform, and related-operation components for the complete atomic activation—not merely serialized write payload. Because children, calculation entries, and ranking entries are subcollections, parent size is constant with respect to their counts. If an index definition or value prevents a safe upper bound, the result is `BULK_SCOPE_TOO_LARGE`.

The server rejects unless: aggregate request estimate is at most 8 MiB (20% below Firestore's documented 10 MiB request limit); every participating document estimate, including the parent, is at most 768 KiB (25% below the 1 MiB document limit); each document uses at most 32,000 index entries and 6.4 MiB total index-entry size, with each entry at most 6 KiB (20% below the documented 40,000, 8 MiB, and 7.5 KiB limits); field transforms on any one document are at most 400 (20% below 500); and measured p95 execution is at most 15 seconds lock-held, 45 seconds idle, and 202.5 seconds total (25% below the documented 20/60/270-second limits). Read/write counts describe the complete one-transaction activation; no unlimited document count is inferred where Firebase publishes no separate count. Any new lower documented hard limit applies immediately and must retain at least 20% headroom; no undocumented higher limit is assumed. Every pre-approval or pre-finalization limit failure is `BULK_SCOPE_TOO_LARGE`, writes no approval/lease, and requires the administrator to divide the targets into separately reviewed bulk requests. These checks are necessary but do not replace Firestore's final enforcement.

### 6.3 Mid-term transfer continuation

The movement transaction closes the old enrolment at boundary `T` and starts the new enrolment at the same `T`. Authority checks use half-open intervals, so the former teacher cannot write at or after `T`. Published pre-boundary results remain attached to old enrolment, section, assignment, teacher/configuration snapshots, and old cohort. Old drafts/submissions remain immutable read-only historical segments.

Continuation requires admin approval targeting student, old/new enrolments, exact source draft revision, subject identity, target offering, and versions. The service creates a distinct target-enrolment result/draft; sets `continuationOfResultId` and revision `sourceRevisionId`; records original and continuing teacher IDs; copies only approved score fields as provenance-tagged starting values; and never advances or overwrites the old result. Subject mapping uses stable subject identity plus the new section/term offering. Missing, closed, duplicate, or conflicting offering returns `TRANSFER_SUBJECT_OFFERING_REQUIRED` or `TRANSFER_SUBJECT_OFFERING_CONFLICT` and requires admin resolution.

Report DTOs return ordered historical/current segments with each segment's section, enrolment interval, teacher attribution, revision, and configuration reference. A publication ranks only within the section/enrolment cohort effective for that revision; old/new cohorts are never combined for a historical rank. Parent reports label each published segment. Dispatch resolves the current guardian link and current enrolment recipient context while retaining publication attribution. Analyzer codes are `MIDTERM_CONTINUATION_MISSING`, `MIDTERM_CONTINUATION_AMBIGUOUS`, `TRANSFER_SUBJECT_OFFERING_REQUIRED`, `TRANSFER_SUBJECT_OFFERING_CONFLICT`, and `TRANSFER_COHORT_UNRECONSTRUCTABLE`.

## 7. Safety contracts

```ts
interface OperationRecord {
  operationId: string; operationType: string;
  idempotencyKeyHash: string; requestFingerprint: string;
  actor: { actorId: string; role: "admin" | "teacher" | "guardian" | "system"; sessionIdHash?: string };
  scopeIds: string[]; expectedVersions: Record<string, number>;
  state: "started" | "completed" | "failed" | "abandoned";
  resultFingerprint: string | null;
  resultSummary: Record<string, string | number | boolean | null> | null;
  auditEventIds: string[];
  version: number;
  startedAt: Timestamp; completedAt: Timestamp | null; expiresAt: Timestamp | null;
}

interface AuditEventRecord {
  eventId: string; operationId: string; eventType: string;
  actor: { actorId: string; role: string; authUid?: string };
  subjectRefs: string[];
  beforeFingerprint: string | null; afterFingerprint: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reasonCode: string; occurredAt: Timestamp; schemaVersion: number;
}

interface NotificationRecord {
  notificationId: string; type: string; operationId: string;
  recipientGuardianId: string | null; recipientTeacherId: string | null;
  recipientAddressSnapshot: string; payloadFingerprint: string;
  state: "pending" | "reserved" | "sending" | "sent" | "failed" | "cancelled";
  attemptCount: number; nextAttemptAt: Timestamp | null;
  leaseGeneration: number;
  leaseExpiresAt: Timestamp | null; deliveryProviderId: string | null;
  lastErrorCode: string | null;
  version: number;
  createdAt: Timestamp; updatedAt: Timestamp; sentAt: Timestamp | null;
}

interface MigrationStateRecord {
  scopeId: string;
  phase: "idle" | "preflight" | "decision_required" | "backup_required" | "maintenance" | "migrating" | "verifying" | "blocked" | "complete";
  maintenanceFence: {
    enabled: boolean;
    generation: number;
    runId: string | null;
    ownerOperationId: string | null;
    leaseExpiresAt: Timestamp | null;
  };
  datasetFingerprint: string | null; reportFingerprint: string | null;
  cursor: string | null; readiness: "unknown" | "ready" | "blocked";
  blockingIssueIds: string[]; ownerOperationId: string | null;
  version: number; updatedByActorId: string; updatedAt: Timestamp;
}

interface StoredLegacyAssignmentNotificationJob {
  schemaVersion?: 1;
  identityVersion?: 1;
  operationId: string;
  teacherId: string;
  classId: string;
  assignmentVersion: number;
  recipientEmail: string;
  notificationType: "class_assigned" | "class_exchange_reversed";
  status: "pending" | "reserved" | "sending" | "sent" | "failed" | "cancelled";
  attemptCount: number;
  createdAt: Timestamp;
  reservedAt?: Timestamp;
  dispatchStartedAt?: Timestamp;
  sentAt?: Timestamp;
  lastErrorCode?: string;
}

interface NormalizedLegacyAssignmentNotificationView {
  identityVersion: 1;
  notificationId: string;
  operationId: string;
  recipientTeacherId: string;
  classSectionId: string;
  assignmentVersion: number;
  recipientAddressSnapshot: string;
  purpose: "class_assigned" | "class_exchange_reversed";
  state: "pending" | "reserved" | "sending" | "sent" | "failed" | "cancelled";
  attemptCount: number;
  createdAt: Timestamp;
  reservedAt: Timestamp | null;
  dispatchStartedAt: Timestamp | null;
  sentAt: Timestamp | null;
  lastErrorCode: string | null;
}

interface TargetAssignmentNotificationJob {
  schemaVersion: 1;
  identityVersion: 2;
  notificationId: string;
  operationId: string;
  assignmentId: string;
  recipientTeacherId: string;
  recipientAddressFingerprint: string;
  purpose: "class_assigned" | "class_exchange_reversed";
  templateVersion: number;
  schoolTimezone: string;
  effectiveAt: Timestamp;
  state: "pending" | "reserved" | "sending" | "sent" | "failed" | "cancelled";
  leaseGeneration: number;
  leaseOwner: string | null;
  leaseExpiresAt: Timestamp | null;
  dispatchStartedAt: Timestamp | null;
  providerReceiptFingerprint: string | null;
  attemptCount: number;
  uncertaintyReason: string | null;
  lastErrorCode: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  sentAt: Timestamp | null;
  cancelledAt: Timestamp | null;
  version: number;
}

type StoredAssignmentNotificationJob =
  | StoredLegacyAssignmentNotificationJob
  | TargetAssignmentNotificationJob;
```

Same operation type/key/request/actor replays stored completion; same key with different request/actor fails. Expired started operations are recovered only after authoritative reconciliation. Audit events are server-created, append-only, immutable, and privacy-minimized. Notification IDs derive from type/operation/recipient/payload. Unknown provider outcome stays `sending` until proven safe or manually decided. Recipient authority is re-read before reservation. Migration writes require matching run, unexpired lease, phase, dataset fingerprint, and version. Abandoned locks recover only after lease expiry and audited reconciliation.

Assignment notification identity v2 is authoritative for every newly created job. Its ID is the 64-character lowercase hexadecimal SHA-256 digest of UTF-8 canonical JSON `["assignment-notification-v2", operationId, recipientTeacherId, purpose, templateVersion]`, and the record carries `identityVersion: 2`. Canonical JSON follows section 14.1, so array order is fixed and strings are JSON-escaped without delimiter ambiguity. Identity v1 is the stored-wire legacy schema above and section 15.2; it is read only through the legacy adapter and is never used to derive a v2 ID. No new v1 record may be created. No student data is present. The following state-field rules apply only to `TargetAssignmentNotificationJob`; v2-only identity, template, timezone, uncertainty, lease-owner/expiry, receipt, cancellation, and version fields are not required on legacy records.

| State | Required fields | Forbidden/null fields |
|---|---|---|
| `pending` | `identityVersion: 2`, identity, purpose/template/timezone/effectiveAt, attemptCount, version | leaseOwner/expiry, dispatchStartedAt, receipt, uncertainty, sentAt, cancelledAt |
| `reserved` | pending fields + leaseGeneration > 0, leaseOwner, leaseExpiresAt | dispatchStartedAt, receipt, uncertainty, sentAt, cancelledAt |
| `sending` | reserved fields + dispatchStartedAt | sentAt, cancelledAt; receipt optional only when provider already returned it; uncertainty required after lost/unknown acknowledgement |
| `sent` | dispatchStartedAt, providerReceiptFingerprint, sentAt | leaseOwner/expiry, uncertainty, cancelledAt |
| `failed` | lastErrorCode, attemptCount, updatedAt; uncertainty must be null because non-acceptance is proven | active lease, sentAt, cancelledAt |
| `cancelled` | cancelledAt and safe reason in lastErrorCode | active lease, sentAt; provider receipt forbidden |

Every transition checks notification version and lease generation. An expired `reserved` lease may return to `pending` only when `dispatchStartedAt` is null. `sending` with uncertainty cannot retry automatically.

## 8. Testable invariants and authorization

1. At most one active primary teacher per section.
2. At most one active primary section per teacher.
3. At most one active enrolment per student/academic period unless an approved exception is recorded.
4. Same-role effective intervals do not overlap without an approved exception.
5. Direct clients cannot change assignments, enrolments, guardian-link decisions, published results/revisions, operations, audits, or migration state.
6. Every mutation resolves current server authority and compares expected aggregate/relationship versions.
7. Stale assignment, enrolment, guardian-link, result, correction, or migration versions write nothing.
8. Demo, removed, suspended, unverified, archived, merged, and cleanup-pending actors fail closed where applicable.
9. Parent access requires an effective active guardian link.
10. Historical snapshots, legacy owner fields, current pointers, email matches, and fallback never grant operational access.
11. Published revisions/snapshots are immutable.
12. Notification retry cannot duplicate known or uncertain delivery.
13. Operation retry converges and cannot repurpose a key.
14. Missing/ambiguous authority, mapping, timezone, or version fails closed.

Rules deny protected direct writes and permit reads only from server-maintained relationship summaries that cannot be client-forged. Reads requiring unsafe joins move to server APIs. APIs verify session, account eligibility, role, current relationship, versions, state, fence, and idempotency fingerprint. Compatibility fallback is allowed only for one unique legacy mapping while migration state permits it and never overrides contradictory target data.

## 9. Timezone and history

The current source is `adminConfig/schoolSettings.timeZone`, read by publication and preflight. Target academic years and publication snapshots copy a validated IANA timezone. Canonical timestamps stay UTC; UI/email/legal dates use the applicable school timezone. Missing/invalid timezone blocks term closure/opening, publication, correction, scheduled movement, migration, and legally meaningful audit rendering. Historical results always use their publication configuration/timezone snapshot.

## 10. Legacy mapping and compatibility

| Legacy source | Target/deterministic rule | Blocking ambiguity | Temporary compatibility |
|---|---|---|---|
| `teachers/{uid}` | teacher ID = UID if Auth/profile agree | Auth/email drift, conflicting/removed profile | `className` display only |
| `parents/{uid}` | guardian ID = UID if Auth/profile agree | Auth/email drift/removal | old profile readable by old session |
| teacher student doc | preserve globally unique legacy ID; otherwise hash full source path after reviewed identity grouping | duplicate admission/identity, same ID across owners | roster read only |
| student parent email | guardian link only if exactly one eligible guardian and student mapping | absent/multiple/revoked/mutable-only relation | discovery prompts review, never authority |
| reservation + class name | section ID hash of normalized level/arm/resolved year | missing year, collisions, unparsable name | reservation uniqueness evidence |
| year/term strings | exact parser frozen in section 14.1 | malformed, overlapping, unknown | original key retained as evidence |
| roster membership | enrolment ID hash of student/section/period | missing period, multiple rosters, movement ambiguity | old roster reads before cutover |
| teacher/class owner | assignment ID hash of teacher/section/effective start | multiple owners/classes, missing version/history | class field display only |
| teacher subject row | offering ID hash of section/term/subject | invalid list/key, unknown section/term | read-only subject fallback |
| result term doc | result ID from mapped student/enrolment/term/scope; initial immutable revision | missing mapping/snapshot/cohort, bad revision/time, ambiguous owner | uniquely mapped read only |
| result notification | deterministic notification from mapped operation/revision/recipient | uncertain send, stale recipient, ambiguous mapping | alias prevents double send |
| `auditLog` | preserve source namespace/content fingerprint | malformed/mutable event or missing actor is flagged | old audit view reads history |
| old migration state | explicit mapping to `migrationState/phase2` | active/unknown lock or run mismatch | both fences enforced until retirement |

Classifications: `ready`, `warning`, `blocking_conflict`, `requires_administrator_decision`, `demo_excluded`, `archived_inactive`. Demo records are excluded but checked for cross-links. Archived/orphan records are preserved, never made current automatically. The analyzer never guesses duplicate identity, admission number, movement, assignment history, guardian relation, published history, or uncertain delivery.

Fallback removal requires complete mapping; reconciled counts/fingerprints; no blockers/decisions; deployed/observed new readers and writers; denied legacy writes; migrated jobs; current restore evidence; and an approved observation/retention window. Removal is separately authorized.

## 11. Current reader/writer migration map

| File/function | Current path/action and authority | Target authority/compatibility | Package |
|---|---|---|---|
| teacher students page | Client reads `teachers/{uid}/students` by UID path | assignment -> section -> active enrolments; server/rule-safe summary | WP2.3/2.4 |
| teacher students API `mutate` | Server writes roster/orphans/audit by teacher session | student + versioned enrolment + immutable audit | WP2.3/2.4/2.6 |
| teacher results/preview/dashboard pages | Client reads roster/subjects/results and directly writes subjects | assignments/offerings/enrolments/results; writes server-only | WP2.3/2.4/2.7 |
| `lib/reportClient` | Client reads teacher roster/result; parent resolves legacy owner | enrolment/guardian link + immutable revision/snapshot | WP2.3/2.4/2.7 |
| teacher results API | Server mutates result using teacher roster | assignment/offering/enrolment versions; draft revisions | WP2.4 |
| publish-results API | Server ranks/publishes and creates jobs/audit | immutable publication revisions, operation/audit/notification | WP2.4/2.10 |
| `lib/notifications`, send-email API | Server reconciles teacher roster/result/job and sends | revision + active guardian link; durable uncertain job | WP2.4/2.10 |
| get-children/check-parent/create-profile/demo counts | Server collection-group query by parent email | guardian identity + active link; email only a candidate | WP2.3/2.4 |
| parent result page/report client | Client reads legacy student/result | active guardian link and historical revision policy | WP2.3/2.7 |
| validate-class/reserveClass/admin rename | Server writes teacher class/reservation | section uniqueness + assignment operation/version/audit | WP2.3/2.4/2.6 |
| admin teacher/parent/stats routes | Admin reads profiles/rosters/email links/orphans | identities/current relationship aggregates | WP2.3/2.8 |
| account management | Admin creates/removes profiles/reservations/orphans/audit | identity lifecycle; end relationships, preserve history | WP2.3/2.4 |
| orphan list/assign | Admin moves orphan into teacher roster, rewrites owner | reviewed student mapping + new enrolment; preserve result history | WP2.3/2.6/2.8 |
| session/auth/me/AuthContext | Auth/session reads teacher/parent profile | permanent identity eligibility; per-operation relationships | WP2.3/2.4/2.7 |
| admin session/login/audit | hashed admin session and mutable `auditLog` | admin identity + immutable audit; session not resource authority | WP2.4 |
| Firestore rules | UID/email and legacy-path authorization | relationship summary or server API; deny protected/stale writes | WP2.7 |
| demo audit/fix scripts | admin reads/writes demo rosters/results | demo-only target relationships, never real data | WP2.3/2.11 |
| readiness snapshot | read-only profiles/classes/group rosters/results/jobs/control/Auth | expanded candidates/relationships with protected raw snapshot | WP2.2 |
| analyzer/repair/emulator scripts | analyze legacy data; limited fenced reservation repair | expanded deterministic analysis, expected versions/audit/fence; never production apply | WP2.2 |

No deployed scheduler exists. The background-like path is publication-triggered notification delivery; future workers must use `notifications`, re-resolve recipients, and preserve uncertainty.

### Historical inventory summaries (non-authoritative)

The following two tables preserve the original WP2.1 comparison and amendment work but are non-authoritative navigation aids. The sole gate inventory is the per-function table below; bundled rows here do not define implementation scope.

#### Detailed current-path summary

The grouped map above assigns the future package. This table preserves the earlier WP2.1 path-level inventory and records the exact current owner assumption.

| Current file/function | Current Firestore access | Trusted identity / current owner | Authoritative target and compatibility |
|---|---|---|---|
| `lib/teacherClasses.ts:reserveClass` | reads all `teachers`; writes `classAssignments/{legacyKey}` and teacher profile | server transaction; class name belongs to teacher UID | class section plus primary assignment; reservation remains migration evidence |
| `app/api/create-profile/route.ts:POST` | writes teacher/parent profile, access key, reservation, audit; queries student email | verified Firebase UID and email | teacher/guardian identity; assignment or guardian link created only by later reviewed operation |
| `lib/accountManagement.ts:createManagedAccount` | writes provisioning, profiles, reservation, removed marker, audit | non-demo admin session | permanent identity operation; relationship creation is separate and versioned |
| `lib/accountManagement.ts:removeManagedAccount` | reads/deletes profile and roster; writes removed/orphan/audit records | non-demo admin session; teacher subtree owns students | change account status; end active assignments/links without deleting people, enrolments, or results |
| `app/api/admin/teachers/class-name/route.ts:POST` | updates teacher class name/reservations/audit | admin session | rename section display and reservation transactionally; section ID stable |
| `app/api/validate-class/route.ts:POST` | queries `teachers.className` | rate-limited public request | privacy-safe section-name availability service; never authorization |
| `app/api/admin/teachers/route.ts:GET|POST|DELETE` | reads/writes teacher profiles and per-teacher student counts | admin session | teacher identity plus relationship aggregates; compatibility counts labelled legacy |
| `app/api/admin/parents/route.ts:GET|POST|DELETE` | profiles plus collection-group students | admin session; parent email links children | guardian identity plus active guardian links |
| `app/api/admin/stats/route.ts:GET` | profiles/orphans and each teacher roster count | admin session | aggregate permanent identities and authoritative active relationships without double count |
| `app/api/admin/orphaned/route.ts:GET` | reads `orphanedStudents` | admin session | migration exception queue; does not define student identity |
| `app/api/admin/orphaned/assign/route.ts:POST` | moves orphan to teacher roster; updates result owner; audit | admin session; selected teacher becomes owner | reviewed student mapping plus new enrolment; preserve every result revision/snapshot |
| `app/api/teacher/students/route.ts:mutate` | creates/updates teacher roster; archive moves to orphan; audit | verified teacher UID/path | student version and active enrolment/assignment versions; movement uses enrolment operation |
| teacher students page loader | direct read `teachers/{uid}/students` | Firebase UID path | section/enrolment query through safe summary/API; unique legacy fallback only |
| teacher results page loaders | direct reads roster, subjects, result terms | Firebase UID path | assignment -> offerings/enrolments/results |
| teacher results page subject saves/copy | direct `setDoc teachers/{uid}/subjects/{termKey}` | Firebase rules and UID | server-authorized offering mutation with expected versions |
| teacher preview page loader | direct roster read, result route writes | Firebase UID path | current assignment/enrolments; stale generation discarded |
| teacher dashboard page loader | direct subject collection and report client | Firebase UID path | current offerings and section summary keyed by assignment version |
| teacher print page | `reportClient` with teacher UID | Firebase UID path | section/result revision; publication snapshots for history |
| `lib/reportClient:loadClassSummary|loadTeacherReports` | teacher roster, results, teacher profile | caller teacher ID and Firestore rules | current assignment/enrolments and immutable revisions |
| `lib/reportClient:loadParentReport` | result then legacy teacher student path | result owner and parent rule | active guardian link and permanent student; historical snapshot |
| `app/api/teacher/results/route.ts:POST` | teacher, roster student, result term, audit | verified teacher session + teacher roster | assignment/offering/enrolment expected versions; append draft revision |
| `app/api/publish-results/route.ts:POST` | roster/settings/results/jobs/audit | verified teacher session + teacher roster cohort | current assignment/enrolment; immutable publication; operation/audit/notifications |
| `lib/notifications.ts:deliverResultNotifications` | jobs, teacher roster student, result term | stored teacher UID/path rechecked | result revision plus active guardian link; publisher ID attribution only |
| `app/api/send-email/route.ts:POST` | teacher profile and settings then external send | verified teacher session | durable notification only; current recipient/operation rechecked |
| `app/api/get-children/route.ts:POST` | parent profile and student collection-group email query | verified parent UID/email | guardian identity plus active links; section metadata is display only |
| `app/api/check-parent-email/route.ts:POST` | collection-group student email query | rate-limited email claim | migration discovery only; privacy-safe response; no access grant |
| `app/api/demo-parent-counts/route.ts:GET` | collection-group email count | configured demo address | isolated demo guardian links; exclude all real data |
| `lib/verifySession:verifySession|requireTeacher` | Auth plus teacher/parent profile | verified Firebase token | identity eligibility; each resource operation also resolves relationships |
| auth/session/me routes and `AuthContext` | profile and session reads | Firebase UID or hashed admin session | identity/account state cache; never resource authority |
| admin login/demo-login/verifyAdminSession | admins, adminSessions, audit | signed cookie and hashed server token | admin actor identity; demo admins fail closed for real mutations |
| admin audit route/page | reads `auditLog` ordered by ISO timestamp | admin session | immutable `auditEvents`; legacy log remains historical read input |
| `firestore.rules` teacher/student/subject/result rules | direct reads/writes based on UID, email, and legacy path | Firebase Auth claims and document path | relationship summaries or server APIs; protected direct writes denied |
| `scripts/demo-audit.ts:main` | read-only Auth/profiles/rosters/results | configured demo identities | target demo relationships; sanitized and isolated |
| `scripts/demo-fix.ts:main` | privileged demo profile/roster/result writes | Admin SDK and demo registry | later fence/version checks; never production without separate authorization |
| `scripts/phase2-readiness-snapshot.cjs:collectSnapshot` | read-only collection/group/Auth snapshot | explicit project/source confirmation | WP2.2 expands candidates and keeps protected raw output outside repository |
| `scripts/phase2-assignment-preflight.cjs:analyzeSnapshot` | analyzes snapshot only | input fingerprint | relationship-aware sanitized analyzer; deterministic issue IDs |
| `scripts/phase2-assignment-preflight.cjs:buildRepairPlan|applyRepairPlan` | plans/applies limited synthetic reservation repair | snapshot fingerprint and dry-run input | one deterministic conflict, expected versions, idempotency/audit; ambiguous cases refused |
| `scripts/phase2-emulator-repair.cjs:applyEmulatorRepairPlan` | emulator-only fenced transaction | emulator project/run fence | synthetic operation/audit/fence/re-read validation |

#### Earlier amendment summary

This summary is superseded by the per-function inventory below. `R/W` describes current behavior; `Client` means direct browser Firestore.

| File/function | Current path | R/W | Boundary and current authority | New authority | Compatibility | Required precondition/version | Package |
|---|---|---|---|---|---|---|---|
| `app/teacher/(protected)/students/page.tsx` loader | `teachers/{uid}/students` | R | Client; Auth UID owns subtree | assignment + section + enrolments | unique legacy roster read | current assignment ID/version | WP2.3/2.7 |
| `app/api/teacher/students/route.ts:mutate` | teacher roster, `orphanedStudents`, `auditLog` | R/W | Server teacher session; UID owns roster | student + enrolment + audit | legacy write until cutover only | student/enrolment/assignment versions | WP2.3/2.4/2.6 |
| `app/teacher/(protected)/results/page.tsx` loaders/saves | roster, subjects, result terms | R/W | Client; UID/path/rules | offerings + enrolments + results | reads unique legacy; no target fallback for writes | assignment/offering/enrolment/result versions | WP2.3/2.4/2.7 |
| `app/teacher/(protected)/preview/page.tsx` loader | roster/results via API | R | Client plus server route | assignment/enrolments/revisions | unique legacy read | assignment/result version | WP2.3/2.7 |
| `app/teacher/(protected)/dashboard/page.tsx` loader | teacher subjects | R | Client UID | active offerings/section | unique legacy subject read | assignment/offering versions | WP2.3/2.7 |
| `app/teacher/(protected)/print/page.tsx` | report client results | R | Client URL + authenticated report reads | result/revision/snapshot | uniquely mapped published legacy | result version/current revision | WP2.3/2.7 |
| `lib/reportClient.ts:loadClassSummary|loadTeacherReports|loadParentReport` | roster, profiles, result terms | R | Client; teacher UID/result owner | relationships + revision/snapshot | unique legacy only | assignment or guardian-link + result version | WP2.3/2.4/2.7 |
| `app/api/teacher/results/route.ts:POST` | teacher, roster student, result term, audit | R/W | Server teacher session | assignment/offering/enrolment/result/revision | legacy draft write until cutover | all relationship + result versions | WP2.4 |
| `app/api/publish-results/route.ts:POST` | roster, settings, results, jobs, audit | R/W | Server teacher session/cohort | relationships + immutable revisions + operation/jobs | legacy publish until cutover | assignment/enrolment/offering/result/cohort versions | WP2.4/2.10 |
| `lib/notifications.ts:deliverResultNotifications` | result jobs, roster, results | R/W | Server worker; stored teacher owner | notification + revision + guardian link | aliases/status precedence | notification/result/link versions | WP2.10 |
| `app/api/send-email/route.ts:POST` | teacher/settings + external mail | R/external W | Server teacher session | durable notification operation | no untracked send after cutover | assignment/notification version | WP2.10 |
| `app/api/get-children/route.ts:POST` | parent profile, collection-group students, teacher | R | Server parent session/email | guardian + active links + student | email discovery only | guardian/link versions | WP2.3/2.4 |
| `app/api/check-parent-email/route.ts:POST` | collection-group students | R | Server rate-limited public claim | migration candidate only | privacy-safe existence response | none; never authority | WP2.3 |
| `app/api/demo-parent-counts/route.ts:GET` | collection-group students | R | Server public demo aggregate | isolated demo links | exclude/deduplicate real data | demo classification | WP2.3 |
| `app/api/create-profile/route.ts:POST` | profiles, keys, removed, student query, audit | R/W | Server verified Firebase identity | teacher/guardian identity; relationships separate | legacy profile fields temporary | identity/removal/operation versions | WP2.3/2.4 |
| `app/api/validate-key/route.ts:POST` | `accessKeys/{key}` | R | Server public/rate-limited registration check | provisioning authorization only; never relationship authority | key retained until provisioning replacement | key used/revoked version | WP2.3/2.4 |
| `lib/accountManagement.ts:createManagedAccount|removeManagedAccount` | provisioning, profiles, rosters, reservations, removed/orphans/audit | R/W | Server admin | identity/account state + relationship endings | legacy cleanup resumable | operation/account/relationship versions | WP2.3/2.4 |
| `app/api/admin/teachers/route.ts` and `parents/route.ts` | profiles, rosters/group students | R/W | Server admin | identities + relationship aggregates | counts labelled legacy | account versions for mutation | WP2.3/2.8 |
| `app/api/admin/orphaned/route.ts:GET` | `orphanedStudents` | R | Server admin | migration exception/identity candidates | preserved queue | report fingerprint | WP2.2/2.8 |
| `app/api/admin/orphaned/assign/route.ts:POST` | orphan, teacher roster, result terms, audit | R/W | Server admin | reviewed student + enrolment; immutable history | no auto target mapping | issue fingerprint + relationship/result versions | WP2.6/2.8 |
| `lib/teacherClasses.ts:reserveClass` | teachers + `classAssignments` | R/W | Server transaction; class name owner | section + primary assignment | reservation evidence | section/assignment versions | WP2.3/2.6 |
| `app/api/validate-class/route.ts:POST` | teacher class-name query | R | Server public/rate-limited | section-name reservation | privacy-safe legacy check | reservation version when target exists | WP2.3 |
| `app/api/admin/teachers/class-name/route.ts:POST` | teacher/reservation/audit | R/W | Server admin | section rename + reservation | dual compatible display field | section/reservation versions | WP2.3/2.6 |
| `app/api/admin/stats/route.ts:GET` | profiles/orphans/roster counts/admins | R | Server admin | identity/relationship aggregates | label/deduplicate legacy | authoritative-source generation | WP2.3/2.8 |
| `app/api/admin/settings/route.ts:GET|POST` | `adminConfig/schoolSettings`, `auditLog` | R/W | Server currently GET unguarded, POST admin policy | school config/timezone version | legacy settings retained | expected configuration version for writes | WP2.3/2.4 |
| `lib/academicYears.ts:ACADEMIC_YEARS` | generated in-memory year labels | R | Client code/current clock | `academicYears` records | UI list may display legacy until migrated | academic-year config version | WP2.3/2.9 |
| `lib/results.ts:termKey|rankResults`, `lib/reportData.ts` | term strings and in-memory cohort | R/compute | caller-provided legacy keys/cohort | term IDs + exact cohort fingerprint | parser frozen in section 14 | term/config/cohort versions | WP2.3/2.4 |
| `lib/exportResults.ts:exportResult|exportClassResults` and teacher/parent callers | in-memory report payload/download | R/external file | authenticated UI supplied data | immutable revision/publication snapshot | legacy export only if uniquely authorized | result/current revision + relationship authorization at load | WP2.9 |
| `app/parent/(protected)/results/page.tsx:ResultsContent` | report API/client result data and exports | R/external file | Client parent session plus URL student ID | active guardian link + published revision | uniquely mapped legacy published result | guardian-link/result/current revision | WP2.3/2.7/2.9 |
| `lib/verifySession.ts`, session/auth/me routes, `AuthContext` | Auth + profiles + session cookies | R/W session | Server/Auth and client cache | permanent identity/account eligibility | old profile fields temporary | account/session version; relationship per resource | WP2.3/2.4/2.7 |
| `app/api/auth/demo-login/route.ts:POST` | Auth + teacher/parent profile | R | Server configured demo identity | demo permanent identity only | isolated legacy demo profile | demo classification/account version | WP2.3 |
| `app/api/auth/me/route.ts:GET` | teacher/parent profile | R | Server verified portal session | identity/account eligibility DTO | old profile fields temporary | account/session version | WP2.3/2.7 |
| `app/api/session/route.ts:POST|DELETE` | Auth, profiles, adminSessions/cookies | R/W session | Server Firebase token or admin cookie | identity/session only | existing cookies retained during compatibility | account/session version | WP2.3/2.7 |
| `app/api/admin/login/route.ts:POST` / `demo-login/route.ts:POST` | admins, adminSessions, auditLog | R/W | Server credentials + hashed session | admin actor/session + auditEvents | dual audit fields | admin/session version | WP2.4 |
| `app/api/admin/register/route.ts:POST` | admin config, admins, auditLog | R/W | Server registration secret | admin identity + auditEvent | legacy admin collection retained | config/admin operation version | WP2.4 |
| `app/api/admin/audit/route.ts:GET|POST` | `auditLog` | R | Server admin session | immutable auditEvents | dual read/order until migrated | admin session + cursor generation | WP2.4/2.8 |
| `lib/verifyAdminSession.ts:verifyAdminSession` | `adminSessions/{hash}` | R/W expiry cleanup | Server hashed admin cookie | admin actor/session | existing session records | session expiry/version | WP2.4 |
| `lib/firebaseAdmin.ts` | Firebase Admin app/Firestore/Auth handles | infrastructure | Server credentials | unchanged trust boundary | no data fallback | environment/project identity | WP2.2 onward |
| `firestore.rules` | profiles, teacher subcollections, results | R/W decision | Client Auth UID/email/path | relationship summaries/server APIs | deny target protected writes; legacy only before cutover | server-maintained relationship versions | WP2.7 |
| `scripts/demo-audit.ts:main` / `demo-fix.ts:main` | demo Auth/profiles/rosters/results | R / R/W | Server Admin SDK + demo registry | isolated demo relationships | never real records | fence/versions before later writes | WP2.3/2.11 |
| `phase2-readiness-snapshot.cjs:collectSnapshot` | profiles, reservations/classes, collection groups, results/jobs/control/Auth | R | Server Admin SDK explicit project/source | all candidate records | protected raw snapshot outside repo | dataset/run fingerprint | WP2.2 |
| `phase2-assignment-preflight.cjs:analyzeSnapshot|buildRepairPlan|applyRepairPlan` | snapshot and synthetic output | R / synthetic W | local deterministic analyzer | contract classifications/plan | retain existing findings | dataset/report/issue fingerprints + expected versions | WP2.2 |
| `phase2-emulator-repair.cjs:applyEmulatorRepairPlan` | emulator control/teacher/reservation | R/W | server emulator-only run fence | operation/audit/fence model | legacy reservation only | run/fence/evidence/current versions | WP2.2 |

No current suspension/restoration endpoint or UI exists. `accountStatus` is therefore a target server lifecycle owned by WP2.3/WP2.4; current removal/cleanup paths above are its migration input, not an implicit implementation.

### Authoritative per-function reader/writer inventory

Each row below is separate and supersedes any bundled row for that function. “None” means the function does not touch Firestore itself; the concrete downstream API/path is still named.

| File | Function | Concrete current path | Operation | Current authority | Future authority | Required version | Compatibility | Package |
|---|---|---|---|---|---|---|---|---|
| `hooks/useSchoolSettings.ts` | `useSchoolSettings` | none; `GET /api/admin/settings` -> `adminConfig/schoolSettings` | R | public/client API response | versioned school configuration | config version | tolerate legacy absent display fields; legally meaningful operations fail | WP2.3/2.4 |
| `app/teacher/(protected)/preview/page.tsx` | `PreviewPage` settings consumer | no direct Firestore for settings; settings API -> `adminConfig/schoolSettings` | R via API | public settings DTO | versioned display/publication snapshot settings | config version | missing legal timezone blocks publication, not page shell | WP2.3/2.9 |
| `app/parent/(protected)/results/page.tsx` | `ResultsContent` settings consumer | no direct Firestore for settings; settings API -> `adminConfig/schoolSettings` | R via API | public settings DTO | historical publication settings for report | result configuration reference | current branding compatible; historical config wins | WP2.9 |
| `app/api/admin/settings/route.ts` | `GET` | `adminConfig/schoolSettings` | R server | currently no admin guard | public-safe settings DTO; protected fields admin-only | config version | legacy DTO until consumers migrate | WP2.3/2.4 |
| same | `POST` | `adminConfig/schoolSettings`, `auditLog/{id}` | W server | admin session/demo policy | versioned config + auditEvent | expected config version | dual audit fields | WP2.4 |
| `app/admin/(protected)/settings/page.tsx` | `AdminSettings` | no direct Firestore; `GET|POST /api/admin/settings -> adminConfig/schoolSettings` | R/W via API | admin session | versioned school configuration | expected config version | legacy DTO accepted until target version written | WP2.4/2.8 |
| `app/api/admin/me/route.ts` | `GET` | `adminSessions/{hash}` | R server | hashed admin cookie | admin actor/session DTO | session version/expiry | unchanged cookie compatibility | WP2.4 |
| `app/api/admin/login/route.ts` | `POST` | `admins/*`, `adminSessions/{hash}`, `auditLog/{id}` | R/W server | credentials/rate limit | admin session + auditEvent | admin/session operation version | dual audit | WP2.4 |
| `app/api/admin/demo-login/route.ts` | `POST` | same collections | R/W server | configured demo admin | read-only demo actor | session version | demo restrictions fail closed | WP2.4 |
| `app/api/admin/register/route.ts` | `POST` | `adminConfig/credentials`, `admins/{hash}`, `auditLog/{id}` | R/W server | registration secret | admin identity operation | config/admin version | legacy credentials until later security work | WP2.4 |
| `app/api/admin/audit/route.ts` | `GET` | `auditLog` ordered by `timestamp` | R server | admin session | `auditEvents` | cursor/schema version | dual reader/time fields | WP2.4/2.8 |
| same | `POST` | `auditLog/{id}` | W server | admin session | immutable auditEvent | operation version | dual fields | WP2.4 |
| `app/api/auth/me/route.ts` | `GET` | `teachers/{uid}` or `parents/{uid}` | R server | verified session | teacher/guardian identity DTO | account version | legacy profile fields | WP2.3/2.7 |
| `app/api/auth/demo-login/route.ts` | `POST` | Auth + `teachers/{uid}`/`parents/{uid}` | R server/session W | configured demo identity | demo identity/session | account version | isolated demo only | WP2.3 |
| `app/api/session/route.ts` | `POST` | Auth + profile; session cookie | R server/session W | verified ID token | permanent identity/session | account/session version | old cookie names retained | WP2.3/2.7 |
| same | `DELETE` | `adminSessions/{hash}` plus cookies | W server/session | current cookie | session termination | session version | clear all role cookies | WP2.7 |
| `lib/verifySession.ts` | `verifySession` | Auth session + `teachers/{uid}`/`parents/{uid}` | R server | Firebase cookie/profile | identity/account eligibility | account/session version | relationship checked by caller | WP2.3/2.4 |
| same | `requireTeacher` | same plus teacher policy | R server | teacher session | teacher identity/current assignment | account/assignment version | legacy teacher profile until cutover | WP2.4 |
| `lib/verifyAdminSession.ts` | `verifyAdminSession` | `adminSessions/{hash}` | R/W expiry server | hashed cookie | admin session | session version/expiry | delete expired legacy session | WP2.4 |
| `app/admin/(protected)/layout.tsx` | `AdminLayout` | none; admin cookie/API | R server UI | cookie presence then API checks | verified admin actor | session generation | legacy route remains | WP2.8 |
| `app/teacher/(protected)/layout.tsx` | `TeacherLayout` | none; teacher cookie/API | R server UI | cookie/profile | identity + assignment summary | account/assignment version | hide until revalidated | WP2.7/2.9 |
| `app/parent/(protected)/layout.tsx` | `ParentLayout` | none; parent cookie/API | R server UI | cookie/profile | guardian identity/link summary | account/link version | historical results policy | WP2.7/2.9 |
| `components/ProtectedHistoryGuard.tsx` | `ProtectedHistoryGuard` | none; `/api/auth/me` or admin me | R client | cached session identity | current session/account/relationship generation | generation/version | fail closed on pageshow/history | WP2.7 |
| `components/FirebaseCacheGuard.tsx` | `FirebaseCacheGuard` | browser Firestore cache | R/clear client cache | current browser principal | memory-only relationship-scoped cache | session generation | remove legacy persistent cache | WP2.7 |
| `components/QueryProvider.tsx` | `QueryProvider` | TanStack memory cache | R/clear client | current session | keys include authority/version | session/relationship generation | clear on role/assignment change | WP2.7 |
| `context/AuthContext.tsx` | `AuthProvider` | none; auth/session APIs | R client | Firebase user + server profile | identity/account/relationship DTO | session/account/assignment/link version | replace state by generation | WP2.7 |
| `lib/protectedHistory.ts` | `ProtectedRole` | no Firestore access; compile-time role union | type contract | caller-provided role | restrict protected-session endpoint selection | build-time type check; runtime endpoint still verifies session | no runtime fallback or authority | WP2.7 |
| `lib/clientSession.ts` | `withClientSessionMutation` | no Firestore access; client coordination | W client state | current browser session | session generation lock | session generation | reject after end marker | WP2.7 |
| same | `markClientSessionEnded` | no Firestore access; local/session memory + broadcast | W client | browser tab | terminated session generation | session generation | hides protected content | WP2.7 |
| same | `clearClientSessionEnded` | no Firestore access; tab memory plus `sessionStorage`/`localStorage` marker | W client state | successful client sign-in transition | current session generation marker | session generation established by server | legacy storage marker removed after successful transition | WP2.7 |
| same | `hasClientSessionEnded` | no Firestore access; tab memory plus `sessionStorage`/`localStorage` marker | R client state | browser-local end marker | current server session generation remains authoritative | session generation at protected-resource load | local marker fails closed; server revalidation resolves authority | WP2.7 |
| same | `hideProtectedDocument` | no Firestore access; `document.documentElement` only | W client presentation | browser tab | privacy guard during session revalidation | current session generation required before reveal | hidden shell is compatible with legacy routes | WP2.7 |
| same | `deleteServerSession` | `DELETE /api/session` -> `adminSessions/{hash}`/cookies | W server via API | current cookie | session termination | session version | bounded retry | WP2.7 |
| same | `broadcastSessionEnd` | no Firestore access; BroadcastChannel/storage event | W client | tab session | cross-tab generation | session generation | fallback event channel | WP2.7 |
| same | `broadcastSessionChange` | no Firestore access; BroadcastChannel/storage event | W client | new principal | cross-tab revalidation | session generation | clear caches | WP2.7 |
| same | `subscribeToSessionEnd` | no Firestore access; BroadcastChannel/storage event | R client event | browser-local marker | trigger authoritative protected-session revalidation/hide | matching session-end marker/generation | storage fallback; never grants access | WP2.7 |
| same | `subscribeToSessionChange` | no Firestore access; BroadcastChannel/storage event | R client event | browser event | trigger authoritative session/profile revalidation | session generation | storage fallback; never grants access | WP2.7 |
| `lib/protectedHistory.ts` | `shouldRevalidateRestoredPage` | no Firestore access; navigation inputs only | compute | browser history signals | require server revalidation on restored navigation | current session generation | conservative legacy pageshow support | WP2.7 |
| same | `isProtectedSessionCurrent` | no direct Firestore access; `GET /api/admin/me` or `GET /api/auth/me` -> `adminSessions/{hash}` or `teachers/{uid}`/`parents/{uid}` | R server via API | role endpoint plus expected principal | current identity/account/session eligibility | account/session generation and exact principal | false on error/mismatch; no cached authority | WP2.7 |
| `lib/completeLogout.ts` | `completeClientLogout` | Auth sign-out + `DELETE /api/session` | W Auth/server/client | current principal | terminate local/server session | session generation | local hide succeeds even remote cleanup fails | WP2.7 |
| `lib/authTransition.ts` | `withAuthTransition` | none; client auth lock | W client state | current auth attempt | serialized session transition | transition generation | bounded wait/error | WP2.7 |
| same | `waitForAuthTransition` | none | R client state | pending transition | wait for authoritative session result | transition generation | timeout fails closed | WP2.7 |
| `lib/authFlows.ts` | `registerAccount` | Auth + `POST /api/create-profile` -> profiles/keys/audit | R/W Auth/server | verified new UID | permanent identity provisioning | operation/account version | legacy fields during compatibility | WP2.3/2.4 |
| same | `loginAccount` | Auth + `POST /api/session` | R/W Auth/server | credentials/verified profile | identity/session | account/session version | legacy profile allowed only if eligible | WP2.3/2.7 |
| same | `loginDemoAccount` | demo auth API | R/W Auth/server | demo registry | isolated demo session | account/session version | never real authority | WP2.3 |
| same | `requestPasswordReset` | no Firestore access; Firebase Auth only | external Auth W | normalized email submitted to Firebase Auth | identity recovery without relationship authority | Firebase Auth request validity; no data version | user-not-found is privacy-normalized; no Firestore fallback | WP2.3 |
| `app/teacher/login/page.tsx` | `TeacherLogin` | no direct Firestore; Auth/session/profile APIs and `GET /api/admin/settings -> adminConfig/schoolSettings` | R/W via API | credentials/public settings | teacher identity/session + versioned settings | account/session/config version | legacy profile/settings only if eligible | WP2.3/2.7 |
| `app/parent/login/page.tsx` | `ParentLogin` | no direct Firestore; Auth/session/profile APIs and settings API/path | R/W via API | credentials/public settings | guardian identity/session + versioned settings | account/session/config version | links checked per resource | WP2.3/2.7 |
| `app/teacher/register/page.tsx` | `TeacherRegister` | no direct Firestore; Auth, `teachers/{uid}`, `accessKeys/{key}` and settings API/path | R/W via API | verified new UID/public settings | teacher identity provisioning | operation/account/config version | class input becomes assignment input | WP2.3/2.4 |
| `app/parent/register/page.tsx` | `ParentRegister` | no direct Firestore; Auth, `parents/{uid}`, collection-group students and settings API/path | R/W via API | verified UID/email/public settings | guardian identity; link separate | operation/account/link/config version | email is candidate only | WP2.3/2.4 |
| `app/admin/login/page.tsx` | `AdminLoginPage` | no direct Firestore; admin login and settings APIs -> `admins`/`adminSessions`/`adminConfig/schoolSettings` | R/W via API | admin credentials/public settings | admin session + versioned settings | session/config version | demo read-only | WP2.8 |
| `app/page.tsx` | `Home` | no direct Firestore; demo/auth and settings APIs -> `adminConfig/schoolSettings` | R/W via API | public/demo selection | isolated demo identities + versioned settings | session/account/config version | no real-data authority | WP2.3/2.7 |
| `components/Navbar.tsx` | `Navbar` | no direct Firestore; logout/session and settings APIs -> `adminConfig/schoolSettings` | R/W via API/client | displayed role/public settings | session termination + versioned settings | session/config generation | hide local state before remote cleanup | WP2.7 |
| `hooks/useSessionTimeout.ts` | `useSessionTimeout` | none; logout/session API | R/W via API/client timer | session activity | expiry/logout | session generation/expiry | cross-tab termination/hide | WP2.7 |
| `lib/academicYears.ts` | `ACADEMIC_YEARS` | none; generated labels | R client | current clock | `academicYears/{id}` | academic config version | display-only until migrated | WP2.3/2.9 |
| `lib/results.ts` | `termKey` | none; legacy string | compute | caller inputs | `termId` lookup | term/config version | strict parser section 14 | WP2.3/2.4 |
| same | `rankResults` | none; in-memory cohort | compute | caller-supplied roster | exact section/term cohort | cohort fingerprint/config version | legacy only before authority switch | WP2.4 |
| same | `getGrade` | no Firestore access; numeric input only | compute | caller-supplied total | grading configuration referenced by immutable result revision | grading configuration version at caller | fixed legacy bands only for legacy DTO compatibility | WP2.4/2.9 |
| same | `validateScores` | no Firestore access; caller payload only | validate/compute | caller-supplied score rows | validated subject-offering/result-revision input | offering/result/config versions checked by server caller | legacy subject strings accepted only before authority switch | WP2.4 |
| same | `draftUpdate` | no Firestore access; caller payload only | compute proposed W payload | caller-supplied scores/remark | server-authorized draft revision mutation | assignment/enrolment/offering/result expected versions at writer | legacy `published:false` projection only before result cutover | WP2.4 |
| `lib/reportData.ts` | `parseTermKey` | none; legacy term key | compute | caller input | term record | term version | strict parser | WP2.3 |
| same | `newestTerm` | none; key list | compute | lexical/parsed keys | open/current term | academic config version | legacy display helper only | WP2.3 |
| same | `buildReport` | no Firestore access; consumes already-loaded legacy result/student DTOs | compute/read projection | caller-provided result/student/fallback data | immutable result revision plus historical relationship/configuration snapshots | result/revision/link-or-assignment/configuration versions established upstream | legacy fields may populate display only; never authorize access | WP2.9 |
| `lib/exportResults.ts` | `exportResult` | none; downloaded file from report DTO | external W | already authorized client data | immutable revision snapshot | result/revision/link or assignment version at load | no fresh Firestore authority in exporter | WP2.9 |
| same | `exportClassResults` | same | external W | teacher report DTO | authorized cohort snapshots | cohort/assignment version at load | stale cohort export rejected upstream | WP2.9 |
| repository import capability | none currently implemented | none | none | no current authority | future reviewed import service | dataset/schema/idempotency versions | absence is explicit; no ad-hoc import is authorized | Phase 5 |
| `scripts/phase2-assignment-preflight.cjs` | `analyzeSnapshot` | protected snapshot JSON | R local | dataset fingerprint | readiness report v2 | schema/dataset version | preserves v1 findings | WP2.2 |
| same | `buildRepairPlan` | snapshot/report JSON | R/local W plan | matching report | repair plan v2 | dataset/report fingerprints | dry-run default | WP2.2 |
| same | `applyRepairPlan` | synthetic JSON only | W local synthetic | plan/evidence | allowed repair action | expected versions/fingerprints | production disabled | WP2.2 |
| `scripts/phase2-readiness-snapshot.cjs` | `collectSnapshot` | concrete collections listed in canonical matrix | R server | explicit project/source | candidate snapshot | run/schema version | protected output outside repo | WP2.2 |
| `scripts/phase2-emulator-repair.cjs` | `applyEmulatorRepairPlan` | `systemState/classAssignmentMigration`, teachers, reservations | R/W emulator | emulator/run fence | operation/fence/audit model | fence generation and versions | emulator only | WP2.2 |
| `scripts/demo-audit.ts` | `main` | Firebase Auth; `teachers/{uid}` or `parents/{uid}`; `teachers/{uid}/students`; `results/{studentId}/terms` | R server Admin SDK | configured demo registry and explicit project | isolated demo identities/relationships/results audit | explicit project plus demo classification/account/relationship versions | read-only; any real/demo ambiguity fails the audit | WP2.3/2.11 |
| `scripts/demo-audit.ts` | `main` parent branch | collection-group path `**/students/{studentId}` where `parentEmail == normalized configured demo parent email` | R server Admin SDK | configured demo registry/email correlation in explicit project | verified demo guardian links to permanent student identities | explicit project, demo classification, normalized configured email, and unique link candidates | read-only legacy discovery only; email match never grants guardian authority, and ambiguous/real cross-links fail the audit | WP2.3/2.11 |
| `scripts/demo-fix.ts` | `main` | Firebase Auth; `parents/{uid}`; `teachers/{uid}`; `teachers/{uid}/students`; `results/{studentId}/terms` | R/W server Admin SDK | configured demo registry, environment password, explicit project | isolated demo identity/relationship fixtures only | explicit project, demo classification, maintenance fence, expected account/relationship versions | legacy demo repair only; never writes real records | WP2.3/2.11 |
| `lib/teacherClasses.ts` | `reserveClass` | `teachers/{teacherId}`, `teachers`, `classAssignments/{classKey}` | R/W server transaction | caller/admin registration and class-name uniqueness | section + primary assignment | teacher/section/assignment versions | legacy reservation until cutover | WP2.3/2.6 |
| `lib/accountManagement.ts` | `createManagedAccount` | `accountProvisioning/{hash}`, `removedAccounts/{uid}`, `teachers/{uid}` or `parents/{uid}`, `classAssignments/{classKey}`, `auditLog/{id}` | R/W server | non-demo admin | permanent identity/provisioning operation | operation/account/reservation versions | resumable legacy provisioning | WP2.3/2.4 |
| same | `listPendingAccountCleanup` | `removedAccounts` where role | R server | admin caller | account cleanup state | account version | legacy cleanup projection | WP2.3/2.8 |
| same | `removeManagedAccount` | profile, teacher `students`, `classAssignments`, `orphanedStudents`, `orphanedTeachers`, `removedAccounts`, `auditLog` | R/W server | non-demo admin | account lifecycle + relationship endings | operation/account/relationship versions | no history deletion after target cutover | WP2.3/2.4 |
| `app/api/create-profile/route.ts` | `POST` | `teachers/{uid}` or `parents/{uid}`, `removedAccounts/{uid}`, `accessKeys/{key}`, collection-group `students`, `auditLog/{id}` | R/W server | verified Firebase UID | identity provisioning; link/assignment separate | operation/account/key version | email only candidate | WP2.3/2.4 |
| `app/api/validate-key/route.ts` | `POST` | `accessKeys/{key}` | R server | rate-limited public request | provisioning key only | key version/used state | no relationship authority | WP2.3 |
| `app/api/validate-class/route.ts` | `POST` | `teachers` where `className` | R server | rate-limited public request | section reservation service | reservation version | privacy-safe legacy response | WP2.3 |
| `app/api/teacher/students/route.ts` | `POST` | `teachers/{uid}`, `teachers/{uid}/students/{newId}`, `auditLog/{id}` | R/W server | teacher session/UID roster | student + admission enrolment | assignment/student/enrolment versions | legacy create until cutover | WP2.3/2.4 |
| same | `PATCH` | `teachers/{uid}`, `teachers/{uid}/students/{studentId}`, `auditLog/{id}` | R/W server | teacher session/UID roster | identity correction under allowed scope | assignment/student version | legacy update until cutover | WP2.4 |
| same | `DELETE` | teacher student, `orphanedStudents/{studentId}`, `auditLog/{id}` | R/W server | teacher session/UID roster | enrolment end/archive operation | assignment/student/enrolment versions | no target identity deletion | WP2.4/2.6 |
| `app/api/teacher/results/route.ts` | `POST` | `teachers/{uid}`, teacher student, `results/{studentId}/terms/{termKey}`, `auditLog/{id}` | R/W server | teacher session/roster | result/revision + relationships | assignment/enrolment/offering/result versions | legacy draft write until cutover | WP2.4 |
| `app/api/publish-results/route.ts` | `POST` | teacher/roster, `adminConfig/schoolSettings`, result terms, `resultNotifications/{id}`, `auditLog/{id}` | R/W server | teacher session/cohort | immutable publication/operation/jobs | relationship/result/cohort/config versions | alias legacy jobs | WP2.4/2.10 |
| `app/api/send-email/route.ts` | `POST` | `teachers/{uid}`, `adminConfig/schoolSettings`; external SMTP | R/external W server | teacher session | durable notification worker | assignment/notification/config versions | no direct send after cutover | WP2.10 |
| `lib/notifications.ts` | `deliverResultNotifications` | `resultNotifications/{id}`, teacher student, result term | R/W server worker | stored job + rechecked roster/result | notification + guardian link + revision | notification/result/link/lease versions | uncertain send preserved | WP2.10 |
| `app/api/get-children/route.ts` | `POST` | `parents/{uid}`, collection-group `students`, parent teacher profile | R server | parent session/email | guardian + active links + students | guardian/link versions | email candidate resolver only | WP2.3/2.4 |
| `app/api/check-parent-email/route.ts` | `POST` | collection-group `students` where `parentEmail` | R server | rate-limited public request | candidate discovery only | none | privacy-safe response | WP2.3 |
| `app/api/demo-parent-counts/route.ts` | `GET` | collection-group `students` where demo email | R server | configured demo registry | isolated demo links/counts | demo classification | exclude real data | WP2.3 |
| `app/api/admin/teachers/route.ts` | `GET` | `teachers`, each `teachers/{id}/students`, `removedAccounts` | R server | admin session | teacher identities/relationship aggregates | account/assignment versions | label legacy counts | WP2.3/2.8 |
| same | `POST` | downstream account-management paths | R/W server | non-demo admin | teacher provisioning | operation/account versions | compatibility fields | WP2.3/2.4 |
| same | `DELETE` | downstream removal paths | R/W server | non-demo admin | account lifecycle/relationship end | operation/account/relationship versions | cleanup resumable | WP2.3/2.4 |
| `app/api/admin/parents/route.ts` | `GET` | `parents`, collection-group `students`, `removedAccounts` | R server | admin session | guardian identities/link aggregates | account/link versions | legacy email counts labelled | WP2.3/2.8 |
| same | `POST` | downstream guardian account paths | R/W server | non-demo admin | guardian provisioning | operation/account versions | no automatic link | WP2.3/2.4 |
| same | `DELETE` | downstream guardian removal paths | R/W server | non-demo admin | account lifecycle/link suspension | operation/account/link versions | history retained | WP2.3/2.4 |
| `app/api/admin/orphaned/route.ts` | `GET` | `orphanedStudents` ordered by `orphanedAt` | R server | admin session | migration exception queue | report fingerprint | preserved legacy queue | WP2.2/2.8 |
| `app/api/admin/orphaned/assign/route.ts` | `POST` | `orphanedStudents/{id}`, `teachers/{id}`, teacher student, result terms, `auditLog/{id}` | R/W server | admin session | reviewed identity + enrolment; immutable result history | issue/relationship/result versions | no auto-map | WP2.6/2.8 |
| `app/api/admin/teachers/class-name/route.ts` | `POST` | `teachers/{id}`, `classAssignments/{key}`, `auditLog/{id}` | R/W server | admin session | section rename/history/reservation | section/reservation versions | dual display field | WP2.3/2.6 |
| `app/api/admin/stats/route.ts` | `GET` | `teachers`, `parents`, `orphanedStudents`, `orphanedTeachers`, teacher student counts, `admins` | R server | admin session | identity/relationship aggregates | source generation | deduplicate/label legacy | WP2.3/2.8 |
| `app/teacher/(protected)/students/page.tsx` | student query loader | `teachers/{uid}/students` | R direct client | Firebase UID/rules | assignment -> enrolments | assignment version | unique legacy source only | WP2.3/2.7 |
| `app/teacher/(protected)/results/page.tsx` | roster/result loader | teacher students, `results/{studentId}/terms/{termKey}` | R direct client | Firebase UID/rules | assignment/enrolment/results | assignment/result versions | unique legacy reads | WP2.3/2.7 |
| same | subject loader | `teachers/{uid}/subjects/{termKey}` | R direct client | Firebase UID/rules | subject offering | assignment/offering versions | unique legacy read | WP2.3/2.7 |
| same | subject save/copy handlers | same subject paths | W direct client | Firebase UID/rules | server offering mutation | assignment/offering versions | removed before target cutover | WP2.4 |
| `app/teacher/(protected)/preview/page.tsx` | roster/report loader | `teachers/{uid}/students` and result API | R direct/API | Firebase UID | relationships/revisions | assignment/result versions | discard stale generation | WP2.3/2.7 |
| `app/teacher/(protected)/dashboard/page.tsx` | newest-term query | `teachers/{uid}/subjects` | R direct client | Firebase UID | offerings/current term | assignment/offering versions | legacy display only | WP2.3/2.7 |
| `lib/reportClient.ts` | `loadClassSummary` | `teachers/{teacherId}/students`, result terms | R direct client | caller teacher ID/rules | assignment/enrolments/revisions | assignment/result versions | unique legacy source | WP2.3/2.7 |
| same | `loadTeacherReports` | `teachers/{teacherId}`, teacher students, result terms | R direct client | caller teacher ID/rules | section/relationships/revisions | assignment/result versions | snapshots for history | WP2.3/2.7 |
| same | `loadParentReport` | result term then `teachers/{owner}/students/{studentId}` | R direct client | result owner + parent rule | guardian link/student/revision | link/result versions | unique legacy published result | WP2.3/2.7 |
| `app/teacher/(protected)/print/page.tsx` | `PrintContent` | no Firestore access; report client data | R client | authenticated report load | immutable snapshot | result/revision version | no independent authority | WP2.9 |
| `app/parent/(protected)/results/page.tsx` | `ResultsContent` | no direct Firestore; report client/API | R client | parent session + URL student ID | guardian link/published revision | link/result version | historical access policy | WP2.7/2.9 |
| `app/teacher/(protected)/preview/page.tsx` | export handlers | no Firestore; report DTO | file W client | teacher-authorized loaded DTO | revision snapshots | assignment/result/cohort versions at load | upstream stale rejection | WP2.9 |
| `proxy.ts` | `proxy` | no Firestore access; role cookies/routes | R client request metadata | cookie presence only | preliminary routing; layouts/APIs authoritative | session generation | never resource authorization | WP2.7 |
| `firestore.rules` | `match /parents/{id}` | `parents/{id}` | R decision; W/list deny | Auth UID | guardian identity summary/server API | account/link version | legacy own-profile read | WP2.7 |
| `firestore.rules` | `match /teachers/{id}` | `teachers/{id}` | R decision; W/list deny | Auth UID/verified/demo | teacher identity summary/server API | account/assignment version | legacy own-profile read | WP2.7 |
| `firestore.rules` | `match /teachers/{id}/students/{studentId}` | concrete match path | R decision; W deny | teacher UID or parent email | enrolment/link summary/server API | assignment/enrolment/link versions | legacy only before source switch | WP2.7 |
| `firestore.rules` | `match /teachers/{id}/subjects/{term}` | concrete match path | R/W decision | teacher UID/demo checks | offering server API | assignment/offering version | direct writes removed | WP2.4/2.7 |
| `firestore.rules` | `match /results/{studentId}/terms/{term}` | concrete match path | R decision; W deny | owner teacher path or parent email | result/revision + relationships | result/assignment/link versions | published unique legacy only | WP2.7 |
| `firestore.rules` | `match /{path=**}` | all other paths | deny R/W | none | default deny retained | n/a | target paths denied until explicit rules | WP2.7 |

Inventory completeness is checked mechanically with repository-wide `rg` searches for Firebase client/Admin reads and writes, collection groups, transactions, result/term/ranking/export helpers, settings consumers, session verification/restoration/logout/cache/history helpers, protected layouts, `proxy.ts`, scripts, and every Firestore `match`. Every matching material file must appear in this authoritative table; files with multiple materially different exports/actions have separate rows. Re-run this audit whenever Phase 2 code changes.

## 12. Assignment operations retained from the original contract

Assignment changes are centralized server operations. They accept a non-demo admin session, an idempotency key, exact teacher/section/assignment IDs, and every expected version. The transaction re-reads teacher eligibility, active assignments, section pointers, migration state, and the maintenance fence.

- Exchange ends two active primary assignments and creates two replacements at one server timestamp. It never moves students, offerings, results, revisions, or guardian links.
- Replacement ends one assignment and creates one assignment for an eligible unassigned teacher.
- Vacancy ends the assignment and clears only the section pointer.
- Reversal is a new compensating operation referencing the prior operation. It succeeds only when all participants still match the prior operation's resulting versions; otherwise it conflicts without writes.
- A matching completed idempotent replay returns its receipt before current-version validation. Key reuse with another actor or fingerprint fails.
- All participating assignment/teacher/section versions advance monotonically. Pointer and relationship changes, operation receipt, audit events, and notification jobs commit atomically.
- Immediate access uses relationship state and effective interval. Old tabs, offline writes, and delayed responses fail because their assignment ID/version is stale.
- Demo, removed, suspended, unverified, cleanup-pending, or Auth-disabled teachers are ineligible.

Assignment notification failure never reverses the assignment. Jobs contain no student, guardian, score, or result content. `sending` with unknown provider outcome is not retried automatically.

During migration maintenance, every legacy and target assignment-scoped writer, class rename/removal, teacher removal, orphan reassignment, publication, and relationship mutation fails closed. Only a server-authorized migration/repair operation with matching scope, run ID, phase, lease, dataset fingerprint, and expected version may write. Feature flags default off when absent.

## 13. Complete transition contract

### 13.1 Common transition semantics

Every row below inherits these requirements unless it explicitly says otherwise:

- **Actor:** a verified, eligible server-side actor. “Admin” excludes demo admins. “System” is an allow-listed worker with an owning operation.
- **Preconditions:** actor eligibility, allowed current state, valid references, no blocking maintenance fence, and unambiguous authority.
- **Expected version:** the request supplies every affected aggregate and relationship version; the transaction compares them before writes.
- **Increment:** each mutated aggregate/relationship increments once; creation starts at 1. Immutable records do not increment.
- **Pointers/indexes:** caches, uniqueness reservations, and summaries update in the same transaction as authority; they never override it.
- **Audit:** one immutable `auditEvents` record links to the `operations` receipt with before/after fingerprints.
- **Notification:** named recipients receive durable jobs created in the state transaction; delivery is independent.
- **Failure:** fail closed with no writes: `INVALID_TRANSITION`, `UNAUTHORISED`, `INELIGIBLE_ACTOR`, `STALE_VERSION`, `STATE_CONFLICT`, or a specific frozen code.
- **Retry/recovery:** same idempotency key/fingerprint replays completion. Different fingerprint fails. Expired started work is reconciled before completion or abandonment.
- **Reversal:** never deletes history. “Allowed” means a new compensating operation while current state/versions still equal the original result.

### 13.2 Students and accounts

| Current | Next | Actor/preconditions | Version and pointer/index effects | Audit/notification | Failure, retry/recovery, reversal |
|---|---|---|---|---|---|
| student `active` | `withdrawn|transferred|graduated` | Admin; matching movement reason; active enrolment ended atomically | expected student/enrolment; both +1; clear pointer or point to same-operation target; retain admission index | matching student/enrolment event; guardians | common failure/replay; reversal only through new reviewed enrolment/movement |
| student `active|withdrawn|transferred|graduated` | `archived` | Admin; no active enrolment; not merge survivor needed by unresolved data | student +1; pointer null; admission uniqueness retained | `student_archived`; none by default | common; controlled restore allowed unless merged |
| student `withdrawn|transferred|archived` | `active` | Admin; new valid enrolment created atomically; not merged | student/new enrolment +1; set current pointer/index | `student_reactivated`; guardians | common; compensating withdrawal/transfer allowed |
| non-merged duplicate | merged loser `archived` | Admin; explicit survivor; no conflicting active enrolment/result | both students/affected relationships +1; loser `mergedIntoStudentId`; reconcile survivor pointer | `students_merged`; administrators/affected guardians | ambiguity refuses; rerun reconciles each retarget; reviewed split only before dependent writes |
| teacher/guardian `active` | `suspended` | Admin/security system; reason | account +1; retain history pointers but deny authorization summary | `account_suspended`; account | Firestore denial commits before Auth disable; retry finishes disable/revocation; restore allowed |
| account `suspended` | `active` | Admin; Auth enabled/verified; each relationship independently valid | account +1; eligibility summary only; never revive ended relationship | `account_restored`; account | Auth failure leaves suspended; idempotent resume; suspension allowed |
| account `active|suspended` | `cleanup_pending` | Admin removal operation | account +1; deny authorization; relationship endings planned | `account_cleanup_started` | resumable; no restore until cleanup reconciled |
| account `cleanup_pending` | `removed` | System/Admin; Auth disabled/deleted per policy; active relationships ended | account/relationships +1; clear current pointers; retain history | `account_removed`; configured affected parties | partial cleanup stays pending; retry resumes; restore is new operation |
| account `removed` | `active` | Admin restore; Auth/profile verified | account +1; no relationship pointer until new link/assignment | `account_restored`; account | common; removal allowed |
| account `removed|suspended` | `archived` | Admin; no active relationships | account +1; pointers null; identity indexes retained | `account_archived` | controlled restore only |

### 13.3 Academic structure and offerings

| Current | Next | Actor/preconditions | Version and pointer/index effects | Audit/notification | Failure, retry/recovery, reversal |
|---|---|---|---|---|---|
| year/term `planned` | `open` | Admin; valid timezone/dates; no conflicting period; term requires open year | expected record/parent; record +1; current-period summary set | `academic_period_opened`; staff | common; close compensates |
| year/term `open` | `closed` | Admin; drafts/corrections resolved; terms close before year | record +1; current summary cleared/advanced | `academic_period_closed`; staff | common; scoped reopen allowed |
| year/term `closed` | `open` | Admin; scoped expiring reopen authorization/reason | record +1; authorization consumed; summary restored without history rewrite | `academic_period_reopened`; staff | expired/stale fails; reclose allowed |
| year/term `closed` | `archived` | Admin; children closed and retention permits | record +1; remove active index | `academic_period_archived` | no ordinary reversal |
| section `planned` | `open` | Admin; year open; unique level/arm/year | section +1; active index; primary pointer may be null | `class_section_opened`; assigned teacher | close allowed |
| section `open` | `closed` | Admin; enrolments ended/moved and offerings closed | section +1; remove active index; clear invalid current pointers | `class_section_closed`; affected users | controlled reopen allowed |
| section `closed` | `open` | Admin; year open; scoped reopen; uniqueness holds | section +1; restore active index | `class_section_reopened` | reclose allowed |
| section `planned|closed` | `archived` | Admin; no active enrolment/assignment/offering | section +1; remove indexes; pointers null | `class_section_archived` | no ordinary reversal |
| offering `planned` | `active` | Admin; section/year/term open; unique section/term/subject | offering +1; uniqueness/active index | `subject_offering_activated`; teacher | close allowed |
| offering `active` | `closed` | Admin/term-close system; no unresolved dependent draft | offering +1; remove active index; snapshots preserved | `subject_offering_closed`; teacher | reopen only under term/section reopen |
| offering `planned|closed` | `archived` | Admin; no active write depends on it | offering +1; remove indexes | `subject_offering_archived` | no ordinary reversal |

### 13.4 Relationships

| Current | Next | Actor/preconditions | Version and pointer/index effects | Audit/notification | Failure, retry/recovery, reversal |
|---|---|---|---|---|---|
| enrolment absent | `scheduled` | Admin; unique student/period; future boundary | expected student/section; create v1; scheduled interval index; no pointer | `enrollment_scheduled`; guardians | overlap fails; cancel allowed |
| enrolment `scheduled` | `active` | System/Admin at boundary; student/section eligible | enrolment/student +1; set current pointer and active uniqueness index | `enrollment_activated`; guardians/teachers | stale boundary fails; retry converges; later end compensates |
| enrolment `scheduled` | `cancelled` | Admin; not effective; no dependent result | enrolment +1; remove scheduled index | `enrollment_cancelled` | terminal; new record required |
| enrolment `active` | `completed|withdrawn|transferred|graduated|archived` | Admin; reason/type agrees | enrolment/student +1; close interval; clear or atomically replace pointer | matching event; guardians/teachers | overlap/gap policy enforced; compensation is new enrolment |
| assignment absent | `scheduled` | Admin; teacher/section future eligibility | expected teacher/section; create v1; scheduled uniqueness index | `assignment_scheduled`; teacher | conflict fails; cancel allowed |
| assignment `scheduled` | `active` | System/Admin; boundary; primary invariants pass | assignment/teacher/section +1; set pointers/version/indexes | `assignment_activated`; teacher | common; later end/reversal compensates |
| assignment `scheduled` | `cancelled` | Admin; not effective | assignment +1; remove scheduled index | `assignment_cancelled` | terminal; new record required |
| assignment `active` | `ended` | Admin; vacancy/replacement/exchange | assignment/teacher/section +1; clear or atomically replace pointers/indexes | `assignment_ended`; teacher | compensating assignment allowed |
| assignment `active` | `reversed` | Admin; original operation after-state exact | all participants +1; compensating assignments/pointers atomically | `assignment_reversed`; teachers | `REVERSAL_UNSAFE` on drift; no force |
| terminal assignment | `archived` | System/Admin retention | +1 metadata; active indexes already absent | `assignment_archived` | no reversal |
| guardian link absent | `pending` | Admin/verified guardian claim; exact pair | expected guardian/student; create v1; pending index | `guardian_link_requested`; guardian/admin | duplicate fails; revoke allowed |
| link `pending` | `active` | Admin; evidence verified; no overlapping pair | link +1; active pair/child summary | `guardian_link_activated`; guardian | revoke/suspend allowed |
| link `pending` | `revoked|disputed` | Admin; reason | link +1; remove pending index | matching event; guardian | disputed may activate/revoke |
| link `active` | `revoked|replaced|disputed|suspended` | Admin/security; end/reason; replacement atomic where applicable | link +1; remove active summary; replacement pointer if any | matching event; guardian | access ends at commit; disputed/suspended may restore |
| link `disputed|suspended` | `active|revoked` | Admin; resolution and eligible guardian | link +1; restore/remove active summary | matching event; guardian | active can later revoke |
| link `revoked|replaced` | `archived` | System/Admin retention | link +1; no active index | `guardian_link_archived` | create new reviewed link; no reversal |

### 13.5 Results and immutable revisions

Result publication state belongs only to `results.state`. Correction workflow state belongs only to `resultCorrectionRequests.state`.

| Result current | Next | Actor/preconditions | Version and pointer/index effects | Audit/notification | Failure, retry/recovery, reversal |
|---|---|---|---|---|---|
| absent | `draft` | current teacher; active assignment/offering/enrolment | expected relationships; create result/revision v1; current revision/draft index | `result_draft_created` | fail/replay common; discard only via audited pre-submission archive |
| `draft` | `draft` | current teacher; valid scores | expected result/current revision/relationships; result +1; append draft revision; advance pointer | `result_draft_updated` | stale edit fails; prior draft retained/retention-marked |
| `draft` | `submitted` | current teacher; completeness | result/relationships; +1; submitted index | `result_submitted`; approver if configured | return to draft allowed |
| `submitted` | `draft` | teacher/Admin; term open; reason | result +1; remove submitted index | `result_returned_to_draft`; teacher | resubmit allowed |
| `submitted` | `published` | authorized publisher; timezone/config/cohort stable | result/current revision/cohort expected; +1; append publication revision/snapshot; published index | `result_published`; guardians | cohort conflict writes nothing; correction/retraction compensates |
| `published|corrected` | `retracted` | Admin; scoped reason | result/current revision +1; append retraction revision; mark published index retracted | `result_retracted`; guardians | controlled correction/reopen compensates |
| `published|corrected|retracted` | `closed` | Admin/term-close system; no open approved correction | result +1; closed index | `result_closed` | open request blocks; scoped reopen |
| `closed` | `published` | Admin; closure metadata proves published was the closed visible state; scoped authorization | result/auth +1/consume | restore published index/current revision unchanged | `result_reopened_published`; staff | stale/expired fails; reclose |
| `closed` | `corrected` | Admin; closure metadata proves corrected was the closed visible state; scoped authorization | result/auth +1/consume | restore corrected index/current revision unchanged | `result_reopened_corrected`; staff | stale/expired fails; reclose |
| `closed` | `retracted` | Admin; closure metadata proves retracted was the closed state; scoped authorization | result/auth +1/consume | restore retracted index, no parent visibility | `result_reopened_retracted`; staff | stale/expired fails; reclose or separate reopening flow |

Revision transitions are append-only: draft to later draft, draft to publication, publication/correction to correction, and publication/correction to retraction. The result row supplies actor and preconditions. Result/current-revision expected versions are mandatory; result increments once, new revision is immutable, and `currentRevisionId`, number, and supersession update atomically. Failed append writes nothing; replay returns completion. Revisions have no update/delete/reversal transition; compensation appends a revision.

### 13.6 Correction requests and result interaction

| Request current | Next | Result interaction | Actor/preconditions | Version/effects | Audit/notification | Failure/retry/reversal |
|---|---|---|---|---|---|---|
| absent | `pending` | result remains `published|corrected` | current teacher, linked guardian, or Admin; exact result/revision; no equivalent open request | expected result/relationships; create v1; open-request index; result unchanged | `result_correction_requested`; admin | replay; competing request returns existing summary; revoke allowed |
| `pending` | `approved` | result unchanged | Admin; result/revision unchanged; current authorized teacher/assignment; term permission | request +1; token hash/expiry; result unchanged | `correction_approved`; requester/teacher | stale fails; reject/revoke allowed |
| `pending` | `rejected` | result unchanged | Admin; reason | request +1; remove open index | `correction_rejected`; requester | terminal; new request |
| `pending|approved` | `revoked` | result unchanged | Admin/security; reason; not consumed | request +1; remove index; invalidate token | `correction_revoked` | terminal; new request |
| `pending|approved` | `expired` | result unchanged | System after deadline | request +1; remove index; invalidate token | `correction_expired` | concurrent consume validates time; new request |
| `approved` | `consumed` | result `published|corrected -> corrected` | authorized current teacher; token/result/revision/assignment/request versions exact | request +1/consumedAt; result +1; append correction revision; update cohort atomically | `result_corrected` before/after; guardians/requester | one concurrent winner; lost response replays; new approval/retraction compensates |

`results.state` therefore has only `draft | submitted | published | corrected | retracted | closed`. The earlier draft values `correction_requested` and `correction_approved` are superseded and exist only on correction requests.

### 13.7 Operations, notifications, migration, and maintenance fences

| Current | Next | Actor/preconditions | Version/pointer effects | Audit/notification | Failure, retry/recovery, reversal |
|---|---|---|---|---|---|
| operation absent | `started` | eligible actor; unique type/key/fingerprint | create v1; bounded lease/index | `operation_started` | collision fails; retry reads same |
| operation `started` | `completed` | owner; domain effects same transaction | operation +1; result summary/fingerprint; release lease | attach domain audit/jobs | lost response replays; domain decides reversal |
| operation `started` | `failed` | owner; deterministic non-retryable failure; no effects | +1; safe code; release lease | `operation_failed` | same key returns failure; corrected request uses new key |
| expired `started` | `abandoned` | recovery worker; reconciliation proves no effect | +1; release lease | `operation_abandoned`; admin alert | if effects exist, complete instead; no blind retry |
| notification absent | `pending` | domain transaction; deterministic ID/current recipient | create v1; pending index | domain audit references job | replay finds same job |
| `pending|failed` | `reserved` | worker/Admin retry; recipient/payload current; due | +1; lease/attempt | `notification_reserved` | stale recipient cancels; lease expiry returns pending only before send |
| `reserved` | `sending` | owning worker immediately before provider | +1; dispatch timestamp | `notification_dispatch_started` | crash is uncertain; never automatic pending |
| `sending` | `sent` | provider acceptance proven | +1; provider ID/sentAt | `notification_sent` | replay returns sent |
| `sending` | `failed` | provider proves no acceptance and safe retry | +1; safe error/next attempt | `notification_failed` | bounded retry |
| `pending|reserved|failed` | `cancelled` | worker/Admin; obsolete recipient/payload/operation | +1; remove retry index | `notification_cancelled` | terminal; new operation/new job |
| migration `idle` | `preflight` | Admin; read-only run/fingerprint | +1; no fence | `migration_preflight_started` | retry resumes cursor |
| `preflight` | `decision_required|backup_required|blocked` | analyzer; report fingerprint fixed | +1; issues/cursor | matching event | same dataset converges; changed dataset is new run |
| `backup_required` | `maintenance` | later authorized Admin; verified backup/restore (not WP2.1/2.2) | +1; enable matching fence | `maintenance_enabled` | failure leaves prior state |
| `maintenance` | `migrating` | later worker; run/dataset/lease exact | +1; transactional cursor | batch audit | stale fence fails; resume cursor |
| `migrating` | `verifying|blocked` | worker; batches complete or invariant fails | +1; verification index | matching event/admin alert | blocked requires review |
| `verifying` | `complete|blocked` | worker/Admin; reconciliation passes/fails | +1; complete clears cursor | completion/block event | complete not reversed; new restore/repair run |
| active migration | `blocked` | worker/Admin stop condition | +1; writes stop; fence retained if needed | `migration_blocked`; admin | resume only with reviewed evidence |
| fence disabled | enabled | later Admin; scope/run/dataset; finite lease | migration +1; fence generation +1; deny summary | `maintenance_fence_enabled` | transactional replay; disable is controlled |
| fence enabled | renewed | owning worker; unexpired exact run | migration +1; bounded lease extension | `maintenance_fence_renewed` | expired owner cannot renew |
| fence expired | recovered enabled/disabled | Admin; no owner; effects reconciled | migration +1; new generation/owner or clear deny | `maintenance_fence_recovered`; admin | ambiguity remains enabled/blocked; no automatic reversal |
| fence enabled | disabled | Admin; complete/abort and safe authoritative source selected | migration +1; clear fence/deny | `maintenance_fence_disabled` | invariant failure retains fence; re-enable is new operation |

### 13.8 Canonical exact transition registry

This registry supersedes any grouped row above. `E` means expected version/generation; `V` is version effect; `P/R` is pointer/index and related writes; `A/N` is audit and notification; `I/F/Rv` is idempotency, failure/recovery, and reversal. All use section 13.1 common behavior.

#### Student identity/status

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| any non-merged | same state, corrected identity | Admin; reviewed correction; admission unique | student E; +1 | admission index and identity fingerprint; no relationship rewrite | `student_identity_corrected`; affected guardian notice if material | replay; collision fails; compensating correction allowed |
| `active` | `withdrawn` | Admin; active enrolment ends withdrawal | student/enrolment E; both +1 | close enrolment, clear pointer | matching events; guardians | replay; overlap/stale fail; re-enrolment only |
| `active` | `transferred` | Admin; target movement reviewed | student/old/new enrolments E; all +1/new v1 | close old and point to target atomically | transfer events; guardians/teachers | replay; no gap/overlap; compensating transfer |
| `active` | `graduated` | Admin; period policy satisfied | student/enrolment E; +1 | close enrolment/pointer | graduation events; guardians | replay; stale fail; reviewed re-enrolment only |
| `active` | `archived` | Admin; no active enrolment | student E; +1 | null pointer, retain admission index | `student_archived`; none | replay; restore allowed |
| `withdrawn` | `archived` | Admin | student E; +1 | unchanged null pointer | archive event | replay; restore allowed |
| `transferred` | `archived` | Admin | student E; +1 | unchanged null pointer | archive event | replay; restore allowed |
| `graduated` | `archived` | Admin | student E; +1 | unchanged null pointer | archive event | replay; retention-policy restore only |
| `withdrawn` | `active` | Admin; new enrolment | student/new enrolment E; +1/new | set pointer | reactivation; guardians | replay; withdrawal compensates |
| `transferred` | `active` | Admin; approved re-enrolment | student/new enrolment E; +1/new | set pointer | reactivation; guardians | replay; movement compensates |
| `archived` | `active` | Admin; not merged; new enrolment | student/new enrolment E; +1/new | set pointer | restore; guardians | replay; archive allowed |
| duplicate candidate | merged loser `archived` | Admin; approved survivor; conflicts resolved | both students/all relationships E; +1 | retarget, loser merge pointer | `students_merged`; affected guardians | resumable mapping; ambiguity fails; split only before dependent work |

#### Account suspension/restoration

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| `active` | `suspended` | Admin/security; reason | account E; +1 | deny summary; keep history | suspended; account | replay finishes Auth disable/revoke; restore |
| `suspended` | `active` | Admin; Auth verified; relationships independently valid | account E; +1 | eligibility summary only | restored; account | Auth failure stays suspended; resuspend |
| `active` | `cleanup_pending` | Admin removal | account E; +1 | deny summary; cleanup operation | cleanup started | resumable; no reversal before reconciliation |
| `suspended` | `cleanup_pending` | Admin removal | account E; +1 | same | cleanup started | resumable |
| `cleanup_pending` | `removed` | System/Admin; Auth handled; relationships ended | account/relationships E; +1 | clear current pointers | removed; configured parties | partial stays pending; restore new operation |
| `removed` | `active` | Admin; Auth/profile verified | account E; +1 | pointers remain null | restored; account | replay; removal allowed |
| `removed` | `archived` | Admin; no active relationships | account E; +1 | null pointers | archived | replay; controlled restore |
| `suspended` | `archived` | Admin; no active relationships | account E; +1 | null pointers | archived | replay; controlled restore |

#### Academic year and term

| Record/current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| year `planned` | `open` | Admin; dates/timezone valid; unique open year | year E; +1 | current-year index | year opened; staff | replay; conflict fail; close |
| year `open` | `closed` | Admin; every term closed | year E; +1 | clear current index | year closed; staff | replay; reopen authorization |
| year `closed` | `open` | Admin; scoped authorization | year/auth E; +1/consume | restore index | year reopened; staff | expiry/stale fail; reclose |
| year `closed` | `archived` | Admin; retention permits | year E; +1 | remove active index | year archived | replay; no ordinary reversal |
| term `planned` | `open` | Admin; year open; dates/config valid | term/year E; term +1 | current-term index | term opened; staff | replay; close |
| term `open` | `closed` | Admin; drafts/corrections resolved | term E; +1 | clear index; close offerings | term closed; staff | atomic failure; reopen authorization |
| term `closed` | `open` | Admin; scoped authorization/year open | term/auth E; +1/consume | restore index | term reopened; staff | expiry/stale fail; reclose |
| term `closed` | `archived` | Admin; results closed | term E; +1 | remove active index | term archived | no ordinary reversal |

#### Class section and subject offering

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| section any non-archived | same state, renamed | Admin; unique normalized year/level/arm | section/reservation E; +1 | swap reservation; append name history | `class_section_renamed`; assigned staff | replay; collision fail; rename back allowed |
| section `planned` | `open` | Admin; year open | section E; +1 | active index | opened; teacher | replay; close |
| section `open` | `closed` | Admin; no active enrolments/offerings | section E; +1 | remove index/pointers as applicable | closed; users | conflict fail; scoped reopen |
| section `closed` | `open` | Admin; scoped auth/year open | section/auth E; +1 | restore index | reopened | replay; reclose |
| section `planned` | `archived` | Admin; no relationships | section E; +1 | remove indexes | archived | no ordinary reversal |
| section `closed` | `archived` | Admin; no relationships | section E; +1 | remove indexes | archived | no ordinary reversal |
| offering `planned` | `active` | Admin; period/section open | offering E; +1 | active/unique index | activated; teacher | replay; close |
| offering `active` | `active`, teacher reassigned | Admin; new eligible assignment; history snapshot preserved | offering/old/new assignment E; +1 | change current assignment pointer only | `offering_teacher_reassigned`; both teachers | stale fail; compensating reassignment |
| offering `active` | `closed` | Admin/term system | offering E; +1 | remove active index | closed; teacher | replay; scoped reopen via new active version |
| offering `planned` | `archived` | Admin; unused | offering E; +1 | remove indexes | archived | no reversal |
| offering `closed` | `archived` | Admin; retention permits | offering E; +1 | remove indexes | archived | no reversal |

#### Enrolment

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| absent | `scheduled` | Admin; future unique interval | student/section E; new v1 | scheduled index | scheduled; guardians | replay; overlap fail; cancel |
| `scheduled` | `active` | System/Admin at boundary | enrolment/student E; both +1 | active index/current pointer | activated; guardians/teacher | replay; stale fail; terminal movement |
| `scheduled` | `cancelled` | Admin; no dependent result | enrolment E; +1 | remove scheduled | cancelled; guardians if notified | replay; new record |
| `active` | `completed` | Admin; period completed | enrolment/student E; +1 | close/clear pointer | completed; guardians | replay; new enrolment |
| `active` | `withdrawn` | Admin; withdrawal reason | E; +1 | close/clear | withdrawn; guardians/teacher | replay; re-enrolment |
| `active` | `transferred` | Admin; target enrolment atomic | old/new/student E; +1/new | close old/set new | transferred; guardians/teachers | atomic conflict; compensating transfer |
| `active` | `graduated` | Admin; policy satisfied | E; +1 | close/clear | graduated; guardians | reviewed re-enrolment |
| `active` | `archived` | Admin; exceptional archive reason | E; +1 | close/clear | archived; admin | no direct reversal |

#### Teacher assignment

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| absent | `scheduled` | Admin; future eligibility/invariants | teacher/section E; new v1 | scheduled index | scheduled; teacher | replay; conflict; cancel |
| `scheduled` | `active` | System/Admin at boundary | assignment/teacher/section E; +1 | synchronized pointers/indexes | activated; teacher | replay; stale fail; end |
| `scheduled` | `cancelled` | Admin; not effective | assignment E; +1 | remove scheduled | cancelled; teacher | new record |
| `active` | `ended` | Admin; vacancy | assignment/teacher/section E; +1 | clear pointers | ended; teacher | replay; new assignment |
| `active` | `ended` | Admin; replacement/exchange with new assignments atomic | all participants E; +1/new | replace pointers | exchanged/replaced; teachers | all-or-none; compensating operation |
| `active` | `reversed` | Admin; original after-state exact | all participants E; +1/new | compensating pointers | reversed; teachers | `REVERSAL_UNSAFE`; no force |
| `ended` | `archived` | System/Admin retention | assignment E; +1 | none | archived | no reversal |
| `reversed` | `archived` | System/Admin retention | assignment E; +1 | none | archived | no reversal |
| `cancelled` | `archived` | System/Admin retention | assignment E; +1 | none | archived | no reversal |

#### Guardian link

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| absent | `pending` | Admin/guardian claim | guardian/student E; new v1 | pending pair index | requested; guardian/admin | replay; duplicate fail; revoke |
| `pending` | `active` | Admin; evidence verified | link E; +1 | active pair/child index | activated; guardian | replay; revoke/suspend |
| `pending` | `revoked` | Admin; reason | link E; +1 | remove pending | revoked; guardian | new link required |
| `pending` | `disputed` | Admin; conflicting evidence | link E; +1 | disputed index | disputed; parties | resolve active/revoked |
| `active` | `revoked` | Admin; reason/effective end | link E; +1 | remove active summary | revoked; guardian | access ends; new link |
| `active` | `replaced` | Admin; replacement link atomic | old/new E; +1/new | swap summary/pointer | replaced; guardian | atomic; compensating replacement |
| `active` | `disputed` | Admin; dispute | link E; +1 | remove active/add disputed | disputed; parties | resolve |
| `active` | `suspended` | Admin/security | link E; +1 | remove active | suspended; guardian | restore/revoke |
| `disputed` | `active` | Admin; resolved valid | link E; +1 | active summary | restored; guardian | revoke |
| `disputed` | `revoked` | Admin; resolved invalid | link E; +1 | no active summary | revoked; guardian | new link |
| `suspended` | `active` | Admin; cause cleared | link E; +1 | restore active summary | restored; guardian | resuspend/revoke |
| `suspended` | `revoked` | Admin; reason | link E; +1 | no active | revoked; guardian | new link |
| `revoked` | `archived` | System/Admin retention | link E; +1 | none | archived | no reversal |
| `replaced` | `archived` | System/Admin retention | link E; +1 | none | archived | no reversal |

#### Result, revision, and correction request

| Record/current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| result absent | `draft` | current teacher/relationships | relationship E; result/revision v1 | current revision/draft index | draft created; none | replay; fail closed; archive before submission |
| result `draft` | `draft` | current teacher/valid scores | result/revision/relationships E; result +1/new revision | advance pointer | draft updated | stale fail; append correction |
| result `draft` | `submitted` | current teacher/complete | result E; +1 | submitted index | submitted; approver | replay; return draft |
| result `submitted` | `draft` | teacher/Admin/reason | result E; +1 | draft index | returned; teacher | replay; resubmit |
| result `submitted` | `published` | publisher/cohort/config valid | result/revision/cohort E; +1/new immutable publication | published pointer/index/snapshot | published; guardians | atomic conflict; correction/retract |
| result `published` | `corrected` | atomic consumed approved request | result/request/revision/assignment E; +1/new revision | advance pointer/cohort | corrected; privacy-safe guardian notice | one winner; new request can correct again |
| result `corrected` | `corrected` | new approved request targets exact current revision | same E; +1/new revision | advance pointer/cohort | corrected again; privacy-safe notice | stale request conflicts; new request required |
| result `published` | `retracted` | Admin/reason | result/revision E; +1/new retraction revision | retracted index | retracted; privacy-safe guardians | replay; separate reopen/republication |
| result `corrected` | `retracted` | Admin/reason | E; +1/new retraction | retracted index | retracted; guardians | same |
| result `published` | `closed` | Admin/term system/no open approval | result E; +1 | closed index | closed | scoped reopen |
| result `corrected` | `closed` | same | result E; +1 | closed index | closed | scoped reopen |
| result `retracted` | `closed` | Admin | result E; +1 | closed/retracted index | closed | scoped reopen |
| result `closed` | `published` | Admin; closure metadata `closedFromState=published`; scoped authorization | result/auth E; +1/consume | published index/current revision unchanged | reopened published; staff | stale/expired fail; reclose |
| result `closed` | `corrected` | Admin; closure metadata `closedFromState=corrected`; scoped authorization | result/auth E; +1/consume | corrected index/current revision unchanged | reopened corrected; staff | stale/expired fail; reclose |
| result `closed` | `retracted` | Admin; closure metadata `closedFromState=retracted`; scoped authorization | result/auth E; +1/consume | retracted index; parent remains hidden | reopened retracted; staff | stale/expired fail; separate reopen/republication required |
| result `retracted` | `draft` | current teacher consumes separate admin reopening authorization; exact result/revision/version/assignment | result/auth E; +1/new draft revision | draft pointer; parent remains hidden | reopened for republication; teacher only | no direct correction; failure leaves retracted; separate republication request required |
| revision absent | `draft` | result draft creation/update | result E; new v1 immutable after superseded | result pointer | revision created | replay; append replacement only |
| revision absent | `publication` | publish | result E; new v1 | pointer/supersedes | publication revision | atomic; append compensation |
| revision absent | `correction` | consume approval | result/request E; new v1 | pointer/supersedes | correction revision | atomic; append compensation |
| revision absent | `retraction` | retract | result E; new v1 | pointer/supersedes | retraction revision | atomic; append compensation |
| correction revision `staged` | `current` | single/bulk finalizer; all required ranking/result versions exact | revision/result E; revision +1/result +1 | current pointer; prior current -> superseded; parentVisible true | revision finalized; notification after result activation | one winner; replay; compensation is new revision |
| revision `current` | `superseded` | same transaction that activates successor | revision/result E; revision +1 | successor pointer | revision superseded | no direct retry; successor receipt replays; never reverse in place |
| revision `staged` | `abandoned` | parent correction cancelled/expired/revoked | revision/parent E; revision +1 | never current; parentVisible false | staged revision abandoned; no notification | replay; terminal |
| single request absent | `pending` | current teacher, guardian ticket route, or Admin; exact current revision/version/field scope | result/relationship E; new v1 | open-request index | requested; admin | replay; competing exact scope conflict |
| single `pending` | `approved` | Admin; exact target/current teacher; 48h | request/result/assignment E; request +1 | token/target fingerprint | approved; requester/teacher | stale fail; reject/revoke |
| single `pending` | `rejected` | Admin/reason | request E; +1 | remove index | rejected; requester | new request |
| single `approved` | `staging` | current teacher/token/exact versions | request E; +1 | staging lease | staging audit | replay; stale conflict |
| single `staging` | `staged` | hidden correction revision appended | request/result E; +1/new revision | hidden staged pointer only | staged; no parent notice | retry same identity |
| single `staged` | `finalizing` | ranking impact computed | request/result/cohort E; +1 | finalization lease | finalizing | conflict leaves hidden stage |
| single `finalizing` | `finalized` | activation transaction | request/result E; +1 | current revision/visibility/cohort | corrected; guardians | one winner; new request for another correction |
| bulk absent | `draft` | current teacher or Admin; proposed immutable children | all target E; new parent/children v1 | manifest children/draft index | bulk drafted; no notice | same fingerprint replays; collision fails; cancellable |
| bulk `draft` | `awaiting_approval` | requester; manifest complete; immutable approval/ranking artifacts stored; pre-approval boundedness passes | parent/children/artifact summaries+entries E; parent +1 | parent artifact fingerprints/versions/statuses + approval queue | approval requested; admin | artifact drift/oversize fails without state change; cancellable |
| bulk `awaiting_approval` | `approved` | Admin; exact manifest/targets/current teacher; both stored artifact fingerprints/versions verified; 48h | parent/children/artifacts/results/relationships E; parent +1 | approval identity/expiry; artifact statuses verified | approved; teacher | stale/artifact drift fails; revoke/expire/cancel allowed |
| bulk `approved` | `staging` | current teacher; approval identity valid/unexpired; acquire lease | parent E + lease generation E; parent +1 | staging lease | staging started; no guardian notice | same operation replays; lease recovery; cancel/revoke/expire before child transaction |
| bulk `staging` | `partially_staged` | worker; at least one child conflict/failure; counters atomically match child outcome | parent/child E; both +1 | counters/hidden stages/lease | partial staging; no notice | retry unresolved child with same identity or cancel/revoke/expire |
| bulk `staging` | `ready_to_finalize` | worker; all children staged, counters reconciled, zero conflict/failure; stored ranking artifact matches manifest/cohort | parent/all children/ranking artifact E; parent +1 | finalization-ready index + verified ranking fingerprint/version/status | ready; no notice | mismatch -> failed; cancel/revoke/expire allowed |
| bulk `partially_staged` | `staging` | worker; same manifest/approval unexpired; retry unresolved children | parent/children E + lease generation E; parent +1 | preserve successful hidden stages/lease | staging resumed; no notice | no new targets; cancel/revoke/expire allowed |
| bulk `ready_to_finalize` | `finalizing` | finalizer; approval live; manifest/count/every child and both stored artifact fingerprints/versions exact; second boundedness check passes | parent/all children/both artifact summaries+entries/results/cohort E; parent +1, lease generation +1 | remove ready index/acquire finalization lease | finalization started; no notice | `BULK_SCOPE_TOO_LARGE`/artifact drift writes nothing; active lease conflicts with cancel/revoke/expire |
| bulk `finalizing` | `finalized` | lease owner or recovery worker; one atomic activation, manifest/counters/targets exact | parent/children/results/revisions/cohort E + lease generation E; all changed records +1 | current pointers/visibility/cohort/finalized counters/remove lease | finalized + audit; privacy-safe guardian jobs | lost response replays receipt; all-or-none; reversal only by new corrections/retractions |
| bulk `finalizing` | `ready_to_finalize` | lease owner after pre-commit failure, or recovery worker after lease expiry proves parent still finalizing/no activation receipt | parent/all activation E + lease generation E; parent +1 and generation +1 | clear lease/restore ready index/record error | finalization deferred; admin audit only | retry, cancel, revoke, or expire; hidden stages remain; no reversal needed |
| bulk `draft|awaiting_approval|approved|staging|partially_staged|ready_to_finalize` | `failed` | service; unrecoverable manifest/counter/invariant validation before finalization lease | parent/affected children E; parent +1 | remove open indexes/record error; hidden stages remain invisible | failed/admin; no guardian notice | audited new operation after repair; no in-place reversal |
| bulk `draft|awaiting_approval|approved|staging|partially_staged|ready_to_finalize` | `cancelled` | Admin or current teacher per policy; no finalization lease | parent/children E; parent/changed children +1 | remove open indexes; abandon hidden stages | cancelled; no guardian notice | replay; terminal, new operation required |
| bulk `awaiting_approval|approved|staging|partially_staged|ready_to_finalize` | `revoked` | Admin/security; no finalization lease | parent/children E; parent/changed children +1 | invalidate approval/remove indexes; abandon hidden stages | revoked; staff only | replay; terminal, new operation required |
| bulk `approved|staging|partially_staged|ready_to_finalize` | `expired` | system at approval deadline; no finalization lease | parent/children E; parent/changed children +1 | invalidate approval/remove indexes; abandon hidden stages | expired; requester/staff | replay; terminal, new approval operation required |
| bulk child `pending` | `staged|conflict|failed` | worker; parent staging/approval/manifest exact; target versions checked | child/parent/target E; child +1, parent +1, optional new hidden revision | child outcome + exactly one parent counter | child outcome audit; no notice | same receipt replays without counter increment; conflict/failure may retry |
| bulk child `conflict|failed` | `staged` | worker; same child identity; cause corrected before parent expiry | child/parent/target E; child +1, parent +1, new hidden revision | decrement old counter/increment staged atomically | child restaged; no notice | same receipt replay; no target substitution |
| bulk child `staged` | `finalized` | parent activation transaction only | child/parent/result E; child +1 | finalized child index/result pointer activation | child finalized as part of parent audit/jobs | all-or-none parent replay; reversal only by new domain operation |
| bulk child `pending|staged|conflict|failed` | `cancelled` | parent cancellation/revocation/expiry transaction; not finalizing | child/parent E; child +1 | abandon hidden revision/remove child-open index | child cancelled; no notice | replay; terminal |
| any request `pending` | `rejected` | Admin/reason | E; +1 | remove open index | rejected | new request |
| any request `pending|approved|staging|partially_staged|staged` | `revoked` | Admin/security; not finalized | E; +1 | invalidate auth; staged hidden | revoked | cancellation cleanup |
| any request `pending|approved|staging|partially_staged|staged` | `expired` | System at deadline | E; +1 | invalidate auth; staged hidden | expired | cancellation cleanup |
| any request `approved|staging|partially_staged|staged` | `cancelled` | Admin/current teacher as policy permits | parent/children E; +1 | mark staged revisions abandoned; current results unchanged | cancelled; no notice | terminal |
| reopening auth `approved` | `consumed` | current teacher; exact result/retraction/version/assignment; under 48h | auth/result E; +1/new draft revision | result to draft, hidden | reopened; teacher | replay; no parent notice/reversal via retraction |
| reopening auth `approved` | `revoked|expired` | Admin/system | auth E; +1 | invalidate | matching event | new authorization |
| republication request absent | `pending` | current teacher; exact completed draft/version | result/assignment E; new v1 | open republish index | requested; admin | replay; competing conflict |
| republication `pending` | `approved|rejected` | Admin exact revision review | request/result E; +1 | token/48h or close index | decision; teacher | stale fail; new request after reject |
| republication `approved` | `consumed` | current teacher/token/exact revision/version/cohort | request/result E; +1/new publication revision | published pointer/visibility | republished; guardians | one winner; replay |
| republication `approved` | `revoked|expired` | Admin/system | request E; +1 | invalidate/remove | matching event | new request |

#### Operation, notification, migration, and fence

| Current | Next | Actor/preconditions | E / V | P/R | A/N | I/F/Rv |
|---|---|---|---|---|---|---|
| operation absent | `started` | eligible actor/key/fingerprint | none; v1 | lease/index | started | retry reads same; collision fail |
| `started` | `completed` | owner/domain effect atomic | operation E; +1 | release lease/result | completed/domain jobs | replay; domain reversal |
| `started` | `failed` | owner/nonretryable/no effect | E; +1 | release | failed | same key returns failure |
| expired `started` | `abandoned` | recovery proves no effect | E; +1 | release | abandoned/admin | if effect found complete; no reversal |
| notification absent | `pending` | domain transaction/current recipient | none; v1 | pending index | job created | replay |
| `pending` | `reserved` | worker/due/current authority | notification E; +1 | lease/attempt | reserved | lease recovery |
| `failed` | `reserved` | worker/Admin/safe retry | E; +1 | lease/attempt | reserved | bounded retry |
| `reserved` | `pending` | recovery worker; lease expired and no dispatch start | E + lease generation; +1 | clear lease/requeue | lease recovered | ambiguous stays reserved/blocked; no reversal |
| `reserved` | `sending` | owner before provider | E/lease; +1 | dispatch timestamp | dispatch started | crash uncertain |
| `sending` | `sent` | acceptance proven | E; +1 | sent/provider ID | sent | replay |
| `sending` | `failed` | nonacceptance proven | E; +1 | next attempt/error | failed | bounded retry |
| `pending` | `cancelled` | obsolete authority/payload | E; +1 | remove index | cancelled | new job only |
| `reserved` | `cancelled` | before dispatch; obsolete | E/lease; +1 | release/remove | cancelled | new job |
| `failed` | `cancelled` | obsolete | E; +1 | remove | cancelled | new job |
| migration `idle` | `preflight` | Admin/read-only run | state E; +1 | run/fingerprint | started | resume cursor |
| `preflight` | `decision_required` | analyzer/admin decisions exist | E; +1 | issue index | decision required | same dataset replay |
| `preflight` | `backup_required` | analyzer/no unresolved blockers | E; +1 | readiness ready | preflight ready | later authorization only |
| `preflight` | `blocked` | analyzer/blocker | E; +1 | blocker IDs | blocked/admin | corrected data -> new preflight |
| `decision_required` | `preflight` | Admin supplied all explicit decisions | E; +1 | bind decision IDs/new report | decisions recorded | same run reruns analysis |
| `decision_required` | `blocked` | Admin rejects/unresolved deadline | E; +1 | blockers | blocked | new preflight |
| `blocked` | `preflight` | Admin; stop cause changed; new dataset fingerprint | E; +1 | new run/fingerprint | resumed preflight | never reuse stale plan |
| `backup_required` | `maintenance` | later Admin/verified backup | E; +1 | enable fence | maintenance | failure stays prior |
| `maintenance` | `migrating` | worker/fence exact | E/fence generation; +1 | cursor | batch audit | resume |
| `migrating` | `verifying` | batches complete | E; +1 | verification index | verifying | retry |
| `migrating` | `blocked` | invariant/error | E; +1 | retain fence | blocked | reviewed recovery |
| `verifying` | `complete` | reconciliation passes | E; +1 | clear cursor; fence separately disabled | complete | new run only |
| `verifying` | `blocked` | reconciliation fails | E; +1 | retain fence | blocked | reviewed recovery |
| fence disabled | enabled | later Admin/scope/run/dataset/lease | state E + fence generation E; both +1 | deny summary/owner | enabled; staff | replay; controlled disable |
| fence enabled | renewed | owner/unexpired | generation E; +1 | extend lease | renewed | expired cannot renew |
| fence expired | recovered enabled | Admin/reconciled active work | generation E; +1 | new owner/lease | recovered/admin | ambiguity stays blocked |
| fence expired | disabled | Admin/reconciled no unsafe partial work | generation E; +1 | clear deny/owner | recovered disabled | failure keeps enabled |
| fence enabled | disabled | Admin/complete or safe abort | generation/state E; +1 | clear deny/owner | disabled; staff | invariant fail retains fence; re-enable new operation |

## 14. Deterministic migration contract

### 14.1 Canonical normalization and IDs

- Strings are valid Unicode, NFKC-normalized, trimmed, whitespace-collapsed, and lowercased with JavaScript `toLowerCase()` where case-insensitive. Empty output is invalid.
- Email is trimmed lowercase contact/login data, never identity. Admission normalization preserves separators because no separator-removal rule is approved. Exact collision is `DUPLICATE_ADMISSION_NUMBER` and never auto-merges.
- Regex notation here is JavaScript regular-expression literal syntax, not a JavaScript string. Class level/arm uses `/^\s*(.+?)(?:\s+|-)([A-Za-z0-9]+)\s*$/u` after NFKC. No match is `CLASS_LEVEL_ARM_AMBIGUOUS`.
- Academic-year syntax uses `/^(\d{4})\s*[-/]\s*(\d{4})$/u`. No match is `MALFORMED_ACADEMIC_YEAR`. A match whose second year is not first + 1, is outside configured supported years, contradicts dates, or is not configured is `INVALID_ACADEMIC_YEAR`. Canonical label is `YYYY/YYYY`.
- Term-key grammar is independent of the currently supported-term policy. Syntax uses `/^(\d{4})\s*[-/]\s*(\d{4})-([\p{L}][\p{L}\p{M} ]{0,30}) Term$/iu` after NFKC, trimming, and whitespace collapse. A missing year/label/`Term` suffix, illegal punctuation/digits in the label, or no match is `MALFORMED_TERM_KEY`. The two captured years are first passed through the academic-year syntax parser; an invalid embedded year structure maps to `MALFORMED_TERM_KEY`, while a syntactically valid but nonconsecutive/unconfigured year is semantic and maps to `INVALID_TERM_KEY`. A grammatical label is normalized with NFKC, trim, whitespace collapse, and JavaScript `toLowerCase()`, then checked against the configured supported set. The initial supported mapping is `first|second|third` with sequences 1|2|3; therefore `2026/2027-Fourth Term` is syntactically valid but `INVALID_TERM_KEY`, not malformed. Unsupported normalized label, contradictory dates/sequence, or a term not configured for that year is also `INVALID_TERM_KEY`.
- Precedence is syntax first, then semantic/configuration validation, so exactly one code is emitted. In schema-v2 analysis, a legacy v1 `INVALID_TERM_KEY` finding is reclassified to `MALFORMED_TERM_KEY` when syntax fails; it remains `INVALID_TERM_KEY` only when syntax passes and semantic validation fails. Academic-year codes follow the identical precedence.
- Canonical JSON recursively sorts object keys, preserves array order, uses UTF-8, and excludes generated time/display text. Derived IDs use lowercase SHA-256 hex: `<kind>_<first 40 hex>` over `eduresults:v2:<kind>:` plus canonical tuple JSON. Store the full digest; a truncated-ID/full-digest mismatch is `DETERMINISTIC_ID_COLLISION`. Preserve a valid globally unique legacy ID exactly; derive only when missing, invalid under Firestore constraints, or conflicting after administrator resolution.
- Canonical legacy path is the slash-joined exact collection/document ID sequence from database root, UTF-8 encoded after validating segments. It excludes project ID and all field values.

| Target | Canonical immutable tuple |
|---|---|
| student | preserve valid globally unique legacy ID; otherwise `[approvedIdentityDecisionId, canonicalLegacyPath]` after administrator decision |
| academic year / term | `[canonicalYearLabel]`; `[academicYearId, canonicalTermCode]` |
| class section | `[academicYearId, normalizedLevelCode, normalizedArmCode]` |
| enrolment | `[studentId, academicYearId, classSectionId, effectiveFromSourceKey, movementSequence]` |
| assignment | `[teacherId, classSectionId, role, effectiveFromSourceKey, assignmentSequence]` |
| guardian link | `[guardianId, studentId, effectiveFromSourceKey, linkSequence]` |
| offering | `[classSectionId, termId, subjectCode]` |
| result / initial revision | `[studentId, enrollmentId, termId, subjectOfferingIdOrTermSummary]`; `[resultId, legacyResultPath, legacyRevision]` |
| notification | `[type, operationId, recipientIdentityId, payloadFingerprint]` |
| operation | assignment retains SHA-256 of `eduresults:teacher-assignment:` + UUID; others use `[operationType, idempotencyKeyHash]` |

`effectiveFromSourceKey` is the preserved valid source timestamp. If absent for a current legacy relationship, it is the deterministic cutover instant stored in the approved run before writes. Sequences sort by valid time then complete source path. Equal-time contradictory records block rather than letting path order choose authority.

Preserve a subject code matching `^[a-z0-9][a-z0-9_-]{0,39}$` after lowercase normalization. Otherwise derive `legacy_` plus the first 20 SHA-256 hex characters over `eduresults:v2:subject:` plus normalized subject name. Store full digest/name snapshot. Material collisions are `SUBJECT_CODE_COLLISION` and require administrator decision.

Academic dates are never inferred from labels. Missing verified year/term dates are `ACADEMIC_PERIOD_DATES_REQUIRED` and require administrator input. Verified/new periods use configured timezone, initially `Africa/Lagos`. Preserve recorded grading/report version; absent evidence becomes `legacy_unknown` with `configurationKnown: false`.

### 14.2 Duplicate, collision, ambiguity, rerun, and pointer rules

- Probable duplicates use HMAC-SHA-256 over canonical JSON `["student-duplicate-v1", normalizedAdmissionNumberOr"<missing>", normalizedGivenNameOr"<missing>", normalizedMiddleNameOr"<missing>", normalizedFamilyNameOr"<missing>", birthDateOr"<missing>"]`. Reports store only HMAC, `keyVersion`, and a presence mask. A match is `PROBABLE_DUPLICATE_STUDENT` and never auto-merges.
- Same student ID under multiple owners blocks unless copies are identical and one source is already proven authoritative.
- Class/year/arm, subject, admission, active relationship, result, notification, and deterministic-ID collisions block. Invalid times, keys, revisions, snapshots, Auth evidence, and references block. Missing non-authorizing history stays unknown.
- Demo/excluded and archived/inactive rows never populate active pointers. Real/demo cross-links block.
- Reruns sort by complete Firestore path and use create-or-compare. Identical full fingerprints replay; different fingerprints return `TARGET_FINGERPRINT_MISMATCH`.
- Write order is identities/academic structure; all historical relationships; offerings/results/revisions; invariant reconciliation; historical previous/next/replaced/supersedes pointers; current enrolment; synchronized teacher/section primary pointers; result current revision; guardian summaries; final reread; authoritative-source switch.
- A current pointer is populated only from exactly one effective active relationship. Result current revision requires one complete greatest revision chain. Gaps remain explicit; overlap or contradictory history blocks.

### 14.3 Mapping records and keyed fingerprints

`migrationState/{scopeId}/mappings/{mappingId}` stores schema/source/target paths, target-ID algorithm, canonical tuple/full digest, fingerprint algorithm/key version, source fingerprint, run, status (`planned|created|verified|blocked`), decision ID, and timestamps. Mapping ID is SHA-256 over `eduresults:v2:mapping:` plus canonical legacy path. Same source/tuple replays; changed source blocks.

Public IDs and non-sensitive dataset fingerprints use SHA-256. Privacy-sensitive identity fingerprints use HMAC-SHA-256 with a random 256-bit server secret and explicit `keyVersion`. Keys never enter Firestore, logs, reports, repository, or clients. New fingerprints use current key; verification may accept explicitly retained prior versions. Rotation creates a new version and controlled re-fingerprint operation; retirement waits until references are gone. Compromise blocks comparison pending rotation.

### 14.4 Legacy notification precedence

Group jobs by canonical target tuple. Any `sending` source yields target `sending` and `LEGACY_NOTIFICATION_UNCERTAIN`; otherwise precedence is `sent > pending/reserved > failed > cancelled`. Distinct recipients/revisions remain distinct. Aliases map each legacy job to target/run; post-cutover workers ignore aliases.

## 15. Retained original decisions adapted to relationship authority

Exchange retains codes `INVALID_EXCHANGE_TARGETS`, `TEACHER_NOT_FOUND`, `TEACHER_INACTIVE`, `TEACHER_AUTH_INACTIVE`, `TEACHER_EMAIL_UNVERIFIED`, `AUTH_STATE_DRIFT`, `DEMO_TEACHER_FORBIDDEN`, `TEACHER_REMOVED`, `TEACHER_CLEANUP_PENDING`, `TEACHER_UNASSIGNED`, `SAME_CLASS`, `ASSIGNMENT_CONFLICT`, `CLASS_NOT_READY`, `MIGRATION_CONFLICT`, `ASSIGNMENT_LOCKED`, and `SCHOOL_TIMEZONE_REQUIRED`. Demo admin is `DEMO_ADMIN_FORBIDDEN`. Auth is prechecked immediately before the transaction; Firestore eligibility/version/fence evidence is rechecked transactionally. Managed suspension commits Firestore denial before Auth disable/token revocation.

- Admin validates hashed session/expiry; demo admins are read-only. Limits remain exchange 10/actor and 20/IP/hour, readiness 30/actor and 60/IP/hour, notification retry 20/actor/hour.
- Teacher mutations use revoked-aware Firebase session and current relationship versions. Guardian reads require effective active link. Client IDs are preconditions only.
- Assignment change hides/unmounts scoped UI, discards stale response generations, clears caches, and revalidates on focus, `pageshow`, history restoration, and reconnect. Protected direct writes remain denied.
- Jobs resolve authority at reservation and before external effect. Unknown delivery is never automatically repeated.
- Logs/errors exclude private academic/contact data, credentials, tokens, and raw provider errors except separately protected required audit evidence.
- Future `POST /api/admin/teachers/exchange-classes` retains UUID v4 idempotency key and exact expected versions. It returns operation/audit IDs, replay flag, time, and resulting assignments. Errors retain `INVALID_REQUEST`, `UNAUTHORISED`, `STALE_ASSIGNMENT`, `IDEMPOTENCY_KEY_REUSED`, `ASSIGNMENT_LOCKED`, `RATE_LIMITED`, and `EXCHANGE_FAILED`.
- Assignment audits dual-write `occurredAt` Timestamp and legacy ISO `timestamp` for the same instant until the reader migrates.
- Reversal uses a new key and `reversesOperationId`, requires exact original after-state, otherwise `REVERSAL_UNSAFE`, and appends compensating assignments without moving students, enrolments, offerings, results, or revisions.
- Admin states remain `loading, ready, blocked, maintenance, submitting, completed, notification_pending, conflict, rate_limited, failed`. Teacher states remain `current, assignment_change_detected, revalidating, loading_new_class, ready, stale_work_rejected, blocked`. Old content hides at detection.
- Notification retry retains: safe `failed` or `pending` may return pending after validation; `sending` returns `DELIVERY_UNCERTAIN`; `sent` replays; `cancelled` requires a new domain operation.
- WP2.2 repair remains dry-run default and emulator-only apply. Pre-foundation apply is limited to unambiguous legacy reservation normalization with matching run/fence/evidence. `REPAIR_EVIDENCE_STALE` blocks changed evidence. It never creates target records, moves people, rewrites results, restores access, or resolves ambiguity.
- Expand readers before writers, enforce one authoritative source, never merge dual paths at read time, move browser writes server-side before stricter rules, preserve audit compatibility/notification aliases, and retire fallback only after reconciliation and observation. Production backup/repair/migration remains WP2.5 or later.

### 15.1 Restored readiness and repair contracts

`GET /api/admin/class-assignment-readiness` remains privacy-safe and evolves to schema version 2:

```ts
interface ReadinessReportV2 {
  schemaVersion: 2;
  fingerprintFormatVersion: 1;
  fingerprintKeyVersion: number;
  runId: string;
  generatedAt: string;
  source: "synthetic" | "emulator" | "staging" | "production-read-only";
  datasetFingerprint: string;
  reportFingerprint: string;
  summary: Record<ReadinessEntityType, number>;
  classificationCounts: Record<ReadinessClassification, number>;
  issues: Array<{
    issueId: string;
    code: ReadinessIssueCode;
    classification: ReadinessClassification;
    severity: "blocking" | "warning";
    entityType: ReadinessEntityType;
    entityId: string;
    relatedIds: string[];
    explanation: string;
    proposedAction: RepairAction | null;
    observed: { pathKinds: string[]; versions: number[]; evidenceHash: string };
  }>;
}
```

Every `entityId`, `relatedIds[]` value, and protected-evidence identifier in a human/machine sanitized report uses `fp:v1:k<keyVersion>:<64-lowercase-hex>`. The digest is the full 32-byte HMAC-SHA-256 output. HMAC input is UTF-8 bytes of a length-prefixed tuple: ASCII `eduresults-report-id-v1`, then for each canonical segment (`entityType`, logical source kind, raw source ID or canonical protected path) append decimal UTF-8 byte length, ASCII colon, bytes, ASCII comma. Length prefixes make serialization injective; no delimiter escaping is needed. Raw UID, email, name, path, score, academic value, or credential is forbidden in sanitized output. HMAC identifiers are correlation labels only and never authorization credentials. `keyVersion` selects the server-held secret described in section 14.3. Protected raw snapshots may retain source values outside the repository under the privacy procedure; sanitized reports may not.

`ReadinessClassification` is closed: `ready | warning | blocking_conflict | requires_administrator_decision | demo_excluded | archived_inactive`.

`ReadinessEntityType` is closed: `configuration | authentication | student | teacher | guardian | academicYear | term | classSection | enrollment | teacherAssignment | guardianLink | subjectOffering | result | resultRevision | correctionRequest | notification | operation | reservation | archive | migration`.

`ReadinessIssueCode` is the closed union of all original codes plus the amendment codes:

- Original: `MISSING_CLASS_NAME, INVALID_CLASS_NAME, INVALID_LEGACY_RESERVATION_KEY, NORMALIZED_CLASS_COLLISION, CASE_VARIANT_CLASS_COLLISION, DUPLICATE_CLASS_TEACHERS, MISSING_RESERVATION, ORPHAN_RESERVATION, RESERVATION_OWNER_MISMATCH, TEACHER_WITH_MULTIPLE_CLASSES, MISSING_ACCOUNT_STATUS, ASSIGNMENT_VERSION_MISMATCH, PARTIALLY_MIGRATED_ASSIGNMENT, ORPHAN_ROSTER, ORPHAN_SUBJECTS, INVALID_SUBJECT_LIST, INVALID_TERM_KEY, DUPLICATE_SUBJECT_NAME, SUBJECT_COUNT_EXCEEDED, DUPLICATE_STUDENT_ID, INVALID_STUDENT_NAME, INVALID_GUARDIAN_EMAIL, RESULT_WITHOUT_STUDENT, AMBIGUOUS_RESULT_OWNER, INVALID_RESULT_REVISION, INVALID_LEGACY_TIMESTAMP, LEGACY_NOTIFICATION_UNCERTAIN, AMBIGUOUS_NOTIFICATION_OWNER, DEMO_REAL_ASSIGNMENT, REMOVED_TEACHER_ASSIGNED, CLEANUP_PENDING_ASSIGNED, AUTH_STATE_DRIFT, TIMEZONE_MISSING, TIMEZONE_INVALID, CASE_VARIANT_SAME_ASSIGNMENT, LEGACY_SUBJECT_METADATA_UNKNOWN, LEGACY_RESULT_AUTHOR_UNKNOWN, EXPECTED_ARCHIVED_RESULT`.
- Amendment: `MISSING_STABLE_IDENTITY, DUPLICATE_ADMISSION_NUMBER, PROBABLE_DUPLICATE_STUDENT, CONFLICTING_IDENTITY_FIELDS, INVALID_CURRENT_POINTER, ARCHIVED_CURRENT_CONFLICT, MISSING_ENROLLMENT, MULTIPLE_ACTIVE_ENROLLMENTS, OVERLAPPING_EFFECTIVE_PERIODS, MISSING_ACADEMIC_YEAR, MISSING_CLASS_SECTION, TRANSFER_PROMOTION_AMBIGUOUS, INACTIVE_STUDENT_ACTIVE_ENROLLMENT, CLASS_ARM_MOVEMENT_AMBIGUOUS, DUPLICATE_CLASS_SECTION, MALFORMED_ACADEMIC_YEAR, INVALID_ACADEMIC_YEAR, MALFORMED_TERM_KEY, CONFLICTING_RESERVATION, ARCHIVED_SECTION_ACTIVE_RELATIONSHIP, MISSING_ASSIGNMENT, MULTIPLE_PRIMARY_TEACHERS, TEACHER_MULTIPLE_PRIMARY_SECTIONS, MISSING_ASSIGNMENT_VERSION, INELIGIBLE_TEACHER, POINTER_HISTORY_MISMATCH, ASSIGNMENT_HISTORY_AMBIGUOUS, GUARDIAN_MUTABLE_ONLY_LINK, BROKEN_STUDENT_REFERENCE, DUPLICATE_ACTIVE_GUARDIAN_LINK, REVOKED_GUARDIAN_APPARENT_ACCESS, GUARDIAN_CONTINUITY_UNSAFE, RESULT_MAPPING_MISSING, RESULT_SNAPSHOT_MISSING, LEGACY_CONFIGURATION_UNKNOWN, RESULT_CONFIGURATION_REFERENCE_INVALID, CONFLICTING_REVISIONS, RESULT_NOT_SAFELY_CORRECTABLE, RANKING_COHORT_UNRECONSTRUCTABLE, FORMER_ASSIGNMENT_DRAFT, MIDTERM_CONTINUATION_MISSING, MIDTERM_CONTINUATION_AMBIGUOUS, TRANSFER_SUBJECT_OFFERING_REQUIRED, TRANSFER_SUBJECT_OFFERING_CONFLICT, TRANSFER_COHORT_UNRECONSTRUCTABLE, DUPLICATE_OR_UNCERTAIN_JOB, PERMANENT_OWNERSHIP_USES_TEACHER_UID, MISSING_IDEMPOTENCY_AUDIT_LINK, STALE_RECIPIENT, JOB_UNRECONCILABLE, CLASS_LEVEL_ARM_AMBIGUOUS, ACADEMIC_PERIOD_DATES_REQUIRED, SUBJECT_CODE_COLLISION, DETERMINISTIC_ID_COLLISION, TARGET_FINGERPRINT_MISMATCH`.

Issue ID is SHA-256 over canonical `[schemaVersion, code, entityType, entityId, sortedRelatedIds, observed.evidenceHash]`. Dataset fingerprint hashes the sanitized canonical snapshot; report fingerprint hashes sorted issue IDs/classifications. Generation time/display text is excluded.

`RepairAction` is closed: original `CREATE_MISSING_LEGACY_RESERVATION | NORMALIZE_LEGACY_RESERVATION | DETACH_REMOVED_TEACHER | LINK_UNAMBIGUOUS_ORPHAN_ROSTER | RESOLVE_EXPLICIT_COLLISION` plus `SET_VERIFIED_ACCOUNT_STATUS | SET_REVIEWED_ACADEMIC_PERIOD | LINK_REVIEWED_STUDENT_IDENTITY | CREATE_UNAMBIGUOUS_ENROLLMENT | CLOSE_OVERLAPPING_ENROLLMENT | CREATE_UNAMBIGUOUS_ASSIGNMENT | RECONCILE_CURRENT_POINTER | CREATE_REVIEWED_GUARDIAN_LINK | MAP_UNAMBIGUOUS_RESULT | CANCEL_STALE_NOTIFICATION`. Only the first two remain WP2.2 synthetic apply-capable before foundation; every other action is plan-only.

```ts
interface RepairPlanV2 {
  schemaVersion: 2;
  planId: string;
  runId: string;
  datasetFingerprint: string;
  reportFingerprint: string;
  createdAt: string;
  dryRun: true;
  repairs: Array<{
    repairId: string;
    issueId: string;
    action: RepairAction;
    targetRefs: string[];
    expectedVersions: Record<string, number>;
    beforeEvidenceHash: string;
    requestFingerprint: string;
    idempotencyKeyHash: string;
    applyAllowed: boolean;
    refusalReason: string | null;
  }>;
}

interface AssignmentRepairReceipt {
  repairId: string;
  idempotencyKeyHash: string;
  requestFingerprint: string;
  actorAdminId: string;
  runId: string;
  issueId: string;
  action: RepairAction;
  targetRefs: string[];
  expectedVersions: Record<string, number>;
  beforeEvidenceHash: string;
  afterEvidenceHash: string;
  auditEventId: string;
  completedAt: Timestamp;
}
```

Repair executes one issue per operation, re-reads fence/feature/evidence/versions, and returns `REPAIR_EVIDENCE_STALE` without writes on drift. Ambiguous actions require an explicit reviewed decision ID and remain non-applicable until their later package.

### 15.2 Restored flags, keys, notifications, and history

`adminConfig/phase2AssignmentFeature` is authoritative and has the closed schema:

```ts
interface Phase2AssignmentFeature {
  schemaVersion: 1;
  version: number;
  exchangeEnabled: boolean;
  repairEnabled: boolean;
  correctionEnabled: boolean;
  migrationEnabled: boolean;
  notificationIdentityVersion: 1 | 2;
  updatedAt: Timestamp;
  updatedByAdminId: string;
}
```

A missing document or feature boolean means disabled. A missing, malformed, or unsupported `notificationIdentityVersion` means assignment-notification creation is disabled. Value `1` enables only validation and normalized read access to existing legacy v1 jobs: it permits no dispatch, reservation, cancellation, document write, reconciliation write, or audit creation and does not authorize creating v1 or v2 records. Value `2` is required for every newly created assignment notification and for every mutating compatibility reconciliation. Changing `notificationIdentityVersion` requires an administrator operation with expected feature `version`, increments `version`, and appends an immutable before/after audit event. No feature can override authorization, readiness, expected versions, or fences.

Legacy `classKey(value)` remains exactly `encodeURIComponent(value.trim().toLowerCase())` for WP2.2 compatibility. Invalid `.`, `..`, `__.*__`, slash, invalid UTF-8, or >1,500-byte IDs are blocking and never written. Target normalized reservation ID remains `n_` plus full SHA-256 of normalized level/arm/year tuple; full tuple/digest are stored and collisions block.

Legacy `assignmentNotificationJobs/{jobId}` identity v1 is exactly `StoredLegacyAssignmentNotificationJob`. Its ID is the 64-character lowercase hexadecimal SHA-256 digest of UTF-8 canonical JSON `[operationId, teacherId, notificationType]`; it deliberately has no `templateVersion`. During compatibility reads only, absence of stored `identityVersion` is interpreted as v1 after the complete legacy shape and deterministic document ID validate. A stored value other than `1`, or an absent value on a document that does not validate as legacy, is not v1 and fails closed.

The pure legacy adapter accepts `(jobId, StoredLegacyAssignmentNotificationJob)`, validates the legacy deterministic ID and fields, and returns `NormalizedLegacyAssignmentNotificationView` by setting `identityVersion: 1`, mapping `teacherId -> recipientTeacherId`, `classId -> classSectionId`, `recipientEmail -> recipientAddressSnapshot`, `notificationType -> purpose`, `status -> state`, and absent optional timestamps/error to `null`. It does not add v2 template/timezone/lease/receipt/version fields, persist `identityVersion`, or rewrite the document. Invalid input returns `LEGACY_ASSIGNMENT_NOTIFICATION_INVALID`. No code path may create a v1 record.

The notification-identity cutover is complete only when the assignment-authority switch is verified, `adminConfig/phase2AssignmentFeature.notificationIdentityVersion` equals `2`, and all legacy assignment writers are fenced. A missing/mismatched flag fails closed. At version `1`, compatibility readers may validate and return the normalized internal view of an existing v1 job but perform no dispatch or persistent side effect. After cutover every new assignment-notification operation creates only an explicit v2 record; no legacy writer may finish by creating v1.

Only after verified version `2` cutover may mutating compatibility resolution query the deterministic v1 and v2 IDs before creation or dispatch. If neither exists, the server creates v2. If exactly one valid record exists, that record owns delivery: a v1 record is not renamed and no v2 duplicate is created; its legacy type maps exactly to v2 `purpose`, and its stored assignment version maps to the referenced assignment while timezone/effective time are re-read from authoritative assignment/configuration data. If both exist, a record with proven `sent` provider receipt wins regardless of version and the other is cancelled. If neither was dispatched and every mapped identity/payload field agrees, v2 wins, v1 is cancelled, and dispatch continues only from v2. If v1 has entered `reserved|sending` or has a provider receipt, v1 wins until its outcome is reconciled and v2 is cancelled; it is never silently treated as v2. Conflicting receipts, dispatch evidence, hash collisions, mismatched mapped fields, or two incompatible records return `ASSIGNMENT_NOTIFICATION_IDENTITY_CONFLICT` and block both. At version `1`, this resolver is unavailable; the read-only adapter is the sole permitted legacy path.

Every mutating version `2` resolution appends an immutable audit event containing both IDs, identity versions, mapping fingerprint, winning ID/version, losing disposition, evidence fingerprint, actor, and reason code; it contains no recipient address or student/result data. Read-only version `1` validation emits no persistent audit event. A same-version ID whose stored canonical-input digest differs is `DETERMINISTIC_ID_COLLISION` and also blocks. Legacy lookup may be removed only after a verified migration report proves all v1 jobs terminal, no v1 writer or retry lease remains, the maximum job-retention/retry window has elapsed, and an administrator advances a versioned feature flag in an audited operation. Removal changes no historical record.

Teacher history path is `teachers/{teacherId}/assignmentHistory/{operationId}` with old/new section IDs/names, resulting version, operation type, effective timestamp, school timezone, and `acknowledgedAt|null`. `POST /api/teacher/assignment-history/{operationId}/acknowledge` verifies session/owner and sets acknowledgement idempotently. Admin reads complete history; teacher reads own; guardian has no access.

### 15.3 Restored mixed-path and audit compatibility

- Target relationship/source is authoritative only after migration verification atomically selects it. Before that, one recorded unique legacy source may serve compatibility reads.
- `blocked|maintenance|migrating|verifying` fails closed for mutations. Parent historical reads may use the last verified source; otherwise return temporarily unavailable. Never merge dual copies at read time.
- Candidate resolvers deduplicate stable IDs, reject cross-authority duplicates, ignore stale copies, and recheck guardian access on the authoritative record. Parent registration, child lists, counts, reports, jobs, scripts, and rules use the same resolver.
- After target authority, legacy paths cannot authorize, count, dispatch, or accept writes. Fallback is forbidden for ambiguous, demo-crossed, removed, cleanup-pending, or conflicting records.
- New audit events dual-write `occurredAt` Timestamp and legacy ISO `timestamp` for the same instant until every historical event and cursor is migrated. Current reader keeps ordering/cursor by `timestamp`; compatible display prefers `occurredAt`. No new event may omit the legacy field while that query remains.
- Both old and new maintenance fences are enforced until every legacy writer retires. A missing feature/fence field fails closed for privileged migration/repair.

## 16. Technical decision register

These are technical decisions, not new product decisions. Evidence references current repository code and primary sources: Firebase [transactions](https://firebase.google.com/docs/firestore/manage-data/transactions), [transaction contention](https://firebase.google.com/docs/firestore/transaction-data-contention), [offline behavior](https://firebase.google.com/docs/firestore/manage-data/enable-offline), [Firestore limits](https://firebase.google.com/docs/firestore/quotas), and [session cookies](https://firebase.google.com/docs/auth/admin/manage-cookies); Node [crypto](https://nodejs.org/api/crypto.html); RFC 4231 HMAC-SHA-256; and OWASP cryptographic/key-management guidance.

| Issue | Options considered | Decision and why it fits EduResults | Trade-off | Evidence / affected contracts and packages |
|---|---|---|---|---|
| Schema versions | one global; per record/report | integer per contract plus report schema v2 | migrations must support old versions | existing WP2.2 v1; all schemas, WP2.2–2.5 |
| Deterministic IDs | random IDs; UUID; canonical SHA-256 | preserve valid unique legacy IDs; otherwise namespaced SHA-256 canonical tuple | derived IDs reveal equality, not source content | Firestore ID limits; migration section, WP2.2/2.5 |
| ID collision | truncate only; full digest compare | store full digest and block mismatch | extra fields | Firebase limits; mapping records |
| Hash/HMAC | SHA-256 everywhere; keyed HMAC everywhere | public reproducibility uses SHA-256; private identity matching uses versioned HMAC-SHA-256 | key rotation/re-fingerprint work | Node crypto, RFC 4231, OWASP; analyzer/mappings WP2.2/2.5 |
| Key strategy | hard-code; one unversioned secret; managed versioned secret | random 256-bit server secret with `keyVersion` and overlap rotation | operational secret management | OWASP; environment/operations WP2.2/2.5 |
| Year/term parsing | heuristic; admin-only; strict grammar | strict legacy grammar; unknown/dates require admin | more decision rows, no guessing | `lib/results.ts` and production malformed key evidence; WP2.2 |
| Timezone | server locale; hard-code; configured IANA | configured IANA, initially `Africa/Lagos`; UTC persistence | configuration required before meaningful operations | approved decision; settings route; WP2.3/2.4 |
| Historical config | current config; infer; sentinel | preserve evidence else `legacy_unknown` | some reports explicitly show unknown | approved decision; results/revisions WP2.2/2.5 |
| Subject code | name as ID; random; normalized hash fallback | preserve valid code else namespaced hash of normalized subject name | rename needs explicit mapping/history | current subjects are names only; offerings WP2.2/2.3 |
| Duplicate fingerprint | plain hash; fuzzy external service; keyed exact tuple | versioned HMAC exact normalized tuple + presence markers | false negatives remain; candidates still manual | privacy and approved no-auto-merge; WP2.2/2.5 |
| State separation | shared result/correction state; separate machines | result, revision, request remain separate and transactionally coordinated | more records/joins | approved corrections; result contracts WP2.4/2.8 |
| Expected versions | timestamps; Firestore retry alone; explicit integers | explicit versions plus Firestore transaction reads | callers must refresh on conflict | Firebase transactions retry and atomicity; all mutations WP2.4/2.6 |
| Current pointers | derive every read; pointer authority; cache | transactional caches validated against relationships | reconciliation needed | current app read cost/Firestore joins; WP2.3–2.7 |
| Readiness report | free-form; open codes; versioned closed schema | schema v2, closed unions, deterministic fingerprints | union updates require schema change | original WP2.1/WP2.2 code; WP2.2 |
| Repair plan | executable script; open actions; typed plan | schema v2, one issue/action, expected versions, dry-run | more verbose plans | existing repair tool/fence; WP2.2/2.5 |
| Feature flags | absent=true; environment flag; Firestore default-off | server-controlled document, missing=false | one config read/cache | original contract/security; WP2.3+ |
| Notification ID | random; recipient email; operation/identity tuple | deterministic operation + permanent recipient identity + payload fingerprint | new job for changed payload | current job duplicate behavior; WP2.10 |
| Notification lease | immediate retry; bounded lease; provider queue only | bounded generation lease; recover only pre-dispatch; `sending` uncertain | manual/provider reconciliation for uncertainty | completed early decision and SMTP behavior; WP2.10 |
| Fence generation | boolean only; run only; generation/run/lease | versioned generation + run + owner + lease | more state checks | crash/retry safety; migration WP2.5 |
| Migration interruption | restart whole; cursor only; mapping + cursor | stable cursor, mapping receipts, create-or-compare, fingerprint checks | mapping storage cost | Firebase transaction limits/retries; WP2.2/2.5 |
| Mixed paths | merge reads; target-first fallback; one source marker | exactly one recorded authoritative source, fail closed on conflict | temporary unavailable responses | current dual-path risks; WP2.3/2.7 |
| Audit reader | immediate rewrite; permanent dual fields; staged dual field | same-instant Timestamp + ISO until cursor migration | temporary duplication | current `auditLog.orderBy(timestamp)`; WP2.4/2.8 |
| Assignment history | audit only; shared history; scoped subcollection | teacher-scoped history plus admin aggregate/audit | duplicate privacy-safe projection | approved visibility; WP2.8/2.9 |
| Inventory completeness | manual memory; Firestore-call search only; semantic repository search | `rg` for SDK/admin calls plus sessions, helpers, UI consumers, rules, scripts, imports/exports; reconcile each file to matrix | must rerun when code changes | repository evidence; WP2.1 and later reviews |
| Protected browser writes | allow offline with rules; server mutations | server-only protected writes with memory cache | offline editing cannot commit later | Firebase offline writes queue and last-write-wins; WP2.4/2.7 |
| Transaction shape | side effects inside transaction; reads then writes | all reads before writes; no external effects in callback; jobs committed then delivered | extra worker step | Firebase transaction callback can rerun; WP2.4/2.6/2.10 |

## 17. WP2.1 gate

The schemas/state machines, authority, compatibility, mapping, correction workflow, timezone policy, and current readers/writers are frozen above. Any ambiguous production fact is a blocker or administrator decision, never an analyzer guess. WP2.1 passes only after the complete diff is shown and an independent read-only reviewer reports no blocking contract problem.
