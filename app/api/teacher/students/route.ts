import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { documentId, emailField, RequestError, textField } from "@/lib/policies";
import { requireTeacher } from "@/lib/verifySession";
import { NextRequest, NextResponse } from "next/server";

async function mutate(req: NextRequest, action: "create" | "update" | "archive") {
  try {
    const session = await requireTeacher(req);
    const body = await req.json();
    const teacherRef = adminDb.collection("teachers").doc(session.uid);
    const studentRef = action === "create" ? teacherRef.collection("students").doc() : teacherRef.collection("students").doc(documentId(body.studentId));
    const name = action !== "archive" ? textField(body.name, "Student name") : "";
    const parentEmail = action !== "archive" ? emailField(body.parentEmail) : "";
    await adminDb.runTransaction(async tx => {
      const [teacher, student] = await Promise.all([tx.get(teacherRef), tx.get(studentRef)]);
      if (!teacher.exists) throw new RequestError("Teacher not found.", 403);
      if (action !== "create" && !student.exists) throw new RequestError("Student not found in your class.", 404);
      const old = student.data();
      const timestamp = new Date().toISOString();
      if (action === "archive") {
        tx.create(adminDb.collection("orphanedStudents").doc(studentRef.id), {
          ...old, originalTeacherId: session.uid, originalTeacherName: teacher.data()!.name,
          originalClassName: teacher.data()!.className, orphanedAt: timestamp, archivedByTeacher: true,
        });
        tx.delete(studentRef);
      } else if (action === "create") {
        tx.create(studentRef, { name, parentEmail, createdAt: timestamp });
      } else {
        tx.update(studentRef, { name, parentEmail });
      }
      const common = { actorId: session.uid, teacherId: session.uid, teacherName: teacher.data()!.name, className: teacher.data()!.className, studentId: studentRef.id, timestamp };
      if (action === "create" || action === "archive") tx.create(adminDb.collection("auditLog").doc(), { ...common, action: action === "create" ? "student_created" : "student_removed", studentName: old?.name || name });
      else {
        if (name !== old!.name) tx.create(adminDb.collection("auditLog").doc(), { ...common, action: "student_name_updated", oldName: old!.name || "", newName: name });
        if (parentEmail !== old!.parentEmail) tx.create(adminDb.collection("auditLog").doc(), { ...common, action: "student_email_updated", studentName: name, oldEmail: old!.parentEmail, newEmail: parentEmail });
      }
    });
    return NextResponse.json({ success: true, studentId: studentRef.id });
  } catch (error) { return apiError(error); }
}

export async function POST(req: NextRequest) { return mutate(req, "create"); }
export async function PATCH(req: NextRequest) { return mutate(req, "update"); }
export async function DELETE(req: NextRequest) { return mutate(req, "archive"); }
