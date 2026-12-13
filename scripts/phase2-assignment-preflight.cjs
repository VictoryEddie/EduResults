#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/*
 * Offline Phase 2 assignment preflight. It consumes an exported, bounded JSON
 * snapshot and never connects to Firebase. Identifiers in reports are hashed.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SAFE_SOURCES = new Set(["synthetic", "emulator"]);
const REPAIRABLE = new Set([
  "CREATE_MISSING_LEGACY_RESERVATION",
  "NORMALIZE_LEGACY_RESERVATION",
]);

function classKey(value) {
  return encodeURIComponent(value.trim().toLowerCase());
}

function normalizedClassName(value) {
  return value.trim().replace(/\s+/g, " ").normalize("NFKC").toLowerCase();
}

function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function publicId(kind, value) {
  return `${kind}_${digest(value).slice(0, 16)}`;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function issue(code, entityType, rawId, relatedIds, evidence, explanation, proposedRepair = null) {
  const observed = stable(evidence);
  const evidenceHash = digest(JSON.stringify(observed));
  return {
    fingerprint: digest(JSON.stringify({ code, observed })),
    code,
    severity: code === "CASE_VARIANT_SAME_ASSIGNMENT" ? "warning" : "blocking",
    entityType,
    entityId: publicId(entityType, rawId),
    relatedIds: relatedIds.map((id) => publicId("related", id)),
    explanation,
    proposedRepair,
    observed: { pathKinds: observed.pathKinds || [], versions: [], evidenceHash },
  };
}

function validLegacyKey(key) {
  return key !== "." && key !== ".." && !/^__.*__$/.test(key) && !key.includes("/");
}

function analyzeSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.teachers) || !Array.isArray(snapshot.reservations)) {
    throw new Error("Snapshot must contain teachers and reservations arrays.");
  }

  const source = snapshot.metadata?.source || "synthetic";
  const issues = [];
  const teachersByNormalizedClass = new Map();
  const reservationsById = new Map(snapshot.reservations.map((reservation) => [reservation.id, reservation]));
  const reservationsByTeacher = new Map();

  for (const reservation of snapshot.reservations) {
    const list = reservationsByTeacher.get(reservation.teacherId) || [];
    list.push(reservation);
    reservationsByTeacher.set(reservation.teacherId, list);
  }

  for (const teacher of snapshot.teachers) {
    if (typeof teacher.className !== "string" || !teacher.className.trim()) {
      issues.push(issue("MISSING_CLASS_NAME", "teacher", teacher.id, [], { pathKinds: ["teacher"] }, "Teacher has no usable class name."));
      continue;
    }

    const normalized = normalizedClassName(teacher.className);
    const grouped = teachersByNormalizedClass.get(normalized) || [];
    grouped.push(teacher);
    teachersByNormalizedClass.set(normalized, grouped);

    const expectedKey = classKey(teacher.className);
    if (!validLegacyKey(expectedKey)) {
      issues.push(issue("INVALID_LEGACY_RESERVATION_KEY", "reservation", expectedKey, [teacher.id], { pathKinds: ["teacher", "reservation"], normalized }, "The canonical legacy reservation key is unsafe."));
      continue;
    }

    const exact = reservationsById.get(expectedKey);
    const owned = reservationsByTeacher.get(teacher.id) || [];
    if (!exact) {
      const sameAssignment = owned.find((reservation) => normalizedClassName(String(reservation.className || "")) === normalized);
      issues.push(issue(
        sameAssignment ? "CASE_VARIANT_SAME_ASSIGNMENT" : "MISSING_RESERVATION",
        "reservation",
        expectedKey,
        [teacher.id],
        { pathKinds: ["teacher", "reservation"], expectedKey, foundKey: sameAssignment?.id || null, teacherId: teacher.id },
        sameAssignment ? "Reservation represents the same assignment under a non-canonical key." : "Teacher has no matching class reservation.",
        sameAssignment ? "NORMALIZE_LEGACY_RESERVATION" : "CREATE_MISSING_LEGACY_RESERVATION",
      ));
    } else if (exact.teacherId !== teacher.id || normalizedClassName(String(exact.className || "")) !== normalized) {
      issues.push(issue("RESERVATION_OWNER_MISMATCH", "reservation", expectedKey, [teacher.id, exact.teacherId], { pathKinds: ["teacher", "reservation"], expectedKey, teacherId: teacher.id, ownerId: exact.teacherId, expectedClass: normalized, storedClass: normalizedClassName(String(exact.className || "")) }, "Reservation owner or stored class does not match the teacher assignment."));
    }

    if (owned.length > 1) {
      issues.push(issue("TEACHER_WITH_MULTIPLE_CLASSES", "teacher", teacher.id, owned.map((row) => row.id), { pathKinds: ["teacher", "reservation"], reservationKeys: owned.map((row) => row.id).sort() }, "Teacher owns multiple reservation records."));
    }
  }

  for (const [normalized, teachers] of teachersByNormalizedClass) {
    if (teachers.length > 1) {
      issues.push(issue("NORMALIZED_CLASS_COLLISION", "class", normalized, teachers.map((teacher) => teacher.id), { pathKinds: ["teacher"], normalized, teacherIds: teachers.map((teacher) => teacher.id).sort() }, "Multiple teachers resolve to the same normalized class."));
    }
  }

  const teacherIds = new Set(snapshot.teachers.map((teacher) => teacher.id));
  for (const reservation of snapshot.reservations) {
    if (!teacherIds.has(reservation.teacherId)) {
      issues.push(issue("ORPHAN_RESERVATION", "reservation", reservation.id, [reservation.teacherId], { pathKinds: ["reservation"], reservationKey: reservation.id, teacherId: reservation.teacherId }, "Reservation points to a missing teacher."));
    }
  }

  issues.sort((left, right) => left.code.localeCompare(right.code) || left.fingerprint.localeCompare(right.fingerprint));
  const blockingIssues = issues.filter((row) => row.severity === "blocking");
  const blockedTeachers = new Set(snapshot.teachers.filter((teacher) => {
    const teacherEntityId = publicId("teacher", teacher.id);
    const teacherRelatedId = publicId("related", teacher.id);
    return blockingIssues.some((row) => row.entityId === teacherEntityId || row.relatedIds.includes(teacherRelatedId));
  }).map((teacher) => teacher.id));
  const report = {
    schemaVersion: 1,
    reportKind: "legacy-assignment-reservation-preflight",
    scopeComplete: false,
    runId: snapshot.metadata?.runId || crypto.randomUUID(),
    generatedAt: new Date().toISOString(),
    source,
    summary: {
      teachers: snapshot.teachers.length,
      reservations: snapshot.reservations.length,
      reservationReadyAssignments: Math.max(0, snapshot.teachers.length - blockedTeachers.size),
      reservationBlockedAssignments: blockedTeachers.size,
      blockingIssues: blockingIssues.length,
      warnings: issues.filter((row) => row.severity === "warning").length,
    },
    issues,
  };
  report.fingerprint = digest(JSON.stringify(stable({ source: report.source, summary: report.summary, issues: report.issues })));
  return report;
}

