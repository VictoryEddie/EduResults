import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { DEMO_EMAILS } from "@/lib/policies";
import { checkRateLimit, getIP, rateLimitResponse } from "@/lib/rateLimit";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const ip = getIP(req);
  if (!(await checkRateLimit(`demo-login:${ip}`, 20, 60 * 60 * 1000))) {
    const { error, status } = rateLimitResponse();
    return NextResponse.json({ error }, { status });
  }

  if (process.env.ENABLE_DEMO_LOGIN !== "true") {
    return NextResponse.json(
      { error: "Demo login is disabled in this environment." },
      { status: 403 },
    );
  }

  try {
    const { role, email } = await req.json();

    if (role !== "teacher" && role !== "parent") {
      return NextResponse.json({ error: "Invalid role for this endpoint." }, { status: 400 });
    }

    if (typeof email !== "string" || !DEMO_EMAILS[role as keyof typeof DEMO_EMAILS].some(e => e === email.trim().toLowerCase())) {
      return NextResponse.json(
        { error: "Demo account not permitted." },
        { status: 403 },
      );
    }

    // Look up the user in Firebase Auth
    const userRecord = await adminAuth.getUserByEmail(email.trim().toLowerCase());
    const profile = await adminDb.collection(role === "teacher" ? "teachers" : "parents").doc(userRecord.uid).get();
    if (userRecord.disabled || !profile.exists || profile.data()!.email?.toLowerCase() !== email.trim().toLowerCase()) {
      return NextResponse.json({ error: "Demo account not configured." }, { status: 403 });
    }

    // Create a custom token that the client can use to sign in
    const customToken = await adminAuth.createCustomToken(userRecord.uid, { demo: true });

    return NextResponse.json({ customToken });
  } catch (error: unknown) {
    console.error("Demo login error:", error);
    return NextResponse.json(
      { error: "Failed to authenticate demo user. Ensure the demo account exists." },
      { status: 500 },
    );
  }
}
