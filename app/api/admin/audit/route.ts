import { adminDb } from "@/lib/firebaseAdmin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit";
import { verifyAdminSession } from "@/lib/verifyAdminSession";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  if (!await checkRateLimit(`admin-audit:${ip}`, 30, 60 * 1000)) {
    const { error, status } = rateLimitResponse();
    return NextResponse.json({ error }, { status });
  }

  if (!(await verifyAdminSession(req))) {
    return NextResponse.json({ error: "Unauthorised." }, { status: 401 });
  }
  try {
    const url = new URL(req.url);
    const cursor = url.searchParams.get("cursor");

    let query = adminDb.collection("auditLog").orderBy("timestamp", "desc").limit(20);
    if (cursor) query = query.startAfter(cursor);

    const snap = await query.get();
    const entries = snap.docs.map((d) => ({ id: d.id, ...(d.data() as { timestamp: string }) }));
    const nextCursor = entries.length === 20 ? entries[entries.length - 1].timestamp : null;

    return NextResponse.json({ entries, nextCursor });
  } catch {
    return NextResponse.json({ error: "Failed to load audit log." }, { status: 500 });
  }
}

/** Audit writes are internal to the corresponding database mutation. */
export async function POST(req: NextRequest) {
  // Audit entries are created atomically by the operation that changed the data.
  // A browser must never be able to invent an actor or claim a mutation occurred.
  void req;
  return NextResponse.json({ error: "Audit entries are server-managed." }, { status: 405 });
}
