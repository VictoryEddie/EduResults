import { adminDb } from "./firebaseAdmin";
import { sendMail } from "./mailer";
import { escapeHtml } from "./policies";

// A durable queue separates publication from SMTP failures. Claiming a job stops
// simultaneous requests from delivering the same notification.
export async function deliverResultNotifications(ids: string[]) {
  const notifiedEmails = new Set<string>();
  const failedEmails = new Set<string>();
  const configured = Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
  if (!configured) return { notifiedEmails: [], failedEmails: [], mailerConfigured: false };
  const claimed: { ref: FirebaseFirestore.DocumentReference; data: FirebaseFirestore.DocumentData }[] = [];
  for (const id of new Set(ids)) {
    const ref = adminDb.collection("resultNotifications").doc(id);
    const data = await adminDb.runTransaction(async tx => {
      const job = await tx.get(ref);
      if (!job.exists) return null;
      const d = job.data()!;
      const [student, result] = await Promise.all([
        tx.get(adminDb.collection("teachers").doc(d.teacherId).collection("students").doc(d.studentId)),
        tx.get(adminDb.collection("results").doc(d.studentId).collection("terms").doc(d.termKey)),
      ]);
      if (!student.exists || student.data()!.parentEmail !== d.email || result.data()?.published !== true || (result.data()?.revision || 0) !== d.revision) {
        tx.update(ref, { status: "cancelled" });
        return null;
      }
      if (d.status === "sent" || d.status === "cancelled" || (d.status === "sending" && Date.parse(d.claimedAt) > Date.now() - 5 * 60000)) return null;
      tx.update(ref, { status: "sending", claimedAt: new Date().toISOString() });
      return d;
    });
    if (data) claimed.push({ ref, data });
  }
  const groups = new Map<string, typeof claimed>();
  for (const job of claimed) groups.set(job.data.email, [...(groups.get(job.data.email) || []), job]);
  for (const [email, jobs] of groups) {
    try {
      const first = jobs[0].data;
      const url = new URL("/parent/login", process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").href;
      await sendMail({ to: email, fromName: first.schoolName, subject: `${first.term} ${first.year} results are ready`,
        html: `<p>Dear Parent/Guardian,</p><p>The ${escapeHtml(first.term)} ${escapeHtml(first.year)} results for <strong>${jobs.map(j => escapeHtml(j.data.studentName)).join(", ")}</strong> have been published.</p><p><a href="${escapeHtml(url)}">View results at ${escapeHtml(first.schoolName)}</a></p>`,
      });
      notifiedEmails.add(email);
      const batch = adminDb.batch();
      jobs.forEach(j => batch.update(j.ref, { status: "sent", sentAt: new Date().toISOString() }));
      await batch.commit();
    } catch (error) {
      failedEmails.add(email);
      console.error("Result notification delivery failed:", error);
      const batch = adminDb.batch();
      jobs.forEach(j => batch.update(j.ref, { status: "failed" }));
      await batch.commit().catch(() => {});
    }
  }
  return { notifiedEmails: [...notifiedEmails], failedEmails: [...failedEmails], mailerConfigured: true };
}
