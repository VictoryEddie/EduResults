import { adminDb } from "./firebaseAdmin";
import { classKey, RequestError } from "./policies";

// Every admission/class-change path uses the same reservation in a transaction.
// Scanning existing classes also protects pre-reservation legacy records.
export async function reserveClass(tx: FirebaseFirestore.Transaction, teacherId: string, className: string) {
  const ref = adminDb.collection("classAssignments").doc(classKey(className));
  const teacherRef = adminDb.collection("teachers").doc(teacherId);
  const [reservation, teachers, previous] = await Promise.all([tx.get(ref), tx.get(adminDb.collection("teachers")), tx.get(teacherRef)]);
  if ((reservation.exists && reservation.data()!.teacherId !== teacherId) || teachers.docs.some(t => t.id !== teacherId && t.data().className?.trim().toLowerCase() === className.toLowerCase())) throw new RequestError("Class name already assigned.", 409);
  const oldClass = previous.data()?.className;
  const oldRef = oldClass && classKey(oldClass) !== classKey(className) ? adminDb.collection("classAssignments").doc(classKey(oldClass)) : null;
  const old = oldRef ? await tx.get(oldRef) : null;
  return () => {
    if (oldRef && old?.data()?.teacherId === teacherId) tx.delete(oldRef);
    tx.set(ref, { teacherId, className });
  };
}
