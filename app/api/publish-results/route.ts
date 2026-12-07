import { apiError } from "@/lib/apiErrors";
import { adminDb } from "@/lib/firebaseAdmin";
import { deliverResultNotifications } from "@/lib/notifications";
import { documentId, RequestError } from "@/lib/policies";
import { checkRateLimit, getIP } from "@/lib/rateLimit";
import { rankResults, termKey, validateScores } from "@/lib/results";
import { requireTeacher } from "@/lib/verifySession";
import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const session = await requireTeacher(req);
    if (!await checkRateLimit(`publish-results:${session.uid}`, 10, 3600000)) throw new RequestError("Too many publication requests.", 429);
    const { studentIds, term, year } = await req.json();
    const key = termKey(year, term);
    if (!Array.isArray(studentIds) || !studentIds.length || studentIds.length > 200) throw new RequestError("Select between 1 and 200 students.");
    const selected = new Set<string>(studentIds.map(documentId));
    const teacherRef = adminDb.collection("teachers").doc(session.uid);
    const publication = await adminDb.runTransaction(async tx => {
      const [teacher, students, settings] = await Promise.all([
        tx.get(teacherRef), tx.get(teacherRef.collection("students")), tx.get(adminDb.collection("adminConfig").doc("schoolSettings")),
      ]);
      if (!teacher.exists) throw new RequestError("Teacher no longer exists.", 403);
      if (students.size > 200) throw new RequestError("Classes over 200 students require a partitioned publication workflow.");
      if ([...selected].some(id => !students.docs.some(s => s.id === id))) throw new RequestError("A selected student does not belong to your class.", 403);
      const refs = students.docs.map(s => adminDb.collection("results").doc(s.id).collection("terms").doc(key));
      const results = await tx.getAll(...refs);
      const cohort = results.filter(r => r.exists);
      if ([...selected].some(id => !cohort.some(r => r.ref.parent.parent!.id === id))) throw new RequestError("A selected student has no saved result.");
      const rank = rankResults(cohort.map(r => ({ id: r.ref.parent.parent!.id, scores: r.data()!.scores })));
      const timestamp = new Date().toISOString();
      const jobs = cohort.filter(r => selected.has(r.ref.parent.parent!.id)).map(r => {
        const studentId = r.ref.parent.parent!.id;
        const student = students.docs.find(s => s.id === studentId)!.data();
        const id = createHash("sha256").update(JSON.stringify([session.uid, studentId, key, r.data()!.revision || 0, student.parentEmail])).digest("hex");
        return { result: r, student, id, ref: adminDb.collection("resultNotifications").doc(id) };
      });
      const existingJobs = await tx.getAll(...jobs.map(j => j.ref));
      const relatedJobs = await Promise.all(jobs.map(j => tx.get(adminDb.collection("resultNotifications")
        .where("studentId", "==", j.result.ref.parent.parent!.id))));
      let changed = 0;
      for (const result of cohort) {
        const id = result.ref.parent.parent!.id;
        if (selected.has(id) || result.data()!.published === true) {
          tx.update(result.ref, { scores: validateScores(result.data()!.scores), ownerTeacherId: session.uid, position: rank.get(id), totalStudents: students.size,
            ...(selected.has(id) ? { published: true, publishedAt: result.data()!.published === true ? (result.data()!.publishedAt || timestamp) : timestamp } : {}),
          });
          if (selected.has(id) && result.data()!.published !== true) changed++;
        }
      }
      jobs.forEach((j, i) => {
        for (const stale of relatedJobs[i].docs) {
          const data = stale.data();
          if (stale.id !== j.id && data.teacherId === session.uid && data.termKey === key && data.revision === (j.result.data()!.revision || 0) && ["pending", "failed", "reserved"].includes(data.status)) {
            tx.update(stale.ref, { status: "cancelled", cancelledAt: timestamp });
          }
        }
        if (!existingJobs[i].exists) {
          tx.create(j.ref, { status: "pending", email: j.student.parentEmail,
            studentName: j.student.name || [j.student.firstName, j.student.lastName].filter(Boolean).join(" "),
            studentId: j.result.ref.parent.parent!.id, teacherId: session.uid, termKey: key, revision: j.result.data()!.revision || 0, term, year, schoolName: settings.data()?.schoolName || "EduResults", createdAt: timestamp,
          });
        } else if (existingJobs[i].data()!.status === "cancelled") {
          tx.update(j.ref, { status: "pending", email: j.student.parentEmail, cancelledAt: null, createdAt: timestamp });
        }
      });
      if (changed) tx.create(adminDb.collection("auditLog").doc(), { action: "results_published", actorId: session.uid, teacherId: session.uid,
        teacherNamePublished: teacher.data()!.name, classNamePublished: teacher.data()!.className, studentCount: changed, term, year, ip: getIP(req), timestamp,
      });
      tx.update(teacherRef, { cachedResultsUploaded: cohort.length, cachedTotalStudents: students.size, cacheUpdatedAt: timestamp });
      return { published: selected.size, jobs: jobs.map(j => j.id) };
    });
    // Publication is already committed. Mail/queue failures must never turn this into a failed publication response.
    const delivery = await deliverResultNotifications(publication.jobs).catch(error => {
      console.error("Notification queue unavailable after publication:", error);
      return { notifiedEmails: [], failedEmails: [], unconfirmedEmails: [], mailerConfigured: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD), notificationPending: true };
    });
    return NextResponse.json({ success: true, published: publication.published, notified: delivery.notifiedEmails.length,
      failed: delivery.failedEmails.length, failedEmails: delivery.failedEmails, mailerConfigured: delivery.mailerConfigured,
      unconfirmedEmails: delivery.unconfirmedEmails, notificationPending: delivery.notificationPending,
    });
  } catch (error) { return apiError(error); }
}
