import { apiError } from "@/lib/apiErrors";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { emailField, isDemoEmail, RequestError, textField } from "@/lib/policies";
import { checkRateLimit, getIP } from "@/lib/rateLimit";
import { reserveClass } from "@/lib/teacherClasses";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    if (!await checkRateLimit(`create-profile:${getIP(req)}`, 10, 3600000)) throw new RequestError("Too many requests.", 429);
    const { idToken, role, profileData, accessKey } = await req.json();
    if (typeof idToken !== "string" || !["teacher", "parent"].includes(role) || !profileData) throw new RequestError("Invalid request.");
    const identity = await adminAuth.verifyIdToken(idToken, true).catch(() => { throw new RequestError("Invalid authentication token.", 401); });
    const email = emailField(identity.email);
    if (identity.demo || isDemoEmail(email)) throw new RequestError("Demo profiles cannot be registered here.", 403);
    const name = textField(profileData.name, "Name");
    const profileRef = adminDb.collection(role === "teacher" ? "teachers" : "parents").doc(identity.uid);
    const className = role === "teacher" ? textField(profileData.className, "Class name", 100) : "";
    await adminDb.runTransaction(async tx => {
      const [existing, removed] = await Promise.all([tx.get(profileRef), tx.get(adminDb.collection("removedAccounts").doc(identity.uid))]);
      if (removed.exists) throw new RequestError("This account was removed. Contact the school administrator.", 403);
      if (existing.exists) {
        if (existing.data()!.email?.trim().toLowerCase() !== email) throw new RequestError("Profile identity mismatch.", 403);
        return; // A retry must not overwrite a completed profile or consume another key.
      }
      if (role === "teacher") {
        if (typeof accessKey !== "string" || !/^\d{6}$/.test(accessKey)) throw new RequestError("A valid teacher access key is required.", 403);
        const keyRef = adminDb.collection("accessKeys").doc(accessKey);
        const key = await tx.get(keyRef);
        const commitReservation = await reserveClass(tx, identity.uid, className);
        if (!key.exists || key.data()!.used === true) throw new RequestError("Access key is invalid or already used.", 403);
        tx.update(keyRef, { used: true, usedBy: identity.uid });
        commitReservation();
      } else {
        const linked = await tx.get(adminDb.collectionGroup("students").where("parentEmail", "==", email).limit(1));
        if (linked.empty) throw new RequestError("This email is not linked to a student.", 403);
      }
      tx.create(profileRef, { name, email, ...(role === "teacher" ? { className } : {}), createdAt: new Date().toISOString() });
      tx.create(adminDb.collection("auditLog").doc(), { action: `${role}_registered`, actorId: identity.uid, email, timestamp: new Date().toISOString() });
    });
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
