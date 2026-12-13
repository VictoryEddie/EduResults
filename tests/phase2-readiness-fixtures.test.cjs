/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeSnapshot, applyRepairPlan, buildRepairPlan } = require("../scripts/phase2-assignment-preflight.cjs");
const { blockingScenarios, cleanLegacySnapshot, clone } = require("./fixtures/phase2-readiness-fixtures.cjs");

test("clean legacy fixture is fully ready", () => {
  const report = analyzeSnapshot(cleanLegacySnapshot());
  assert.equal(report.scopeComplete, true);
  assert.equal(report.summary.blockingIssues, 0);
  assert.equal(report.summary.readyAssignments, 2);
});

for (const [code, createFixture] of Object.entries(blockingScenarios)) {
  test(`fixture reports frozen blocking issue ${code}`, () => {
    const report = analyzeSnapshot(createFixture());
    assert(report.issues.some((row) => row.code === code && row.severity === "blocking"), `missing ${code}`);
  });
}

test("active and deliberately archived results are distinguished", () => {
  const input = cleanLegacySnapshot();
  input.orphanedStudents.push({ id: "archived-student", originalTeacherId: "teacher-a" });
  input.results.push({ studentId: "archived-student", termKey: "2024-2025-Third Term", revision: 2, archived: true, teacherId: "teacher-a" });
  const report = analyzeSnapshot(input);
  assert(report.issues.some((row) => row.code === "EXPECTED_ARCHIVED_RESULT" && row.severity === "warning"));
  assert(!report.issues.some((row) => row.code === "RESULT_WITHOUT_STUDENT"));
});

test("duplicate notification jobs apply uncertain-delivery precedence", () => {
  const input = cleanLegacySnapshot();
  input.notifications.push({ ...clone(input.notifications[0]), id: "job-b", status: "pending" });
  assert(!analyzeSnapshot(input).issues.some((row) => row.code === "LEGACY_NOTIFICATION_UNCERTAIN"));
  input.notifications.push({ ...clone(input.notifications[0]), id: "job-c", status: "sending" });
  assert(analyzeSnapshot(input).issues.some((row) => row.code === "LEGACY_NOTIFICATION_UNCERTAIN"));
});

test("evidence changes between approval and repair fail closed", () => {
  const input = cleanLegacySnapshot();
  input.reservations.shift();
  const report = analyzeSnapshot(input);
  const plan = buildRepairPlan(input, report);
  const changed = clone(input);
  changed.teachers.push({ ...clone(changed.teachers[0]), id: "teacher-c", className: "jss 1", students: [] });
  assert.throws(() => applyRepairPlan(changed, report, plan), /snapshot changed/);
});
