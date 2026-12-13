/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { analyzeSnapshot, applyRepairPlan, buildRepairPlan, classKey } = require("../scripts/phase2-assignment-preflight.cjs");

function snapshot(overrides = {}) {
  return {
    metadata: { source: "synthetic", projectId: "demo-eduresults", runId: "run-1" },
    control: { maintenanceLock: true, phase: "maintenance", runId: "run-1" },
    teachers: [
      { id: "teacher-a", className: "JSS 1" },
      { id: "teacher-b", className: "JSS 2" },
    ],
    reservations: [
      { id: "jss%201", teacherId: "teacher-a", className: "JSS 1" },
      { id: "jss%202", teacherId: "teacher-b", className: "JSS 2" },
    ],
    ...overrides,
  };
}

function fullSnapshot(overrides = {}) {
  const base = snapshot();
  base.metadata.scope = "full";
  base.configuration = { timezone: "Africa/Lagos" };
  base.classes = [];
  base.classStudents = [];
  base.classSubjects = [];
  base.orphanedStudents = [];
  base.orphanedSubjects = [];
  base.removedTeacherIds = [];
  base.cleanupPendingTeacherIds = [];
  base.results = [{ studentId: "student-a", termKey: "2025-2026-First Term", revision: 0, timestamp: "2026-01-01T00:00:00.000Z", teacherId: "teacher-a" }];
  base.notifications = [{ id: "job-a", classId: "legacy-jss-1", studentId: "student-a", termKey: "2025-2026-First Term", resultRevision: 0, guardianEmail: "parent@example.com", status: "sent" }];
  base.teachers = base.teachers.map((teacher, index) => ({
    ...teacher, accountStatus: "active", isDemo: false,
    auth: { exists: true, disabled: false, emailVerified: true, emailMatchesProfile: true },
    students: index === 0 ? [{ id: "student-a", name: "Student", parentEmail: "parent@example.com" }] : [],
    subjects: [{ termKey: "2025-2026-First Term", list: ["English", "Mathematics"] }],
  }));
  return { ...base, ...overrides };
}

test("clean legacy assignments produce a stable, sanitized report", () => {
  const report = analyzeSnapshot(snapshot());
  assert.equal(report.summary.blockingIssues, 0);
  assert.equal(report.reportKind, "legacy-assignment-reservation-preflight");
  assert.equal(report.scopeComplete, false);
  assert.equal(report.summary.reservationReadyAssignments, 2);
  assert.deepEqual(report.issues, []);
  assert(!JSON.stringify(report).includes("teacher-a"));
});

test("preflight detects missing, case-variant, conflicting and ambiguous assignments", () => {
  const input = snapshot({
    teachers: [
      { id: "teacher-a", className: "JSS 1" },
      { id: "teacher-b", className: " jss   1 " },
      { id: "teacher-c", className: "JSS 3" },
      { id: "teacher-d", className: "" },
    ],
    reservations: [
      { id: "JSS%201", teacherId: "teacher-a", className: "jss 1" },
      { id: "jss%203", teacherId: "someone-else", className: "JSS 3" },
      { id: "orphan", teacherId: "missing-teacher", className: "Orphan" },
    ],
  });
  const codes = analyzeSnapshot(input).issues.map((row) => row.code);
  for (const code of ["CASE_VARIANT_SAME_ASSIGNMENT", "MISSING_RESERVATION", "MISSING_CLASS_NAME", "NORMALIZED_CLASS_COLLISION", "RESERVATION_OWNER_MISMATCH", "ORPHAN_RESERVATION"]) {
    assert(codes.includes(code), `expected ${code}`);
  }
  assert.equal(analyzeSnapshot(input).summary.reservationBlockedAssignments, 4);
});

test("repair plan applies only the two legacy reservation repairs behind the fence", () => {
  const input = snapshot({
    reservations: [{ id: "JSS%201", teacherId: "teacher-a", className: "jss 1" }],
  });
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  assert.deepEqual(plan.repairs.map((row) => row.repairKind).sort(), ["CREATE_MISSING_LEGACY_RESERVATION", "NORMALIZE_LEGACY_RESERVATION"]);
  const repaired = applyRepairPlan(input, report, plan);
  assert.deepEqual(repaired.reservations.map((row) => row.id).sort(), [classKey("JSS 1"), classKey("JSS 2")]);
  assert.equal(analyzeSnapshot(repaired).summary.blockingIssues, 0);
});

