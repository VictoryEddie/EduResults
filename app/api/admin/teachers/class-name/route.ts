import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { documentId, RequestError, textField } from "@/lib/policies";
import { reserveClass } from "@/lib/teacherClasses";
import { verifyAdminSession } from "@/lib/verifyAdminSession";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const session = await verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  }

  if (session.isDemo) {
    return NextResponse.json(
      { error: "Demo accounts cannot reassign teacher classes." },
      { status: 403 }
    );
  }

  try {
    const { teacherId, className } = await req.json();
    if (!teacherId || !className) {
      return NextResponse.json({ error: "Teacher ID and class name required." }, { status: 400 });
    }

    documentId(teacherId);
    const name = textField(className, "Class name", 100);
    await adminDb.runTransaction(async tx => {
      const teacherRef = adminDb.collection("teachers").doc(teacherId);
      const teacher = await tx.get(teacherRef);
      if (!teacher.exists) throw new RequestError("Teacher not found.", 404);
      if (teacher.data()!.className === name) return;
      const commitReservation = await reserveClass(tx, teacherId, name);
      commitReservation();
      tx.update(teacherRef, { className: name });
      tx.create(adminDb.collection("auditLog").doc(), { action: "class_name_updated", actorEmail: session.adminEmail, teacherId, teacherName: teacher.data()!.name, newClassName: name, timestamp: new Date().toISOString() });
    });
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
