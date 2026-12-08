import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { NextRequest } from "next/server";
import { canUsePortal, isDemoEmail, PortalRole, RequestError } from "./policies";

/**
 * Verifies the session cookie from the request.
 * Returns the decoded token if valid, null otherwise.
 */
export async function verifySession(reqOrToken: NextRequest | string, role?: PortalRole) {
  let token: string | undefined;

  if (typeof reqOrToken === "string") {
    token = reqOrToken;
  } else if (role) {
    token = reqOrToken.cookies.get(`${role}-token`)?.value;
  } else {
    const teacherCookie = reqOrToken.cookies.get("teacher-token")?.value;
    const parentCookie = reqOrToken.cookies.get("parent-token")?.value;
    if (teacherCookie && parentCookie) return null;
    token = teacherCookie || parentCookie;
    role = teacherCookie ? "teacher" : "parent";
  }

  if (!token || !role) return null;

  try {
    const decoded = await adminAuth.verifySessionCookie(token, true);
    const profile = await adminDb.collection(role === "teacher" ? "teachers" : "parents").doc(decoded.uid).get();
    if (!profile.exists || !canUsePortal(decoded, role, profile.data()!, process.env.ENABLE_DEMO_LOGIN === "true")) return null;
    return { ...decoded, role, isDemo: Boolean(decoded.demo || profile.data()!.isDemo || isDemoEmail(decoded.email)) };
  } catch {
    return null;
  }
}

export async function requireTeacher(req: NextRequest, write = true) {
  const session = await verifySession(req, "teacher");
  if (!session) throw new RequestError("A verified teacher session is required.", 401);
  if (write && session.isDemo) throw new RequestError("Demo accounts cannot modify records.", 403);
  return session;
}
