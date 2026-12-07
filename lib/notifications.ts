import { adminDb } from "./firebaseAdmin";
import { sendMail } from "./mailer";
import { escapeHtml } from "./policies";

// A durable queue separates publication from SMTP failures. Claiming a job stops
// simultaneous requests from delivering the same notification.
export async function deliverResultNotifications(ids: string[]) {
  const notifiedEmails = new Set<string>();
  const failedEmails = new Set<string>();
  const unconfirmedEmails = new Set<string>();
  let queueReadFailed = false;
  const configured = Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
  if (!configured) return { notifiedEmails: [], failedEmails: [], unconfirmedEmails: [], mailerConfigured: false, notificationPending: false };
  const claimed: { ref: FirebaseFirestore.DocumentReference; data: FirebaseFirestore.DocumentData }[] = [];
  for (const id of new Set(ids)) {
    const ref = adminDb.collection("resultNotifications").doc(id);
    const data = await adminDb.runTransaction(async tx => {
      const job = await tx.get(ref);
      if (!job.exists) return null;
      const d = job.data()!;
      if (d.status === "sending") {
        unconfirmedEmails.add(d.email);
        return null;
      }
      if (d.status === "sent" || d.status === "cancelled") return null;
      const [student, result] = await Promise.all([
        tx.get(adminDb.collection("teachers").doc(d.teacherId).collection("students").doc(d.studentId)),
        tx.get(adminDb.collection("results").doc(d.studentId).collection("terms").doc(d.termKey)),
      ]);
      if (!student.exists || student.data()!.parentEmail !== d.email || result.data()?.published !== true || (result.data()?.revision || 0) !== d.revision) {
        tx.update(ref, { status: "cancelled" });
        return null;
      }
      // An indeterminate SMTP attempt must be reconciled manually. Automatically
      // reclaiming it can deliver the same message twice after SMTP succeeded.
      tx.update(ref, { status: "reserved", reservedAt: new Date().toISOString() });
      return d;
    }).catch(error => {
      queueReadFailed = true;
      console.error("Result notification job could not be reserved:", error);
      return null;
    });
    if (data) claimed.push({ ref, data });
  }
  const groups = new Map<string, typeof claimed>();
  for (const job of claimed) groups.set(job.data.email, [...(groups.get(job.data.email) || []), job]);
  for (const [email, jobs] of groups) {
    const dispatchable = await adminDb.runTransaction(async tx => {
      const currentJobs = await Promise.all(jobs.map(job => tx.get(job.ref)));
      const related = await Promise.all(currentJobs.map(async current => {
        if (current.exists && current.data()!.status === "sending") {
          unconfirmedEmails.add(current.data()!.email);
          return null;
        }
        if (!current.exists || current.data()!.status !== "reserved") return null;
        const data = current.data()!;
        const [student, result] = await Promise.all([
          tx.get(adminDb.collection("teachers").doc(data.teacherId).collection("students").doc(data.studentId)),
          tx.get(adminDb.collection("results").doc(data.studentId).collection("terms").doc(data.termKey)),
        ]);
        return { student, result };
      }));
      const approved: typeof jobs = [];
      for (let index = 0; index < jobs.length; index++) {
        const current = currentJobs[index];
        const relatedData = related[index];
        if (!current.exists || current.data()!.status !== "reserved" || !relatedData) continue;
        const data = current.data()!;
        const { student, result } = relatedData;
        if (!student.exists || student.data()!.parentEmail !== data.email || result.data()?.published !== true || (result.data()?.revision || 0) !== data.revision) {
          tx.update(jobs[index].ref, { status: "cancelled" });
          continue;
        }
        tx.update(jobs[index].ref, { status: "sending", dispatchStartedAt: new Date().toISOString() });
        approved.push({ ref: jobs[index].ref, data });
      }
      return approved;
    }).catch(error => {
      queueReadFailed = true;
      console.error("Result notification dispatch could not be started:", error);
      return [] as typeof jobs;
    });
    if (!dispatchable.length) continue;
    try {
      const first = dispatchable[0].data;
      const url = new URL("/parent/login", process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").href;
      await sendMail({ to: email, fromName: first.schoolName, subject: `${first.term} ${first.year} results are ready`,
        html: `<p>Dear Parent/Guardian,</p><p>The ${escapeHtml(first.term)} ${escapeHtml(first.year)} results for <strong>${dispatchable.map(j => escapeHtml(j.data.studentName)).join(", ")}</strong> have been published.</p><p><a href="${escapeHtml(url)}">View results at ${escapeHtml(first.schoolName)}</a></p>`,
      });
      notifiedEmails.add(email);
    } catch (error) {
      failedEmails.add(email);
      console.error("Result notification delivery failed:", error);
      const batch = adminDb.batch();
      dispatchable.forEach(j => batch.update(j.ref, { status: "failed" }));
      await batch.commit().catch(() => {});
      continue;
    }
    try {
      const batch = adminDb.batch();
      dispatchable.forEach(j => batch.update(j.ref, { status: "sent", sentAt: new Date().toISOString() }));
      await batch.commit();
    } catch (error) {
      unconfirmedEmails.add(email);
      console.error("Result notification was accepted by SMTP, but its receipt could not be recorded:", error);
    }
  }
  return { notifiedEmails: [...notifiedEmails], failedEmails: [...failedEmails], unconfirmedEmails: [...unconfirmedEmails],
    mailerConfigured: true, notificationPending: unconfirmedEmails.size > 0 || queueReadFailed };
}