test("repair apply rejects production, stale plans, missing fences and occupied targets", () => {
  const input = snapshot({ reservations: [] });
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  assert.throws(() => applyRepairPlan({ ...input, metadata: { ...input.metadata, source: "production-read-only" } }, report, plan), /restricted/);
  assert.throws(() => applyRepairPlan({ ...input, control: { ...input.control, maintenanceLock: false } }, report, plan), /control fence/);
  assert.throws(() => applyRepairPlan(input, report, { ...plan, reportFingerprint: "stale" }), /stale/);
  assert.throws(() => applyRepairPlan({ ...input, reservations: [{ id: "jss%201", teacherId: "other", className: "JSS 1" }] }, report, plan), /snapshot changed/);
});

test("repair apply refuses to delete a normalization source whose evidence changed", () => {
  const input = snapshot({ reservations: [{ id: "JSS%201", teacherId: "teacher-a", className: "JSS 1" }] });
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  const changed = structuredClone(input);
  changed.reservations[0] = { id: "JSS%201", teacherId: "victim", className: "Other" };
  assert.throws(() => applyRepairPlan(changed, report, plan), /snapshot changed/);
});

test("exact reservation key with conflicting stored class blocks readiness", () => {
  const input = snapshot({
    teachers: [{ id: "teacher-a", className: "JSS 1" }],
    reservations: [{ id: "jss%201", teacherId: "teacher-a", className: "JSS 9" }],
  });
  const report = analyzeSnapshot(input);
  assert(report.issues.some((row) => row.code === "RESERVATION_OWNER_MISMATCH"));
  assert.equal(report.summary.reservationBlockedAssignments, 1);
});

test("ambiguous normalized-class collisions receive no automatic repair plan", () => {
  const input = snapshot({
    teachers: [
      { id: "teacher-a", className: "JSS 1" },
      { id: "teacher-b", className: " jss   1 " },
    ],
    reservations: [],
  });
  const report = analyzeSnapshot(input);
  assert(report.issues.some((row) => row.code === "NORMALIZED_CLASS_COLLISION"));
  const plan = buildRepairPlan(input, report);
  assert(plan.repairs.every((repair) => repair.applyAllowed === false));
  assert(plan.repairs.some((repair) => repair.repairKind === "RESOLVE_EXPLICIT_COLLISION"));
});

test("repair apply rejects a collision introduced after the plan was approved", () => {
  const input = snapshot({
    teachers: [{ id: "teacher-a", className: "JSS 1" }],
    reservations: [],
  });
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  const changed = structuredClone(input);
  changed.teachers.push({ id: "teacher-b", className: " jss   1 " });
  assert.throws(() => applyRepairPlan(changed, report, plan), /snapshot changed/);
});

test("repair apply rejects an apply row forged into an approved plan", () => {
  const input = snapshot();
  const report = analyzeSnapshot(input);
  const forged = buildRepairPlan(input, report);
  forged.repairs.push({ issueFingerprint: "forged", repairKind: "NORMALIZE_LEGACY_RESERVATION", teacherId: "teacher-a", sourceKey: "jss%201", destinationKey: "jss%201", className: "JSS 1", applyAllowed: true });
  assert.throws(() => applyRepairPlan(input, report, forged), /does not match/);
});

test("report fingerprints ignore generation time but change with evidence", () => {
  const first = analyzeSnapshot(snapshot());
  const second = analyzeSnapshot(snapshot());
  assert.equal(first.fingerprint, second.fingerprint);
  const changed = analyzeSnapshot(snapshot({ reservations: [] }));
  assert.notEqual(first.fingerprint, changed.fingerprint);
});

test("issue fingerprints remain unique for different entities with the same defect", () => {
  const input = fullSnapshot();
  input.teachers[0].students.push({ id: "student-empty-1", name: "", parentEmail: "one@example.com" }, { id: "student-empty-2", name: "", parentEmail: "two@example.com" });
  const issues = analyzeSnapshot(input).issues.filter((row) => row.code === "INVALID_STUDENT_NAME");
  assert.equal(issues.length, 2);
  assert.equal(new Set(issues.map((row) => row.fingerprint)).size, 2);
});

test("CLI creates report, plan and reconciled demo output without overwriting evidence", (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "eduresults-phase2-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, "input.json");
  const reportPath = path.join(directory, "report.json");
  const planPath = path.join(directory, "plan.json");
  const outputPath = path.join(directory, "output.json");
  fs.writeFileSync(inputPath, JSON.stringify(snapshot({ reservations: [] })));

  const args = [
    "scripts/phase2-assignment-preflight.cjs",
    "--input", inputPath,
    "--report", reportPath,
    "--plan", planPath,
    "--apply-output", outputPath,
  ];
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(analyzeSnapshot(JSON.parse(fs.readFileSync(outputPath, "utf8"))).summary.blockingIssues, 0);

  const overwrite = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(overwrite.status, 1);
  assert.match(overwrite.stderr, /file already exists/i);
});

