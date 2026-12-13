#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/* Read-only Firebase adapter for the Phase 2 readiness analyzer. */
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

async function readCollection(collection, pageSize = 200) {
  const rows = [];
  let cursor;
  do {
    let query = collection.orderBy("__name__").limit(pageSize);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    rows.push(...page.docs);
    cursor = page.docs.at(-1);
    if (page.size < pageSize) break;
  } while (cursor);
  return rows;
}

async function collectSnapshot({ db, auth, projectId, source, runId = crypto.randomUUID() }) {
  if (!projectId || !["emulator", "staging", "production-read-only"].includes(source)) throw new Error("Explicit projectId and read-only source are required.");
  const [teacherDocs, reservationDocs, classDocs, termDocs, allStudentDocs, allSubjectDocs, notificationDocs, removedDocs, orphanedStudentDocs, configDoc, controlDoc] = await Promise.all([
    readCollection(db.collection("teachers")), readCollection(db.collection("classAssignments")), readCollection(db.collection("classes")),
    readCollection(db.collectionGroup("terms")),
    readCollection(db.collectionGroup("students")),
    readCollection(db.collectionGroup("subjects")),
    readCollection(db.collection("resultNotifications")), readCollection(db.collection("removedAccounts")),
    readCollection(db.collection("orphanedStudents")),
    db.collection("adminConfig").doc("schoolSettings").get(), db.collection("systemState").doc("classAssignmentMigration").get(),
  ]);

  const teachers = await Promise.all(teacherDocs.map(async (doc) => {
    const data = doc.data();
    const [students, subjects, authState] = await Promise.all([
      readCollection(doc.ref.collection("students")), readCollection(doc.ref.collection("subjects")),
      auth.getUser(doc.id).then((user) => ({ exists: true, disabled: user.disabled, emailVerified: user.emailVerified, emailMatchesProfile: user.email?.toLowerCase() === String(data.email || "").toLowerCase() })).catch((error) => error?.code === "auth/user-not-found" ? ({ exists: false }) : Promise.reject(error)),
    ]);
    return {
      id: doc.id, className: data.className, assignedClassId: data.assignedClassId, assignmentVersion: data.assignmentVersion, accountStatus: data.accountStatus, isDemo: data.isDemo === true, auth: authState,
      students: students.map((row) => ({ id: row.id, name: row.data().name || [row.data().firstName, row.data().lastName].filter(Boolean).join(" "), parentEmail: row.data().parentEmail })),
      subjects: subjects.map((row) => ({ termKey: row.id, list: row.data().list })),
    };
  }));

  const results = termDocs.map((termDoc) => {
    const segments = termDoc.ref.path.split("/");
    if (segments.length !== 4 || segments[0] !== "results" || segments[2] !== "terms") throw new Error(`Unexpected terms collection path: ${termDoc.ref.path}`);
    const data = termDoc.data();
    const studentId = termDoc.ref.parent.parent.id;
    return { studentId, termKey: termDoc.id, revision: data.revision, timestamp: data.timestamp, archived: data.archived === true || orphanedStudentDocs.some((row) => row.id === studentId), teacherId: data.teacherId, ownerTeacherId: data.ownerTeacherId };
  });
  const liveTeacherIds = new Set(teacherDocs.map((doc) => doc.id));
  const classStudents = allStudentDocs.flatMap((doc) => {
    const segments = doc.ref.path.split("/");
    if (segments.length !== 4 || segments[2] !== "students" || !["teachers", "classes"].includes(segments[0])) throw new Error(`Unexpected students collection path: ${doc.ref.path}`);
    if (segments[0] !== "classes") return [];
    return [{ id: doc.id, classId: segments[1], name: doc.data().name || [doc.data().firstName, doc.data().lastName].filter(Boolean).join(" "), parentEmail: doc.data().parentEmail }];
  });
  const classSubjects = [];
  const orphanedSubjects = allSubjectDocs.flatMap((doc) => {
    const segments = doc.ref.path.split("/");
    if (segments.length !== 4 || segments[2] !== "subjects" || !["teachers", "classes"].includes(segments[0])) throw new Error(`Unexpected subjects collection path: ${doc.ref.path}`);
    if (segments[0] === "classes") { classSubjects.push({ id: doc.id, classId: segments[1], termKey: doc.id, list: doc.data().list, assignmentVersion: doc.data().assignmentVersion }); return []; }
    return liveTeacherIds.has(segments[1]) ? [] : [{ id: doc.id, teacherId: segments[1], termKey: doc.id }];
  });

  return {
    metadata: { scope: "full", source, projectId, runId },
    control: controlDoc.exists ? controlDoc.data() : {},
    configuration: { timezone: configDoc.exists ? configDoc.data().timeZone : null },
    teachers,
    classes: classDocs.map((doc) => ({ id: doc.id, className: doc.data().className, currentTeacherId: doc.data().currentTeacherId, assignmentVersion: doc.data().assignmentVersion, migrationState: doc.data().migrationState, authoritativeSource: doc.data().authoritativeSource, lifecycleState: doc.data().lifecycleState })),
    classStudents,
    classSubjects,
    reservations: reservationDocs.map((doc) => ({ id: doc.id, teacherId: doc.data().teacherId, currentTeacherId: doc.data().currentTeacherId, classId: doc.data().classId, className: doc.data().className, normalizedClassName: doc.data().normalizedClassName, assignmentVersion: doc.data().assignmentVersion, state: doc.data().state })),
    results,
    notifications: notificationDocs.map((doc) => ({ id: doc.id, classId: doc.data().classId, teacherId: doc.data().teacherId, studentId: doc.data().studentId, termKey: doc.data().termKey, resultRevision: doc.data().resultRevision ?? doc.data().revision, guardianEmail: doc.data().guardianEmail ?? doc.data().parentEmail ?? doc.data().email, email: doc.data().email, status: doc.data().status })),
    removedTeacherIds: removedDocs.filter((doc) => doc.data().role === "teacher" || !doc.data().role).map((doc) => doc.id),
    cleanupPendingTeacherIds: removedDocs.filter((doc) => doc.data().authCleanupPending === true && (doc.data().role === "teacher" || !doc.data().role)).map((doc) => doc.id),
    orphanedStudents: orphanedStudentDocs.map((doc) => ({ id: doc.id, originalTeacherId: doc.data().originalTeacherId || null })),
    orphanedSubjects,
  };
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => index % 2 === 0 ? [...pairs, [value.replace(/^--/, ""), all[index + 1]]] : pairs, []));
  if (!args.project || !args.source || !args.output || process.env.FIREBASE_ADMIN_PROJECT_ID !== args.project) throw new Error("Usage requires --project matching FIREBASE_ADMIN_PROJECT_ID, --source, and --output.");
  if (args.source === "emulator") {
    if (args.project !== "demo-eduresults" || !process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Emulator reads require demo-eduresults and FIRESTORE_EMULATOR_HOST.");
  } else if (args.confirm !== `READ_ONLY:${args.project}`) throw new Error("Non-emulator reads require --confirm READ_ONLY:<project>.");
  const outputPath = path.resolve(args.output);
  const repositoryRoot = path.resolve(__dirname, "..");
  if (outputPath === repositoryRoot || outputPath.startsWith(`${repositoryRoot}${path.sep}`)) throw new Error("Protected snapshots must be written outside the repository.");
  const [{ cert, initializeApp }, { getFirestore }, { getAuth }] = await Promise.all([import("firebase-admin/app"), import("firebase-admin/firestore"), import("firebase-admin/auth")]);
  const app = initializeApp({ credential: cert({ projectId: args.project, clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL, privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n") }) });
  const snapshot = await collectSnapshot({ db: getFirestore(app), auth: getAuth(app), projectId: args.project, source: args.source });
  fs.writeFileSync(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ source: args.source, projectId: args.project, runId: snapshot.metadata.runId, teachers: snapshot.teachers.length, reservations: snapshot.reservations.length, results: snapshot.results.length, notifications: snapshot.notifications.length })}\n`);
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });

module.exports = { collectSnapshot, readCollection };
