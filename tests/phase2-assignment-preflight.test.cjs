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
  assert.deepEqual(buildRepairPlan(input, report).repairs, []);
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

test("report fingerprints ignore generation time but change with evidence", () => {
  const first = analyzeSnapshot(snapshot());
  const second = analyzeSnapshot(snapshot());
  assert.equal(first.fingerprint, second.fingerprint);
  const changed = analyzeSnapshot(snapshot({ reservations: [] }));
  assert.notEqual(first.fingerprint, changed.fingerprint);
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
