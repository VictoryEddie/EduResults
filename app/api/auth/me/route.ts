import { adminDb } from "@/lib/firebaseAdmin";
import { verifySession } from "@/lib/verifySession";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const session = await verifySession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const profile = (await adminDb.collection(session.role === "teacher" ? "teachers" : "parents").doc(session.uid).get()).data();
  if (!profile) return NextResponse.json({ error: "Profile not found." }, { status: 401 });
  return NextResponse.json({ uid: session.uid, email: session.email, name: profile.name, role: session.role, className: profile.className, isDemo: session.isDemo });
}
