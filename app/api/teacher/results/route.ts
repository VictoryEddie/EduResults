import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { documentId, RequestError } from "@/lib/policies";
import { draftUpdate, termKey } from "@/lib/results";
import { requireTeacher } from "@/lib/verifySession";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const session = await requireTeacher(req);
    const { studentId: input, year, term, scores, remark, promotionStatus } = await req.json();
    const studentId = documentId(input);
    const key = termKey(year, term);
    const draft = draftUpdate(scores, remark);
    if (promotionStatus !== undefined && !["", "Promoted", "Repeated"].includes(promotionStatus)) throw new RequestError("Invalid promotion status.");
    const teacherRef = adminDb.collection("teachers").doc(session.uid);
    const resultRef = adminDb.collection("results").doc(studentId).collection("terms").doc(key);
    await adminDb.runTransaction(async tx => {
      const [teacher, student, existing] = await Promise.all([
        tx.get(teacherRef), tx.get(teacherRef.collection("students").doc(studentId)), tx.get(resultRef),
      ]);
      if (!teacher.exists || !student.exists) throw new RequestError("Student not found in your class.", 403);
      const timestamp = new Date().toISOString();
      tx.set(resultRef, {
        ...draft, teacherId: existing.data()?.teacherId || session.uid, ownerTeacherId: session.uid,
        teacherName: existing.data()?.teacherName || teacher.data()!.name,
        parentEmail: student.data()!.parentEmail, className: existing.data()?.className || teacher.data()!.className,
        year, term, promotionStatus: term === "Third Term" ? (promotionStatus ?? existing.data()?.promotionStatus ?? "") : "",
        revision: (existing.data()?.revision || 0) + 1, updatedAt: timestamp,
      }, { merge: true });
      tx.create(adminDb.collection("auditLog").doc(), { action: "result_saved", actorId: session.uid, teacherId: session.uid, studentId, term, year, timestamp });
    });
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
