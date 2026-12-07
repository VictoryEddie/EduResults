import { createManagedAccount, listPendingAccountCleanup, removeManagedAccount } from "@/lib/accountManagement";
import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { RequestError } from "@/lib/policies";
import { verifyAdminSession } from "@/lib/verifyAdminSession";
import { NextRequest, NextResponse } from "next/server";

async function isAdmin(req: NextRequest) {
  return !!(await verifyAdminSession(req));
}

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req)))
    return NextResponse.json({ error: "Unauthorised." }, { status: 401 });

  try {
    const [snap, pendingCleanup] = await Promise.all([adminDb.collection("teachers").get(), listPendingAccountCleanup("teacher")]);
    const teachers = await Promise.all(
      snap.docs.map(async (doc) => {
        const teacherRef = adminDb.collection("teachers").doc(doc.id);
        const studentsSnap = await teacherRef.collection("students").get();

        return {
          id: doc.id,
          ...doc.data(),
          studentCount: studentsSnap.size,
        };
      }),
    );
    return NextResponse.json({ teachers: [...teachers, ...pendingCleanup] });
  } catch {
    return NextResponse.json(
      { error: "Failed to load teachers." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await verifyAdminSession(req);
    if (!session) throw new RequestError("Unauthorised.", 401);
    if (session.isDemo) throw new RequestError("Demo accounts cannot create records.", 403);
    return NextResponse.json(await createManagedAccount("teacher", await req.json(), session.adminEmail));
  } catch (error) { return apiError(error); }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await verifyAdminSession(req);
    if (!session) throw new RequestError("Unauthorised.", 401);
    if (session.isDemo) throw new RequestError("Demo accounts cannot delete records.", 403);
    const body = await req.json();
    return NextResponse.json(await removeManagedAccount("teacher", body.teacherId, session.adminEmail));
  } catch (error) { return apiError(error); }
}
