function cleanLegacySnapshot() {
  return {
    metadata: { scope: "full", source: "synthetic", projectId: "demo-eduresults", runId: "fixture-run" },
    control: { maintenanceLock: true, phase: "maintenance", runId: "fixture-run" },
    configuration: { timezone: "Africa/Lagos" },
    teachers: [
      { id: "teacher-a", className: "JSS 1", accountStatus: "active", isDemo: false, auth: { exists: true, disabled: false, emailVerified: true, emailMatchesProfile: true }, students: [{ id: "student-a", name: "Ada", parentEmail: "parent-a@example.com" }], subjects: [{ termKey: "2025-2026-First Term", list: ["English", "Mathematics"] }] },
      { id: "teacher-b", className: "JSS 2", accountStatus: "active", isDemo: false, auth: { exists: true, disabled: false, emailVerified: true, emailMatchesProfile: true }, students: [{ id: "student-b", name: "Bola", parentEmail: "parent-b@example.com" }], subjects: [{ termKey: "2025-2026-First Term", list: ["English"] }] },
    ],
    reservations: [
      { id: "jss%201", teacherId: "teacher-a", className: "JSS 1" },
      { id: "jss%202", teacherId: "teacher-b", className: "JSS 2" },
    ],
    classes: [], classStudents: [], classSubjects: [], orphanedStudents: [], orphanedSubjects: [], removedTeacherIds: [], cleanupPendingTeacherIds: [],
    results: [
      { studentId: "student-a", termKey: "2025-2026-First Term", revision: 0, timestamp: "2026-01-01T00:00:00.000Z", teacherId: "teacher-a" },
      { studentId: "student-b", termKey: "2025-2026-First Term", revision: 0, timestamp: "2026-01-01T00:00:00.000Z", teacherId: "teacher-b" },
    ],
    notifications: [{ id: "job-a", teacherId: "teacher-a", studentId: "student-a", termKey: "2025-2026-First Term", resultRevision: 0, email: "parent-a@example.com", status: "sent" }],
  };
}

const clone = (value) => structuredClone(value);
const scenario = (mutate) => { const value = cleanLegacySnapshot(); mutate(value); return value; };