test("full readiness report covers configuration, Auth, rosters, subjects, results and notifications", () => {
  const clean = analyzeSnapshot(fullSnapshot());
  assert.equal(clean.reportKind, "class-assignment-readiness");
  assert.equal(clean.scopeComplete, true);
  assert.equal(clean.summary.blockingIssues, 0);

  const broken = fullSnapshot({
    configuration: { timezone: "Not/AZone" },
    removedTeacherIds: ["teacher-a"],
    teachers: [
      { id: "teacher-a", className: "JSS 1", accountStatus: undefined, auth: { exists: false }, students: [{ id: "duplicate", name: "", parentEmail: "BAD" }], subjects: [{ termKey: "bad key", list: ["Math", " math "] }] },
      { id: "teacher-b", className: "JSS 2", accountStatus: "active", auth: { exists: true, disabled: false, emailVerified: true, emailMatchesProfile: true }, students: [{ id: "duplicate", name: "Student", parentEmail: "parent@example.com" }], subjects: [] },
    ],
    results: [{ studentId: "duplicate", termKey: "term-1", revision: -1, timestamp: "not-a-date" }, { studentId: "missing", termKey: "term-1" }],
    notifications: [{ id: "job", studentId: "duplicate", status: "sending" }],
  });
  const codes = new Set(analyzeSnapshot(broken).issues.map((row) => row.code));
  for (const code of ["TIMEZONE_INVALID", "MISSING_ACCOUNT_STATUS", "AUTH_STATE_DRIFT", "REMOVED_TEACHER_ASSIGNED", "INVALID_STUDENT_NAME", "INVALID_GUARDIAN_EMAIL", "INVALID_TERM_KEY", "DUPLICATE_SUBJECT_NAME", "DUPLICATE_STUDENT_ID", "AMBIGUOUS_RESULT_OWNER", "INVALID_RESULT_REVISION", "INVALID_LEGACY_TIMESTAMP", "RESULT_WITHOUT_STUDENT", "LEGACY_NOTIFICATION_UNCERTAIN", "AMBIGUOUS_NOTIFICATION_OWNER"]) assert(codes.has(code), `expected ${code}`);
});

test("full-scope conflict suppresses an otherwise safe reservation repair", () => {
  const input = fullSnapshot({ reservations: [{ id: "jss%202", teacherId: "teacher-b", className: "JSS 2" }], removedTeacherIds: ["teacher-a"] });
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  assert(plan.repairs.every((repair) => repair.applyAllowed === false));
});

test("removed-teacher reservation receives a plan-only detach repair", () => {
  const input = fullSnapshot({
    removedTeacherIds: ["removed-teacher"],
    reservations: [...snapshot().reservations, { id: "old", teacherId: "removed-teacher", className: "Old" }],
  });
  const plan = buildRepairPlan(input, analyzeSnapshot(input));
  assert(plan.repairs.some((repair) => repair.repairKind === "DETACH_REMOVED_TEACHER" && repair.applyAllowed === false));
});

test("intentional archives stay archived and do not receive relink plans", () => {
  const input = fullSnapshot({
    orphanedStudents: [{ id: "archived", originalTeacherId: "teacher-a" }],
    results: [{ studentId: "archived", termKey: "2025-2026-First Term", revision: 0, archived: true, teacherId: "teacher-a" }],
  });
  const report = analyzeSnapshot(input);
  assert(report.issues.some((row) => row.code === "EXPECTED_ARCHIVED_RESULT"));
  assert(!buildRepairPlan(input, report).repairs.some((row) => row.repairKind === "LINK_UNAMBIGUOUS_ORPHAN_ROSTER"));
});

test("legacy notification tuple resolves through its teacher and valid class-owned versions reconcile", () => {
  const input = fullSnapshot({
    teachers: fullSnapshot().teachers.map((teacher) => teacher.id === "teacher-a" ? { ...teacher, assignedClassId: "class-a", assignmentVersion: 2 } : teacher),
    classes: [{ id: "class-a", className: "JSS 1", currentTeacherId: "teacher-a", assignmentVersion: 2, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }],
    classStudents: [{ id: "student-a", classId: "class-a", name: "Student", parentEmail: "parent@example.com" }],
    notifications: [{ id: "legacy-job", teacherId: "teacher-a", studentId: "student-a", termKey: "2025-2026-First Term", resultRevision: 0, email: "parent@example.com", status: "sent" }],
  });
  const codes = analyzeSnapshot(input).issues.map((row) => row.code);
  assert(!codes.includes("AMBIGUOUS_NOTIFICATION_OWNER"));
  assert(!codes.includes("ASSIGNMENT_VERSION_MISMATCH"));
  assert(!codes.includes("PARTIALLY_MIGRATED_ASSIGNMENT"));
});

