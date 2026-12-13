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
const ISSUE_LIMIT = 500;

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
    fingerprint: digest(JSON.stringify(stable({ code, entityType, rawId, relatedIds, observed }))),
    code,
    severity: ["CASE_VARIANT_SAME_ASSIGNMENT", "EXPECTED_ARCHIVED_RESULT", "LEGACY_RESULT_AUTHOR_UNKNOWN", "LEGACY_SUBJECT_METADATA_UNKNOWN"].includes(code) ? "warning" : "blocking",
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

function analyzeReservationSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.teachers) || !Array.isArray(snapshot.reservations)) {
    throw new Error("Snapshot must contain teachers and reservations arrays.");
  }

  const source = snapshot.metadata?.source || "synthetic";
  const issues = [];
  const teachersByNormalizedClass = new Map();
  const reservationsById = new Map(snapshot.reservations.map((reservation) => [reservation.id, reservation]));
  const reservationsByTeacher = new Map();

  for (const reservation of snapshot.reservations) {
    const ownerId = reservation.currentTeacherId ?? reservation.teacherId;
    const list = reservationsByTeacher.get(ownerId) || [];
    list.push(reservation);
    reservationsByTeacher.set(ownerId, list);
  }

  for (const teacher of snapshot.teachers) {
    if (teacher.assignedClassId) continue;
    if (typeof teacher.className !== "string" || !teacher.className.trim()) {
      issues.push(issue("MISSING_CLASS_NAME", "teacher", teacher.id, [], { pathKinds: ["teacher"] }, "Teacher has no usable class name."));
      continue;
    }

    const normalized = normalizedClassName(teacher.className);
    if (normalized.length < 1 || normalized.length > 100) {
      issues.push(issue("INVALID_CLASS_NAME", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher"], normalizedLength: normalized.length }, "Normalized class name must contain 1 to 100 characters."));
      continue;
    }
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
    const ownerId = reservation.currentTeacherId ?? reservation.teacherId;
    if (ownerId && !teacherIds.has(ownerId)) {
      issues.push(issue("ORPHAN_RESERVATION", "reservation", reservation.id, [ownerId], { pathKinds: ["reservation"], reservationKey: reservation.id, teacherId: ownerId }, "Reservation points to a missing teacher."));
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
  report.fingerprint = digest(JSON.stringify(stable({ source: report.source, summary: report.summary, issues })));
  return report;
}

function analyzeFullSnapshot(snapshot) {
  for (const key of ["classes", "classStudents", "classSubjects", "results", "notifications", "removedTeacherIds", "cleanupPendingTeacherIds", "orphanedStudents", "orphanedSubjects"]) {
    if (!Array.isArray(snapshot[key])) throw new Error(`Full snapshot must contain a ${key} array.`);
  }
  if (!snapshot.configuration || typeof snapshot.configuration !== "object") throw new Error("Full snapshot must contain configuration.");

  const base = analyzeReservationSnapshot(snapshot);
  const issues = [...base.issues];
  const studentsById = new Map();
  const classesById = new Map(snapshot.classes.map((row) => [row.id, row]));
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validTerm = /^(\d{4})-(\d{4})-(First Term|Second Term|Third Term)$/;
  const add = (...args) => issues.push(issue(...args));

  const classNames = new Map();
  for (const entry of [
    ...snapshot.classes.map((row) => ({ id: `class:${row.id}`, name: row.className })),
    ...snapshot.teachers.filter((row) => !row.assignedClassId).map((row) => ({ id: `teacher:${row.id}`, name: row.className })),
  ]) {
    const targetClass = entry.id.startsWith("class:") ? classesById.get(entry.id.slice(6)) : null;
    const relatedTeacher = targetClass?.currentTeacherId ? [targetClass.currentTeacherId] : [];
    if (typeof entry.name !== "string" || !entry.name.trim()) { add("MISSING_CLASS_NAME", "class", entry.id, relatedTeacher, { pathKinds: [entry.id.split(":")[0]], id: entry.id }, "Class has no usable name."); continue; }
    const normalized = normalizedClassName(entry.name);
    if (normalized.length > 100) { add("INVALID_CLASS_NAME", "class", entry.id, relatedTeacher, { pathKinds: [entry.id.split(":")[0]], normalizedLength: normalized.length }, "Normalized class name must contain 1 to 100 characters."); continue; }
    const entries = classNames.get(normalized) || [];
    entries.push(entry.id);
    classNames.set(normalized, entries);
  }
  for (const [normalized, entries] of classNames) if (entries.length > 1) add("NORMALIZED_CLASS_COLLISION", "class", normalized, entries, { pathKinds: ["teacher", "class"], normalized, entries: [...entries].sort() }, "Multiple legacy or target classes share one normalized name.");
  for (const [normalized, entries] of classNames) if (entries.length > 1) {
    const presentations = entries.map((entry) => {
      const [kind, id] = entry.split(":");
      return kind === "class" ? classesById.get(id)?.className : snapshot.teachers.find((row) => row.id === id)?.className;
    }).filter((value) => typeof value === "string");
    const caseFolded = new Set(presentations.map((value) => value.trim().replace(/\s+/g, " ").normalize("NFKC").toLowerCase()));
    const exact = new Set(presentations.map((value) => value.trim().replace(/\s+/g, " ").normalize("NFKC")));
    if (caseFolded.size === 1 && exact.size > 1) add("CASE_VARIANT_CLASS_COLLISION", "class", normalized, entries, { pathKinds: ["teacher", "class"], normalized, presentations: [...exact].sort() }, "Class names differ only by letter case.");
  }
  const classesByTeacher = new Map();
  for (const classRecord of snapshot.classes.filter((row) => row.currentTeacherId)) {
    const rows = classesByTeacher.get(classRecord.currentTeacherId) || [];
    rows.push(classRecord.id);
    classesByTeacher.set(classRecord.currentTeacherId, rows);
  }
  for (const [teacherId, classIds] of classesByTeacher) if (classIds.length > 1) add("DUPLICATE_CLASS_TEACHERS", "teacher", teacherId, [teacherId], { pathKinds: ["class", "teacher"], classIds: [...classIds].sort() }, "Teacher is referenced by multiple class records.");

  if (typeof snapshot.configuration.timezone !== "string" || !snapshot.configuration.timezone.trim()) {
    add("TIMEZONE_MISSING", "configuration", "school-timezone", [], { pathKinds: ["configuration"] }, "School timezone is missing.");
  } else {
    try { new Intl.DateTimeFormat("en", { timeZone: snapshot.configuration.timezone }).format(); }
    catch { add("TIMEZONE_INVALID", "configuration", "school-timezone", [], { pathKinds: ["configuration"], timezone: snapshot.configuration.timezone }, "School timezone is invalid."); }
  }

  for (const teacher of snapshot.teachers) {
    if (!Array.isArray(teacher.students) || !Array.isArray(teacher.subjects)) throw new Error(`Full snapshot teacher ${teacher.id} is missing students or subjects.`);
    if (teacher.accountStatus !== "active" && teacher.accountStatus !== "suspended") add("MISSING_ACCOUNT_STATUS", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher"], accountStatus: teacher.accountStatus ?? null }, "Teacher account status is absent or invalid.");
    if (teacher.isDemo === true && teacher.className) add("DEMO_REAL_ASSIGNMENT", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher"], isDemo: true }, "Demo teacher has a real assignment.");
    if (snapshot.removedTeacherIds.includes(teacher.id) && teacher.className) add("REMOVED_TEACHER_ASSIGNED", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher", "removedAccount"] }, "Removed teacher remains assigned.");
    if (snapshot.cleanupPendingTeacherIds.includes(teacher.id) && teacher.className) add("CLEANUP_PENDING_ASSIGNED", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher", "cleanupPending"] }, "Cleanup-pending teacher remains assigned.");
    if (!teacher.auth || teacher.auth.exists !== true || teacher.auth.disabled === true || teacher.auth.emailVerified !== true || teacher.auth.emailMatchesProfile !== true) add("AUTH_STATE_DRIFT", "teacher", teacher.id, [teacher.id], { pathKinds: ["teacher", "auth"], auth: teacher.auth || null }, "Authentication and teacher profile state do not agree.");

    const assignedClass = classesById.get(teacher.assignedClassId);
    for (const student of Array.isArray(teacher.students) ? teacher.students : []) {
      if (assignedClass?.authoritativeSource === "class") continue;
      const owners = studentsById.get(student.id) || [];
      owners.push(teacher.id);
      studentsById.set(student.id, owners);
      if (typeof student.name !== "string" || !student.name.trim()) add("INVALID_STUDENT_NAME", "student", student.id, [teacher.id], { pathKinds: ["student"], teacherId: teacher.id }, "Student name is invalid.");
      if (typeof student.parentEmail !== "string" || !emailPattern.test(student.parentEmail) || student.parentEmail !== student.parentEmail.toLowerCase()) add("INVALID_GUARDIAN_EMAIL", "student", student.id, [teacher.id], { pathKinds: ["student"], teacherId: teacher.id }, "Guardian email is invalid or not normalized.");
    }
    for (const subject of assignedClass?.authoritativeSource === "class" ? [] : teacher.subjects) {
      const termMatch = typeof subject.termKey === "string" ? validTerm.exec(subject.termKey) : null;
      if (!termMatch || Number(termMatch[2]) !== Number(termMatch[1]) + 1) add("INVALID_TERM_KEY", "subject", `${teacher.id}:${subject.termKey}`, [teacher.id], { pathKinds: ["subject"], teacherId: teacher.id, termKey: subject.termKey }, "Subject term key is invalid.");
      if (!Array.isArray(subject.list) || subject.list.some((value) => typeof value !== "string" || !value.trim() || value.length > 100)) add("INVALID_SUBJECT_LIST", "subject", `${teacher.id}:${subject.termKey}`, [teacher.id], { pathKinds: ["subject"], teacherId: teacher.id, termKey: subject.termKey }, "Subject list is malformed.");
      else {
        const normalized = subject.list.map((value) => value.trim().toLowerCase());
        if (new Set(normalized).size !== normalized.length) add("DUPLICATE_SUBJECT_NAME", "subject", `${teacher.id}:${subject.termKey}`, [teacher.id], { pathKinds: ["subject"], teacherId: teacher.id, termKey: subject.termKey }, "Subject list contains duplicates.");
        if (subject.list.length > 50) add("SUBJECT_COUNT_EXCEEDED", "subject", `${teacher.id}:${subject.termKey}`, [teacher.id], { pathKinds: ["subject"], teacherId: teacher.id, termKey: subject.termKey, count: subject.list.length }, "Subject list exceeds 50 entries.");
      }
    }
  }

  for (const student of snapshot.classStudents) {
    const classRecord = classesById.get(student.classId);
    if (!classRecord) { add("ORPHAN_ROSTER", "student", student.id, [], { pathKinds: ["classStudent"], classId: student.classId, studentId: student.id }, "Class-owned student points to a missing class."); continue; }
    if (classRecord.authoritativeSource !== "class") { add("PARTIALLY_MIGRATED_ASSIGNMENT", "student", student.id, classRecord.currentTeacherId ? [classRecord.currentTeacherId] : [], { pathKinds: ["classStudent", "class"], classId: student.classId, authoritativeSource: classRecord.authoritativeSource }, "Class-owned roster exists while the legacy source remains authoritative."); continue; }
    const owners = studentsById.get(student.id) || [];
    owners.push(`class:${student.classId}`);
    studentsById.set(student.id, owners);
    const relatedTeacher = classRecord.currentTeacherId ? [classRecord.currentTeacherId] : [];
    if (typeof student.name !== "string" || !student.name.trim()) add("INVALID_STUDENT_NAME", "student", student.id, relatedTeacher, { pathKinds: ["classStudent"], classId: student.classId }, "Student name is invalid.");
    if (typeof student.parentEmail !== "string" || !emailPattern.test(student.parentEmail) || student.parentEmail !== student.parentEmail.toLowerCase()) add("INVALID_GUARDIAN_EMAIL", "student", student.id, relatedTeacher, { pathKinds: ["classStudent"], classId: student.classId }, "Guardian email is invalid or not normalized.");
  }

  for (const [studentId, owners] of studentsById) if (owners.length > 1) add("DUPLICATE_STUDENT_ID", "student", studentId, owners, { pathKinds: ["student"], studentId, owners: [...owners].sort() }, "Student ID appears under multiple teachers.");
  const reservationOwners = new Set(snapshot.reservations.map((row) => row.currentTeacherId ?? row.teacherId));
  for (const teacherId of snapshot.removedTeacherIds) if (reservationOwners.has(teacherId)) add("REMOVED_TEACHER_ASSIGNED", "teacher", teacherId, [teacherId], { pathKinds: ["removedAccount", "reservation"], teacherId }, "Removed teacher still owns a reservation.");
  for (const teacherId of snapshot.cleanupPendingTeacherIds) if (reservationOwners.has(teacherId)) add("CLEANUP_PENDING_ASSIGNED", "teacher", teacherId, [teacherId], { pathKinds: ["removedAccount", "reservation"], teacherId }, "Cleanup-pending teacher still owns a reservation.");
  for (const archived of Array.isArray(snapshot.orphanedStudents) ? snapshot.orphanedStudents : []) {
    if (!archived.originalTeacherId || !archived.id) add("ORPHAN_ROSTER", "archive", archived.id || "unknown", archived.originalTeacherId ? [archived.originalTeacherId] : [], { pathKinds: ["orphanedStudent"], studentId: archived.id || null, originalTeacherId: archived.originalTeacherId || null }, "Archived roster record lacks provable source ownership.");
  }
  for (const result of snapshot.results) {
    const owners = studentsById.get(result.studentId) || [];
    if (owners.length === 0 && result.archived !== true) add("RESULT_WITHOUT_STUDENT", "result", `${result.studentId}:${result.termKey}`, [], { pathKinds: ["result"], studentId: result.studentId, termKey: result.termKey }, "Result has no resolvable student.");
    if (owners.length === 0 && result.archived === true) add("EXPECTED_ARCHIVED_RESULT", "result", `${result.studentId}:${result.termKey}`, [], { pathKinds: ["result", "orphanedStudent"], studentId: result.studentId, termKey: result.termKey }, "Result belongs to a deliberate archive.");
    if (!result.teacherId && !result.ownerTeacherId) add("LEGACY_RESULT_AUTHOR_UNKNOWN", "result", `${result.studentId}:${result.termKey}`, owners, { pathKinds: ["result"], studentId: result.studentId, termKey: result.termKey }, "Legacy result author is unknown.");
    if (owners.length > 1) add("AMBIGUOUS_RESULT_OWNER", "result", `${result.studentId}:${result.termKey}`, owners, { pathKinds: ["result", "student"], studentId: result.studentId, termKey: result.termKey, owners: [...owners].sort() }, "Result owner is ambiguous.");
    if (result.revision !== undefined && (!Number.isInteger(result.revision) || result.revision < 0)) add("INVALID_RESULT_REVISION", "result", `${result.studentId}:${result.termKey}`, owners, { pathKinds: ["result"], studentId: result.studentId, termKey: result.termKey, revision: result.revision }, "Result revision is invalid.");
    if (result.timestamp !== undefined && Number.isNaN(Date.parse(result.timestamp))) add("INVALID_LEGACY_TIMESTAMP", "result", `${result.studentId}:${result.termKey}`, owners, { pathKinds: ["result"], studentId: result.studentId, termKey: result.termKey }, "Result timestamp is invalid.");
  }
  const resolvedNotifications = snapshot.notifications.map((notification) => {
    const owners = studentsById.get(notification.studentId) || [];
    const ownerId = owners.length === 1 ? owners[0] : notification.teacherId;
    const owner = snapshot.teachers.find((row) => row.id === ownerId);
    const classOwnerId = typeof ownerId === "string" && ownerId.startsWith("class:") ? ownerId.slice(6) : null;
    return { ...notification, resolvedClassId: notification.classId || classOwnerId || (owner?.className ? `legacy:${normalizedClassName(owner.className)}` : null), resolvedGuardianEmail: notification.guardianEmail || notification.email || notification.parentEmail };
  });
  for (const notification of resolvedNotifications) {
    if (![notification.resolvedClassId, notification.studentId, notification.termKey, notification.resultRevision, notification.resolvedGuardianEmail].every((value) => value !== undefined && value !== null && value !== "")) add("AMBIGUOUS_NOTIFICATION_OWNER", "resultNotification", notification.id, [], { pathKinds: ["resultNotification"], notificationId: notification.id, missingTuple: true }, "Notification lacks a resolvable canonical ownership tuple.");
    if (notification.status === "sending") add("LEGACY_NOTIFICATION_UNCERTAIN", "resultNotification", notification.id, [], { pathKinds: ["resultNotification"], notificationId: notification.id, status: notification.status }, "Notification delivery is uncertain.");
    if ((studentsById.get(notification.studentId) || []).length !== 1) add("AMBIGUOUS_NOTIFICATION_OWNER", "resultNotification", notification.id, [], { pathKinds: ["resultNotification", "student"], notificationId: notification.id, studentId: notification.studentId }, "Notification owner is not uniquely resolvable.");
  }
  const notificationGroups = new Map();
  for (const notification of resolvedNotifications) {
    const tuple = [notification.resolvedClassId, notification.studentId, notification.termKey, notification.resultRevision, String(notification.resolvedGuardianEmail || "").toLowerCase()].join("|");
    const rows = notificationGroups.get(tuple) || [];
    rows.push(notification);
    notificationGroups.set(tuple, rows);
  }
  for (const [tuple, rows] of notificationGroups) if (rows.length > 1 && rows.some((row) => row.status === "sending")) add("LEGACY_NOTIFICATION_UNCERTAIN", "resultNotification", tuple, [], { pathKinds: ["resultNotification"], tupleHash: digest(tuple), statuses: rows.map((row) => row.status).sort() }, "Duplicate canonical notification group contains uncertain delivery.");
  for (const teacher of snapshot.teachers.filter((row) => row.assignedClassId || row.assignmentVersion)) {
    const classRecord = classesById.get(teacher.assignedClassId);
    if (!teacher.assignedClassId || !classRecord || classRecord.currentTeacherId !== teacher.id) add("PARTIALLY_MIGRATED_ASSIGNMENT", "class", teacher.assignedClassId || teacher.id, [teacher.id], { pathKinds: ["teacher", "class"], teacherId: teacher.id, assignedClassId: teacher.assignedClassId || null }, "Teacher and class-owned records are incomplete or disagree.");
    else if (!Number.isInteger(teacher.assignmentVersion) || teacher.assignmentVersion !== classRecord.assignmentVersion) add("ASSIGNMENT_VERSION_MISMATCH", "class", classRecord.id, [teacher.id], { pathKinds: ["teacher", "class"], teacherVersion: teacher.assignmentVersion, classVersion: classRecord.assignmentVersion }, "Teacher and class assignment versions disagree.");
  }
  for (const classRecord of snapshot.classes) {
    const teacher = snapshot.teachers.find((row) => row.id === classRecord.currentTeacherId);
    const reservation = snapshot.reservations.find((row) => row.classId === classRecord.id || ((row.currentTeacherId ?? row.teacherId) === classRecord.currentTeacherId && (!classRecord.className || normalizedClassName(String(row.className || "")) === normalizedClassName(classRecord.className))));
    const lifecycleValid = ["active", "vacant", "archived"].includes(classRecord.lifecycleState) && (classRecord.lifecycleState === "active" ? Boolean(classRecord.currentTeacherId) : !classRecord.currentTeacherId);
    const relationshipValid = classRecord.lifecycleState === "active"
      ? Boolean(teacher && teacher.assignedClassId === classRecord.id && reservation)
      : Boolean(!teacher && reservation && reservation.currentTeacherId == null && reservation.classId === classRecord.id && reservation.state === classRecord.lifecycleState);
    if (!relationshipValid || !["legacy", "copying", "verifying", "ready", "blocked"].includes(classRecord.migrationState) || !["legacy", "class"].includes(classRecord.authoritativeSource) || !lifecycleValid) add("PARTIALLY_MIGRATED_ASSIGNMENT", "class", classRecord.id, classRecord.currentTeacherId ? [classRecord.currentTeacherId] : [], { pathKinds: ["class", "teacher", "reservation"], classId: classRecord.id, currentTeacherId: classRecord.currentTeacherId || null, migrationState: classRecord.migrationState || null, lifecycleState: classRecord.lifecycleState || null, authoritativeSource: classRecord.authoritativeSource || null }, "Class-owned record lacks a consistent teacher, reservation, lifecycle state, or authoritative source.");
    else if (teacher) {
      const versionMismatch = !Number.isInteger(classRecord.assignmentVersion)
        || teacher.assignmentVersion !== classRecord.assignmentVersion
        || (() => {
          const targetFields = ["classId", "currentTeacherId", "assignmentVersion", "state", "normalizedClassName"];
          const targetShaped = targetFields.some((field) => reservation[field] !== undefined);
          if (!targetShaped) return false;
          return targetFields.some((field) => reservation[field] === undefined)
            || reservation.classId !== classRecord.id
            || reservation.currentTeacherId !== teacher.id
            || reservation.assignmentVersion !== classRecord.assignmentVersion
            || reservation.state !== classRecord.lifecycleState
            || reservation.normalizedClassName !== normalizedClassName(classRecord.className);
        })();
      if (versionMismatch) add("ASSIGNMENT_VERSION_MISMATCH", "class", classRecord.id, [teacher.id], { pathKinds: ["class", "teacher", "reservation"], classVersion: classRecord.assignmentVersion, teacherVersion: teacher.assignmentVersion, reservationVersion: reservation.assignmentVersion ?? null }, "Class, teacher and reservation assignment state or versions disagree.");
    }
    else if (reservation && (reservation.assignmentVersion !== classRecord.assignmentVersion || reservation.normalizedClassName !== normalizedClassName(classRecord.className))) add("ASSIGNMENT_VERSION_MISMATCH", "class", classRecord.id, [], { pathKinds: ["class", "reservation"], classVersion: classRecord.assignmentVersion, reservationVersion: reservation.assignmentVersion ?? null }, "Vacant or archived class reservation does not match its class record.");
  }
  for (const subject of snapshot.classSubjects) {
    const classRecord = classesById.get(subject.classId);
    if (!classRecord) { add("ORPHAN_SUBJECTS", "subject", subject.id, [], { pathKinds: ["classSubject"], classId: subject.classId, termKey: subject.termKey }, "Class-owned subject record points to a missing class."); continue; }
    const termMatch = typeof subject.termKey === "string" ? validTerm.exec(subject.termKey) : null;
    const relatedTeacher = classRecord.currentTeacherId ? [classRecord.currentTeacherId] : [];
    if (!termMatch || Number(termMatch[2]) !== Number(termMatch[1]) + 1) add("INVALID_TERM_KEY", "subject", `${subject.classId}:${subject.termKey}`, relatedTeacher, { pathKinds: ["classSubject"], classId: subject.classId, termKey: subject.termKey }, "Class-owned subject term key is invalid.");
    if (!Array.isArray(subject.list) || subject.list.some((value) => typeof value !== "string" || !value.trim() || value.length > 100)) add("INVALID_SUBJECT_LIST", "subject", `${subject.classId}:${subject.termKey}`, relatedTeacher, { pathKinds: ["classSubject"], classId: subject.classId, termKey: subject.termKey }, "Class-owned subject list is malformed.");
    else {
      const names = subject.list.map((value) => value.trim().toLowerCase());
      if (new Set(names).size !== names.length) add("DUPLICATE_SUBJECT_NAME", "subject", `${subject.classId}:${subject.termKey}`, relatedTeacher, { pathKinds: ["classSubject"], classId: subject.classId, termKey: subject.termKey }, "Class-owned subject list contains duplicates.");
      if (subject.list.length > 50) add("SUBJECT_COUNT_EXCEEDED", "subject", `${subject.classId}:${subject.termKey}`, relatedTeacher, { pathKinds: ["classSubject"], classId: subject.classId, termKey: subject.termKey }, "Class-owned subject list exceeds 50 entries.");
    }
    if (classRecord.authoritativeSource !== "class" || subject.assignmentVersion !== classRecord.assignmentVersion) add("ASSIGNMENT_VERSION_MISMATCH", "subject", `${subject.classId}:${subject.termKey}`, classRecord.currentTeacherId ? [classRecord.currentTeacherId] : [], { pathKinds: ["classSubject", "class"], subjectVersion: subject.assignmentVersion ?? null, classVersion: classRecord.assignmentVersion, authoritativeSource: classRecord.authoritativeSource }, "Class-owned subject source or assignment version is inconsistent.");
  }
  for (const orphanSubject of snapshot.orphanedSubjects || []) add("ORPHAN_SUBJECTS", "subject", orphanSubject.id, orphanSubject.teacherId ? [orphanSubject.teacherId] : [], { pathKinds: ["subject"], teacherId: orphanSubject.teacherId || null, termKey: orphanSubject.termKey }, "Subject record belongs to a missing teacher.");

  issues.sort((left, right) => left.code.localeCompare(right.code) || left.fingerprint.localeCompare(right.fingerprint));
  const blocking = issues.filter((row) => row.severity === "blocking");
  const globalBlock = blocking.some((row) => row.entityType === "configuration"
    || ["result", "resultNotification"].includes(row.entityType) && row.relatedIds.length === 0
    || row.code === "ORPHAN_ROSTER" && row.relatedIds.length === 0
    || row.code === "NORMALIZED_CLASS_COLLISION"
    || ["MISSING_CLASS_NAME", "INVALID_CLASS_NAME", "INVALID_TERM_KEY", "INVALID_SUBJECT_LIST", "DUPLICATE_SUBJECT_NAME", "SUBJECT_COUNT_EXCEEDED"].includes(row.code) && row.relatedIds.length === 0);
  const blockedTeachers = globalBlock ? snapshot.teachers.length : snapshot.teachers.filter((teacher) => blocking.some((row) => row.entityId === publicId("teacher", teacher.id) || row.relatedIds.includes(publicId("related", teacher.id)))).length;
  const report = {
    schemaVersion: 1, reportKind: "class-assignment-readiness", scopeComplete: true,
    runId: base.runId, generatedAt: base.generatedAt, source: base.source,
    summary: {
      teachers: snapshot.teachers.length, projectedClasses: new Set(snapshot.teachers.map((row) => typeof row.className === "string" ? normalizedClassName(row.className) : "").filter(Boolean)).size,
      legacyStudents: [...studentsById.values()].reduce((sum, owners) => sum + owners.length, 0), projectedStudents: studentsById.size, archivedStudents: Array.isArray(snapshot.orphanedStudents) ? snapshot.orphanedStudents.length : (snapshot.archivedStudents || 0),
      legacySubjects: snapshot.teachers.reduce((sum, row) => sum + (Array.isArray(row.subjects) ? row.subjects.length : 0), 0), projectedSubjects: snapshot.teachers.reduce((sum, row) => sum + (Array.isArray(row.subjects) ? row.subjects.length : 0), 0),
      reservations: snapshot.reservations.length, results: snapshot.results.length, archivedResults: snapshot.results.filter((row) => row.archived === true).length,
      readyAssignments: Math.max(0, snapshot.teachers.length - blockedTeachers), blockedAssignments: blockedTeachers,
      blockingIssues: blocking.length, warnings: issues.length - blocking.length,
    }, issues: issues.slice(0, ISSUE_LIMIT), issueCount: issues.length, issuesTruncated: issues.length > ISSUE_LIMIT,
  };
  report.fingerprint = digest(JSON.stringify(stable({ source: report.source, summary: report.summary, issues })));
  Object.defineProperty(report, "_allIssues", { value: issues, enumerable: false });
  return report;
}

function analyzeSnapshot(snapshot) {
  return snapshot?.metadata?.scope === "full" ? analyzeFullSnapshot(snapshot) : analyzeReservationSnapshot(snapshot);
}

function buildRepairPlan(snapshot, report) {
  const planningIssues = report._allIssues || report.issues;
  const byFingerprint = new Map(planningIssues.map((row) => [row.fingerprint, row]));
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
    const hasOtherBlockingIssue = planningIssues.some((row) => row.severity === "blocking"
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
      applyAllowed: true,
    });
  }
  for (const teacherId of snapshot.removedTeacherIds || []) {
    const reservation = snapshot.reservations.find((row) => (row.currentTeacherId ?? row.teacherId) === teacherId);
    const matchingIssue = planningIssues.find((row) => row.code === "REMOVED_TEACHER_ASSIGNED" && row.relatedIds.includes(publicId("related", teacherId)));
    if (reservation && matchingIssue) repairs.push({ issueFingerprint: matchingIssue.fingerprint, repairKind: "DETACH_REMOVED_TEACHER", teacherId, destinationKey: reservation.id, applyAllowed: false });
  }
  for (const collision of planningIssues.filter((row) => row.code === "NORMALIZED_CLASS_COLLISION")) repairs.push({ issueFingerprint: collision.fingerprint, repairKind: "RESOLVE_EXPLICIT_COLLISION", applyAllowed: false, requiresAdministratorResolution: true });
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
  const expectedApplyRepairs = buildRepairPlan(snapshot, report).repairs.filter((row) => row.applyAllowed === true);
  const suppliedApplyRepairs = plan.repairs.filter((row) => row.applyAllowed === true);
  if (JSON.stringify(stable(suppliedApplyRepairs)) !== JSON.stringify(stable(expectedApplyRepairs))) throw new Error("Repair apply subset does not match the approved evidence.");

  const next = structuredClone(snapshot);
  for (const repair of expectedApplyRepairs) {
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
