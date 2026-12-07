import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { documentId, RequestError } from "@/lib/policies";
import { verifyAdminSession } from "@/lib/verifyAdminSession";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const session = await verifyAdminSession(req);
    if (!session) throw new RequestError("Unauthorised.", 401);
    if (session.isDemo) throw new RequestError("Demo accounts cannot reassign students.", 403);
    const body = await req.json();
    const studentId = documentId(body.studentId), teacherId = documentId(body.teacherId);
    const orphanRef = adminDb.collection("orphanedStudents").doc(studentId);
    const teacherRef = adminDb.collection("teachers").doc(teacherId);
    await adminDb.runTransaction(async tx => {
      const [orphan, teacher, existing, results] = await Promise.all([
        tx.get(orphanRef), tx.get(teacherRef), tx.get(teacherRef.collection("students").doc(studentId)),
        tx.get(adminDb.collection("results").doc(studentId).collection("terms")),
      ]);
      if (!orphan.exists && teacher.exists && existing.data()?.reassignedAt) return;
      if (!orphan.exists || !teacher.exists) throw new RequestError("Student or teacher not found.", 404);
      if (existing.exists) throw new RequestError("Student is already in the target class.", 409);
      const data = orphan.data()!, timestamp = new Date().toISOString();
      tx.create(teacherRef.collection("students").doc(studentId), { name: data.name || [data.firstName, data.lastName].filter(Boolean).join(" "),
        parentEmail: data.parentEmail.trim().toLowerCase(), createdAt: data.createdAt || timestamp, reassignedAt: timestamp, previousTeacher: data.originalTeacherName || "",
      });
      // Preserve author/class history while moving access ownership to the current teacher.
      results.docs.forEach(r => tx.update(r.ref, { ownerTeacherId: teacherId, teacherName: r.data().teacherName || data.originalTeacherName || "", className: r.data().className || data.originalClassName || "" }));
      tx.delete(orphanRef);
      tx.create(adminDb.collection("auditLog").doc(), { action: "student_reassigned", actorEmail: session.adminEmail, studentId,
        studentName: data.name || "", newTeacherId: teacherId, newTeacherName: teacher.data()!.name, newClassName: teacher.data()!.className, timestamp,
      });
    });
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
