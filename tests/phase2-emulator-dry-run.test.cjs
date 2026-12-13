/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeSnapshot, applyRepairPlan, buildRepairPlan } = require("../scripts/phase2-assignment-preflight.cjs");
const { collectSnapshot } = require("../scripts/phase2-readiness-snapshot.cjs");
const { applyEmulatorRepairPlan } = require("../scripts/phase2-emulator-repair.cjs");

test("Firestore emulator completes fenced preflight, repair, reconciliation and restore validation", { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async () => {
  const [{ initializeApp, deleteApp }, { getFirestore }] = await Promise.all([import("firebase-admin/app"), import("firebase-admin/firestore")]);
  const app = initializeApp({ projectId: "demo-eduresults" }, `phase2-${Date.now()}`);
  const db = getFirestore(app);
  const runId = "emulator-dry-run";
  const writes = [
    ["adminConfig/schoolSettings", { timeZone: "Africa/Lagos" }],
    ["systemState/classAssignmentMigration", { maintenanceLock: true, phase: "maintenance", runId }],
    ["teachers/teacher-a", { className: "JSS 1", accountStatus: "active", email: "teacher-a@example.test" }],
    ["teachers/teacher-b", { className: "JSS 2", accountStatus: "active", email: "teacher-b@example.test" }],
    ["teachers/teacher-a/students/student-a", { name: "Ada", parentEmail: "parent-a@example.test" }],
    ["teachers/teacher-b/students/student-b", { name: "Bola", parentEmail: "parent-b@example.test" }],
    ["teachers/teacher-a/subjects/2025-2026-First Term", { list: ["English"] }],
    ["teachers/teacher-b/subjects/2025-2026-First Term", { list: ["English"] }],
    ["classAssignments/jss%202", { teacherId: "teacher-b", className: "JSS 2" }],
    ["results/student-a/terms/2025-2026-First Term", { revision: 0, timestamp: "2026-01-01T00:00:00.000Z", teacherId: "teacher-a" }],
    ["results/student-b/terms/2025-2026-First Term", { revision: 0, timestamp: "2026-01-01T00:00:00.000Z", teacherId: "teacher-b" }],
    ["resultNotifications/job-a", { teacherId: "teacher-a", studentId: "student-a", termKey: "2025-2026-First Term", revision: 0, email: "parent-a@example.test", status: "sent" }],
  ];
  await Promise.all(writes.map(([documentPath, data]) => db.doc(documentPath).set(data)));
  const auth = { async getUser() { return { disabled: false, emailVerified: true, email: this.email }; }, email: null };
  auth.getUser = async (uid) => ({ disabled: false, emailVerified: true, email: `${uid}@example.test` });

  const before = await collectSnapshot({ db, auth, projectId: "demo-eduresults", source: "emulator", runId });
  const report = analyzeSnapshot(before);
  assert(report.issues.some((row) => row.code === "MISSING_RESERVATION"));
  const plan = buildRepairPlan(before, report);
  assert.deepEqual(plan.repairs.filter((row) => row.applyAllowed).map((row) => row.repairKind), ["CREATE_MISSING_LEGACY_RESERVATION"]);
  const projected = applyRepairPlan(before, report, plan);

  assert.deepEqual(await applyEmulatorRepairPlan({ db, auth, projectId: "demo-eduresults", snapshot: before, report, plan }), { applied: 1 });

  const after = await collectSnapshot({ db, auth, projectId: "demo-eduresults", source: "emulator", runId });
  const afterReport = analyzeSnapshot(after);
  assert.equal(afterReport.summary.blockingIssues, 0);
  const withoutReservations = (value) => { const copy = structuredClone(value); delete copy.reservations; return copy; };
  assert.deepEqual(withoutReservations(after), withoutReservations(before));
  const sortedReservations = (rows) => JSON.parse(JSON.stringify(rows)).sort((left, right) => left.id.localeCompare(right.id));
  assert.deepEqual(sortedReservations(after.reservations), sortedReservations(projected.reservations));

  const backupReservation = after.reservations.find((row) => row.teacherId === "teacher-a");
  await db.doc(`classAssignments/${backupReservation.id}`).delete();
  await db.doc(`classAssignments/${backupReservation.id}`).set({ teacherId: backupReservation.teacherId, className: backupReservation.className });
  const restored = await collectSnapshot({ db, auth, projectId: "demo-eduresults", source: "emulator", runId });
  assert.equal(analyzeSnapshot(restored).fingerprint, afterReport.fingerprint);

  await db.doc(`classAssignments/${backupReservation.id}`).delete();
  await db.doc("classAssignments/JSS%201").set({ teacherId: "teacher-a", className: "JSS   1" });
  const normalizeSnapshot = await collectSnapshot({ db, auth, projectId: "demo-eduresults", source: "emulator", runId });
  const normalizeReport = analyzeSnapshot(normalizeSnapshot);
  const normalizePlan = buildRepairPlan(normalizeSnapshot, normalizeReport);
  assert(normalizePlan.repairs.some((row) => row.repairKind === "NORMALIZE_LEGACY_RESERVATION" && row.applyAllowed));
  assert.deepEqual(await applyEmulatorRepairPlan({ db, auth, projectId: "demo-eduresults", snapshot: normalizeSnapshot, report: normalizeReport, plan: normalizePlan }), { applied: 1 });

  await db.doc("systemState/classAssignmentMigration").update({ runId: "wrong-run" });
  await assert.rejects(() => applyEmulatorRepairPlan({ db, auth, projectId: "demo-eduresults", snapshot: after, report: afterReport, plan: buildRepairPlan(after, afterReport) }), /fence mismatch/i);
  await db.doc("systemState/classAssignmentMigration").update({ runId });
  await db.doc("teachers/teacher-c").set({ className: "jss 1", accountStatus: "active", email: "teacher-c@example.test" });
  await assert.rejects(() => applyEmulatorRepairPlan({ db, auth, projectId: "demo-eduresults", snapshot: after, report: afterReport, plan: buildRepairPlan(after, afterReport) }), /snapshot changed/);
  await db.doc("teachers/teacher-c").delete();
  await db.doc("teachers/teacher-a").update({ className: "Changed" });
  await assert.rejects(() => applyEmulatorRepairPlan({ db, auth, projectId: "demo-eduresults", snapshot: after, report: afterReport, plan: buildRepairPlan(after, afterReport) }), /snapshot changed|database evidence changed/i);

  await deleteApp(app);
});