function buildRepairPlan(snapshot, report) {
  const byFingerprint = new Map(report.issues.map((row) => [row.fingerprint, row]));
  const repairs = [];
  for (const teacher of snapshot.teachers) {
    if (typeof teacher.className !== "string" || !teacher.className.trim()) continue;
    const destinationKey = classKey(teacher.className);
    const owned = snapshot.reservations.filter((row) => row.teacherId === teacher.id);
    const candidate = [...byFingerprint.values()].find((row) => row.proposedRepair && row.observed.evidenceHash === digest(JSON.stringify(stable({
      pathKinds: ["teacher", "reservation"],
      expectedKey: destinationKey,
      foundKey: owned.find((row) => normalizedClassName(String(row.className || "")) === normalizedClassName(teacher.className))?.id || null,
      teacherId: teacher.id,
    }))));
    if (!candidate || !REPAIRABLE.has(candidate.proposedRepair)) continue;
    const teacherEntityId = publicId("teacher", teacher.id);
    const teacherRelatedId = publicId("related", teacher.id);
    const hasOtherBlockingIssue = report.issues.some((row) => row.severity === "blocking"
      && row.fingerprint !== candidate.fingerprint
      && (row.entityId === teacherEntityId || row.relatedIds.includes(teacherRelatedId)));
    if (hasOtherBlockingIssue) continue;
    repairs.push({
      issueFingerprint: candidate.fingerprint,
      repairKind: candidate.proposedRepair,
      teacherId: teacher.id,
      sourceKey: candidate.proposedRepair === "NORMALIZE_LEGACY_RESERVATION" ? owned.find((row) => normalizedClassName(String(row.className || "")) === normalizedClassName(teacher.className))?.id : null,
      destinationKey,
      className: teacher.className,
    });
  }
  return { schemaVersion: 1, runId: report.runId, reportFingerprint: report.fingerprint, repairs };
}

