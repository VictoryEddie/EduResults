import { adminDb } from "@/lib/firebaseAdmin";
import crypto from "crypto";
import { NextRequest } from "next/server";
import { isDemoAdmin } from "./policies";

/**
 * Verifies the admin session token from cookies against Firestore.
 * Returns the session data if valid, null otherwise.
 */
export async function verifyAdminSession(reqOrToken: NextRequest | string) {
  const token = typeof reqOrToken === "string" ? reqOrToken : reqOrToken.cookies.get("admin-token")?.value;
  if (!token) return null;

  const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

  try {
    const sessionDoc = await adminDb.collection("adminSessions").doc(hashedToken).get();
    if (!sessionDoc.exists) return null;

    const data = sessionDoc.data();
    if (!data) return null;

    /* Check if expired */
    const now = new Date();
    const expiresAt = new Date(data.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || now >= expiresAt) {
      /* Cleanup expired session asynchronously (fire-and-forget) */
      adminDb.collection("adminSessions").doc(hashedToken).delete().catch(() => {});
      return null;
    }

    const isDemo = Boolean(data.isDemo || isDemoAdmin(data.adminEmail));
    if (isDemo && process.env.ENABLE_DEMO_LOGIN !== "true") return null;
    if (typeof data.adminEmail !== "string") return null;
    return { ...data, adminEmail: data.adminEmail, isDemo };
  } catch (error) {
    console.error("Admin verification error:", error);
    return null;
  }
}