const blockingScenarios = {
  MISSING_CLASS_NAME: () => scenario((s) => { s.teachers[0].className = ""; }),
  INVALID_CLASS_NAME: () => scenario((s) => { s.teachers[0].className = "x".repeat(101); }),
  INVALID_LEGACY_RESERVATION_KEY: () => scenario((s) => { s.teachers[0].className = "__bad__"; s.reservations.shift(); }),
  NORMALIZED_CLASS_COLLISION: () => scenario((s) => { s.teachers[1].className = " jss   1 "; s.reservations.pop(); }),
  CASE_VARIANT_CLASS_COLLISION: () => scenario((s) => { s.teachers[1].className = "jss 1"; s.reservations.pop(); }),
  DUPLICATE_CLASS_TEACHERS: () => scenario((s) => { s.teachers[0].assignedClassId = "class-a"; s.teachers[0].assignmentVersion = 1; s.classes = [{ id: "class-a", className: "JSS 1", currentTeacherId: "teacher-a", assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }, { id: "class-b", className: "JSS X", currentTeacherId: "teacher-a", assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }]; s.reservations = [{ id: "a", classId: "class-a", currentTeacherId: "teacher-a", className: "JSS 1", normalizedClassName: "jss 1", assignmentVersion: 1, state: "active" }, { id: "b", classId: "class-b", currentTeacherId: "teacher-a", className: "JSS X", normalizedClassName: "jss x", assignmentVersion: 1, state: "active" }, s.reservations[1]]; }),
  MISSING_RESERVATION: () => scenario((s) => { s.reservations.shift(); }),
  ORPHAN_RESERVATION: () => scenario((s) => { s.reservations.push({ id: "ghost", teacherId: "missing", className: "Ghost" }); }),
  RESERVATION_OWNER_MISMATCH: () => scenario((s) => { s.reservations[0].teacherId = "teacher-b"; }),
  TEACHER_WITH_MULTIPLE_CLASSES: () => scenario((s) => { s.reservations.push({ id: "extra", teacherId: "teacher-a", className: "Extra" }); }),
  MISSING_ACCOUNT_STATUS: () => scenario((s) => { delete s.teachers[0].accountStatus; }),
  ASSIGNMENT_VERSION_MISMATCH: () => scenario((s) => { s.teachers[0].assignedClassId = "class-a"; s.teachers[0].assignmentVersion = 2; s.classes = [{ id: "class-a", className: "JSS 1", currentTeacherId: "teacher-a", assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }]; s.reservations[0] = { id: "a", classId: "class-a", currentTeacherId: "teacher-a", className: "JSS 1", normalizedClassName: "jss 1", assignmentVersion: 1, state: "active" }; }),
  PARTIALLY_MIGRATED_ASSIGNMENT: () => scenario((s) => { s.classes = [{ id: "class-a", className: "JSS 1", currentTeacherId: "missing", assignmentVersion: 1, migrationState: "ready", authoritativeSource: "class", lifecycleState: "active" }]; }),
  ORPHAN_ROSTER: () => scenario((s) => { s.orphanedStudents = [{ id: "orphan", originalTeacherId: null }]; }),
  ORPHAN_SUBJECTS: () => scenario((s) => { s.orphanedSubjects = [{ id: "term", teacherId: "missing", termKey: "2025-2026-First Term" }]; }),
  INVALID_SUBJECT_LIST: () => scenario((s) => { s.teachers[0].subjects[0].list = "English"; }),
  INVALID_TERM_KEY: () => scenario((s) => { s.teachers[0].subjects[0].termKey = "bad"; }),
  DUPLICATE_SUBJECT_NAME: () => scenario((s) => { s.teachers[0].subjects[0].list = ["Math", " math "]; }),
  SUBJECT_COUNT_EXCEEDED: () => scenario((s) => { s.teachers[0].subjects[0].list = Array.from({ length: 51 }, (_, i) => `Subject ${i}`); }),
  DUPLICATE_STUDENT_ID: () => scenario((s) => { s.teachers[1].students[0].id = "student-a"; }),
  INVALID_STUDENT_NAME: () => scenario((s) => { s.teachers[0].students[0].name = ""; }),
  INVALID_GUARDIAN_EMAIL: () => scenario((s) => { s.teachers[0].students[0].parentEmail = "BAD"; }),
  RESULT_WITHOUT_STUDENT: () => scenario((s) => { s.results.push({ studentId: "missing", termKey: "2025-2026-First Term", revision: 0, teacherId: "teacher-a" }); }),
  AMBIGUOUS_RESULT_OWNER: () => scenario((s) => { s.teachers[1].students[0].id = "student-a"; }),
  INVALID_RESULT_REVISION: () => scenario((s) => { s.results[0].revision = -1; }),
  INVALID_LEGACY_TIMESTAMP: () => scenario((s) => { s.results[0].timestamp = "bad"; }),
  LEGACY_NOTIFICATION_UNCERTAIN: () => scenario((s) => { s.notifications[0].status = "sending"; }),
  AMBIGUOUS_NOTIFICATION_OWNER: () => scenario((s) => { delete s.notifications[0].termKey; }),
  DEMO_REAL_ASSIGNMENT: () => scenario((s) => { s.teachers[0].isDemo = true; }),
  REMOVED_TEACHER_ASSIGNED: () => scenario((s) => { s.removedTeacherIds = ["teacher-a"]; }),
  CLEANUP_PENDING_ASSIGNED: () => scenario((s) => { s.cleanupPendingTeacherIds = ["teacher-a"]; }),
  AUTH_STATE_DRIFT: () => scenario((s) => { s.teachers[0].auth.disabled = true; }),
  TIMEZONE_MISSING: () => scenario((s) => { s.configuration.timezone = null; }),
  TIMEZONE_INVALID: () => scenario((s) => { s.configuration.timezone = "Not/AZone"; }),
};

module.exports = { blockingScenarios, cleanLegacySnapshot, clone };
