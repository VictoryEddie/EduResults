import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { RequestError } from "@/lib/policies";
import { checkRateLimit, getIP, rateLimitResponse } from "@/lib/rateLimit";
import bcrypt from "bcryptjs";
import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const ip = getIP(req);
  if (!await checkRateLimit(`admin-register:${ip}`, 5, 60 * 60 * 1000)) {
    const { error, status } = rateLimitResponse();
    return NextResponse.json({ error }, { status });
  }

  try {
    const { name, email, accessKey, password } = await req.json();

    if (!name || !email || !accessKey || !password) {
      return NextResponse.json({ error: "All fields are required." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }

    /* Validate the access key against the adminConfig collection */
    const configDoc = await adminDb.collection("adminConfig").doc("credentials").get();
    if (!configDoc.exists) {
      return NextResponse.json({ error: "Admin setup not configured. Contact the system administrator." }, { status: 403 });
    }

    const config = configDoc.data();
    const isKeyValid = await bcrypt.compare(accessKey, config?.accessKey || "");
    if (!isKeyValid) {
      return NextResponse.json({ error: "Invalid access key." }, { status: 401 });
    }

    /* Check if an admin account already exists with this email */
    const normalizedEmail = email.toLowerCase();

    /* Hash the password before storing — salt rounds of 12 is the recommended minimum */
    const hashedPassword = await bcrypt.hash(password, 12);

    const adminRef = adminDb.collection("admins").doc(createHash("sha256").update(normalizedEmail).digest("hex"));
    const existingQuery = adminDb.collection("admins").where("email", "==", normalizedEmail).limit(1);
    await adminDb.runTransaction(async tx => {
      const [reserved, existing] = await Promise.all([tx.get(adminRef), tx.get(existingQuery)]);
      if (reserved.exists || !existing.empty) throw new RequestError("An admin account with this email already exists.", 409);
      const timestamp = new Date().toISOString();
      tx.create(adminRef, { name, email: normalizedEmail, password: hashedPassword, createdAt: timestamp });
      tx.create(adminDb.collection("auditLog").doc(), { action: "admin_registered", name, email: normalizedEmail, ip, timestamp });
    });

    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
