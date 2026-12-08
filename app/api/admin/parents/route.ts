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
    const [parentsSnap, pendingCleanup] = await Promise.all([adminDb.collection("parents").get(), listPendingAccountCleanup("parent")]);

    const students = await adminDb.collectionGroup("students").get();
    const counts = new Map<string, number>();
    for (const student of students.docs) {
      if (student.ref.parent.parent?.parent.id !== "teachers") continue;
      const email = String(student.data().parentEmail || "").toLowerCase();
      counts.set(email, (counts.get(email) || 0) + 1);
    }
    const parents = [...parentsSnap.docs.map(d => ({ id: d.id, ...d.data(), childCount: counts.get(String(d.data().email).toLowerCase()) || 0 })), ...pendingCleanup];
    return NextResponse.json({ parents });
  } catch {
    return NextResponse.json(
      { error: "Failed to load parents." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await verifyAdminSession(req);
    if (!session) throw new RequestError("Unauthorised.", 401);
    if (session.isDemo) throw new RequestError("Demo accounts cannot create records.", 403);
    return NextResponse.json(await createManagedAccount("parent", await req.json(), session.adminEmail));
  } catch (error) { return apiError(error); }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await verifyAdminSession(req);
    if (!session) throw new RequestError("Unauthorised.", 401);
    if (session.isDemo) throw new RequestError("Demo accounts cannot delete records.", 403);
    const body = await req.json();
    return NextResponse.json(await removeManagedAccount("parent", body.parentId, session.adminEmail));
  } catch (error) { return apiError(error); }
}