test("unmatched class-owned records and class subjects fail closed", () => {
  const input = fullSnapshot({
    classes: [{ id: "orphan-class", className: "Ghost", currentTeacherId: "missing", assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }],
    classSubjects: [{ id: "2025-2026-First Term", classId: "missing-class", termKey: "2025-2026-First Term", list: ["English"] }],
  });
  const codes = analyzeSnapshot(input).issues.map((row) => row.code);
  assert(codes.includes("PARTIALLY_MIGRATED_ASSIGNMENT"));
  assert(codes.includes("ORPHAN_SUBJECTS"));
});

test("target reservation schema reconciles and class-roster defects block its teacher", () => {
  const input = fullSnapshot({
    teachers: fullSnapshot().teachers.map((teacher) => teacher.id === "teacher-a" ? { ...teacher, assignedClassId: "class-a", assignmentVersion: 3 } : teacher),
    reservations: [
      { id: "n_hash", classId: "class-a", currentTeacherId: "teacher-a", className: "JSS 1", normalizedClassName: "jss 1", assignmentVersion: 3, state: "active" },
      snapshot().reservations[1],
    ],
    classes: [{ id: "class-a", className: "JSS 1", currentTeacherId: "teacher-a", assignmentVersion: 3, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }],
    classStudents: [{ id: "student-a", classId: "class-a", name: "", parentEmail: "bad" }],
    classSubjects: [{ id: "bad", classId: "class-a", termKey: "bad", list: ["Math", "math"], assignmentVersion: 3 }],
  });
  const report = analyzeSnapshot(input);
  assert(!report.issues.some((row) => row.code === "ORPHAN_RESERVATION"));
  assert(report.issues.some((row) => row.code === "INVALID_STUDENT_NAME"));
  assert.equal(report.summary.blockedAssignments >= 1, true);
});

test("migrated teacher does not require legacy className and incomplete target reservations block", () => {
  const teachers = fullSnapshot().teachers.map((teacher) => teacher.id === "teacher-a" ? { ...teacher, className: undefined, assignedClassId: "class-a", assignmentVersion: 3 } : teacher);
  const complete = fullSnapshot({
    teachers,
    reservations: [
      { id: "n_hash", classId: "class-a", currentTeacherId: "teacher-a", className: "JSS 1", normalizedClassName: "jss 1", assignmentVersion: 3, state: "active" },
      snapshot().reservations[1],
    ],
    classes: [{ id: "class-a", className: "JSS 1", currentTeacherId: "teacher-a", assignmentVersion: 3, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }],
    classStudents: [{ id: "student-a", classId: "class-a", name: "Student", parentEmail: "parent@example.com" }],
  });
  assert(!analyzeSnapshot(complete).issues.some((row) => row.code === "MISSING_CLASS_NAME"));
  const incomplete = structuredClone(complete);
  delete incomplete.reservations[0].assignmentVersion;
  assert(analyzeSnapshot(incomplete).issues.some((row) => row.code === "ASSIGNMENT_VERSION_MISMATCH"));
});

test("target class names are unique and vacant classes retain a null-owner reservation", () => {
  const vacant = fullSnapshot({
    classes: [{ id: "vacant", className: "JSS 3", currentTeacherId: null, assignmentVersion: 4, migrationState: "ready", authoritativeSource: "class", lifecycleState: "vacant" }],
    reservations: [...snapshot().reservations, { id: "n_vacant", classId: "vacant", currentTeacherId: null, className: "JSS 3", normalizedClassName: "jss 3", assignmentVersion: 4, state: "vacant" }],
  });
  const vacantCodes = analyzeSnapshot(vacant).issues.map((row) => row.code);
  assert(!vacantCodes.includes("PARTIALLY_MIGRATED_ASSIGNMENT"));
  const duplicate = structuredClone(vacant);
  duplicate.classes.push({ id: "duplicate", className: " jss   3 ", currentTeacherId: null, assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "vacant" });
  duplicate.reservations.push({ id: "n_duplicate", classId: "duplicate", currentTeacherId: null, className: "jss 3", normalizedClassName: "jss 3", assignmentVersion: 1, state: "vacant" });
  assert(analyzeSnapshot(duplicate).issues.some((row) => row.code === "NORMALIZED_CLASS_COLLISION"));
});

test("production snapshot CLI requires an explicit read-only confirmation", () => {
  const run = spawnSync(process.execPath, ["scripts/phase2-readiness-snapshot.cjs", "--project", "prod", "--source", "production-read-only", "--output", "unused.json"], { encoding: "utf8", env: { ...process.env, FIREBASE_ADMIN_PROJECT_ID: "prod" } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /confirm READ_ONLY/);
});
