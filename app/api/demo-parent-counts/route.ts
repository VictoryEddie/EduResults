import { adminDb } from "@/lib/firebaseAdmin";
import { DEMO_ACCOUNTS } from "@/lib/demoAccounts";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const counts: Record<string, number> = {};

    for (const { email } of DEMO_ACCOUNTS.parent) {
      const snap = await adminDb
        .collectionGroup("students")
        .where("parentEmail", "==", email)
        .get();
      counts[email] = snap.size;
    }

    return NextResponse.json({ counts });
  } catch {
    return NextResponse.json({ counts: {} }, { status: 500 });
  }
}
