import { createHash, randomUUID } from "crypto";
import { adminAuth, adminDb } from "./firebaseAdmin";
import { classKey, documentId, emailField, isDemoEmail, PortalRole, RequestError, textField } from "./policies";
import { reserveClass } from "./teacherClasses";

interface AccountInput { firstName?: unknown; lastName?: unknown; email?: unknown; password?: unknown; className?: unknown; }
function errorCode(error: unknown) { return (error as { code?: string })?.code; }

export async function createManagedAccount(role: PortalRole, input: AccountInput, actorEmail: string) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new RequestError("Invalid account details.");
  const email = emailField(input.email);
  if (isDemoEmail(email)) throw new RequestError("Demo accounts must be provisioned separately.", 403);
  const name = `${textField(input.firstName, "First name", 80)} ${textField(input.lastName, "Last name", 80)}`;
  const className = role === "teacher" ? textField(input.className, "Class name", 100) : "";
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128) throw new RequestError("Password must be 8–128 characters.");
  // Persist a random identity before Auth creation so retries resume the same
  // operation. A removed account receives a new UID, never an old identity's UID.
  const operationRef = adminDb.collection("accountProvisioning").doc(createHash("sha256").update(`${role}:${email}`).digest("hex"));
  const uid = await adminDb.runTransaction(async tx => {
    const operation = await tx.get(operationRef);
    if (operation.exists) {
      const removed = await tx.get(adminDb.collection("removedAccounts").doc(operation.data()!.uid));
      if (removed.data()?.authCleanupPending) throw new RequestError("Account removal is still completing. Retry removal before recreating this account.", 409);
      if (!removed.exists) return operation.data()!.uid as string;
    }
    const nextUid = `managed_${randomUUID()}`;
    tx.set(operationRef, { uid: nextUid, email, role });
    return nextUid;
  });
  const ref = adminDb.collection(role === "teacher" ? "teachers" : "parents").doc(uid);
  let resumed = false;
  try { await adminAuth.createUser({ uid, email, password: input.password, displayName: name }); }
  catch (error) {
    if (!["auth/uid-already-exists", "auth/email-already-exists"].includes(errorCode(error) || "")) throw error;
    resumed = true;
    const user = await adminAuth.getUser(uid).catch(() => null);
    if (!user || user.email?.toLowerCase() !== email || user.disabled) throw new RequestError("Email already belongs to another account.", 409);
  }
  await adminDb.runTransaction(async tx => {
    const [existing, removed] = await Promise.all([tx.get(ref), tx.get(adminDb.collection("removedAccounts").doc(uid))]);
    if (removed.data()?.authCleanupPending) throw new RequestError("Account removal is still completing. Retry removal before recreating this account.", 409);
    if (existing.exists) {
      if (existing.data()!.email !== email || existing.data()!.name !== name || (role === "teacher" && existing.data()!.className !== className)) throw new RequestError("Account already exists with different details.", 409);
      return;
    }
    const commitReservation = role === "teacher" ? await reserveClass(tx, uid, className) : null;
    // All reads happen before writes. Failure leaves an Auth-only account that
    // this same administrator operation can safely resume; it has no data access.
    commitReservation?.();
    tx.create(ref, { name, email, ...(role === "teacher" ? { className } : {}), createdAt: new Date().toISOString() });
    tx.delete(adminDb.collection("removedAccounts").doc(uid));
    tx.create(adminDb.collection("auditLog").doc(), { action: `${role}_created`, actorEmail, [`${role}Id`]: uid, [`${role}Name`]: name, email, ...(role === "teacher" ? { className } : {}), timestamp: new Date().toISOString() });
  });
  return { success: true, uid, resumed };
}

export async function listPendingAccountCleanup(role: PortalRole) {
  const snapshot = await adminDb.collection("removedAccounts").where("role", "==", role).get();
  return snapshot.docs.filter(doc => doc.data().authCleanupPending === true).map(doc => {
    const data = doc.data();
    return { id: doc.id, name: data.name || data.email || "Removed account", email: data.email || "", className: data.className || "",
      studentCount: 0, childCount: 0, authCleanupPending: true };
  });
}

export async function removeManagedAccount(role: PortalRole, input: unknown, actorEmail: string) {
  const uid = documentId(input);
  const ref = adminDb.collection(role === "teacher" ? "teachers" : "parents").doc(uid);
  const removedRef = adminDb.collection("removedAccounts").doc(uid);
  await adminDb.runTransaction(async tx => {
    const [profile, removed] = await Promise.all([tx.get(ref), tx.get(removedRef)]);
    if (!profile.exists) {
      if (removed.exists && removed.data()!.role === role) return;
      throw new RequestError("Account not found.", 404);
    }
    const data = profile.data()!;
    if (isDemoEmail(data.email) || data.isDemo) throw new RequestError("Demo accounts cannot be removed here.", 403);
    const students = role === "teacher" ? await tx.get(ref.collection("students")) : null;
    if (students && students.size > 200) throw new RequestError("Teachers with more than 200 students require a partitioned archival operation.");
    const classRef = role === "teacher" && data.className ? adminDb.collection("classAssignments").doc(classKey(data.className)) : null;
    const assignment = classRef ? await tx.get(classRef) : null;
    const timestamp = new Date().toISOString();
    if (students) {
      for (const student of students.docs) {
        tx.set(adminDb.collection("orphanedStudents").doc(student.id), { ...student.data(), originalTeacherId: uid, originalTeacherName: data.name, originalClassName: data.className, orphanedAt: timestamp });
        tx.delete(student.ref);
      }
      tx.set(adminDb.collection("orphanedTeachers").doc(uid), { ...data, orphanedAt: timestamp });
    }
    if (classRef && assignment?.data()?.teacherId === uid) tx.delete(classRef);
    tx.set(removedRef, { role, name: data.name, email: data.email, ...(role === "teacher" ? { className: data.className || "" } : {}), removedAt: timestamp, authCleanupPending: true });
    tx.delete(ref);
    tx.create(adminDb.collection("auditLog").doc(), { action: `${role}_removed`, actorEmail, targetId: uid, targetName: data.name, targetEmail: data.email, ...(students ? { studentsOrphaned: students.size } : {}), timestamp });
  });
  // Database access is already revoked. Cleanup can be retried without another
  // archive or audit entry; a transient Auth failure is not a failed deletion.
  let authCleanupPending = true;
  try {
    await adminAuth.deleteUser(uid).catch(error => { if (errorCode(error) !== "auth/user-not-found") throw error; });
    await removedRef.update({ authCleanupPending: false });
    authCleanupPending = false;
  } catch (error) { console.error("Account removed; Auth cleanup needs retry:", error); }
  return { success: true, authCleanupPending };
}