function applyRepairPlan(snapshot, report, plan) {
  if (!SAFE_SOURCES.has(snapshot.metadata?.source) || snapshot.metadata?.projectId !== "demo-eduresults") {
    throw new Error("Repair apply is restricted to synthetic/emulator snapshots for demo-eduresults.");
  }
  const control = snapshot.control || {};
  if (control.maintenanceLock !== true || control.phase !== "maintenance" || control.runId !== report.runId) {
    throw new Error("Repair apply requires the matching maintenance control fence.");
  }
  if (plan.runId !== report.runId || plan.reportFingerprint !== report.fingerprint) {
    throw new Error("Repair plan is stale or belongs to a different readiness run.");
  }
  const currentReport = analyzeSnapshot(snapshot);
  if (currentReport.runId !== report.runId || currentReport.fingerprint !== report.fingerprint) {
    throw new Error("Repair snapshot changed after preflight.");
  }

  const next = structuredClone(snapshot);
  for (const repair of plan.repairs) {
    if (!REPAIRABLE.has(repair.repairKind) || !validLegacyKey(repair.destinationKey)) throw new Error("Repair kind or destination is not allowed.");
    const teacher = next.teachers.find((row) => row.id === repair.teacherId);
    if (!teacher || classKey(teacher.className) !== repair.destinationKey) throw new Error("Repair evidence changed.");
    if (next.reservations.some((row) => row.id === repair.destinationKey && row.teacherId !== teacher.id)) throw new Error("Repair destination is occupied.");
    if (repair.sourceKey) {
      const source = next.reservations.find((row) => row.id === repair.sourceKey);
      if (!source || source.teacherId !== teacher.id || normalizedClassName(String(source.className || "")) !== normalizedClassName(teacher.className)) {
        throw new Error("Repair source evidence changed.");
      }
      next.reservations = next.reservations.filter((row) => row.id !== repair.sourceKey);
    }
    if (!next.reservations.some((row) => row.id === repair.destinationKey)) {
      next.reservations.push({ id: repair.destinationKey, teacherId: teacher.id, className: teacher.className });
    }
  }
  return next;
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) args[argv[index].replace(/^--/, "")] = argv[index + 1];
  return args;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.input || !args.report) throw new Error("Usage: --input snapshot.json --report report.json [--plan plan.json] [--apply-output repaired.json]");
    const snapshot = JSON.parse(fs.readFileSync(path.resolve(args.input), "utf8"));
    const report = analyzeSnapshot(snapshot);
    fs.writeFileSync(path.resolve(args.report), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
    if (args.plan || args["apply-output"]) {
      const plan = buildRepairPlan(snapshot, report);
      if (args.plan) fs.writeFileSync(path.resolve(args.plan), `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" });
      if (args["apply-output"]) {
        const repaired = applyRepairPlan(snapshot, report, plan);
        fs.writeFileSync(path.resolve(args["apply-output"]), `${JSON.stringify(repaired, null, 2)}\n`, { flag: "wx" });
      }
    }
    process.stdout.write(`${JSON.stringify({ runId: report.runId, fingerprint: report.fingerprint, summary: report.summary })}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { analyzeSnapshot, applyRepairPlan, buildRepairPlan, classKey, normalizedClassName };
