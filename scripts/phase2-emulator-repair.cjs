/* eslint-disable @typescript-eslint/no-require-imports */
const { analyzeSnapshot, applyRepairPlan, buildRepairPlan, classKey, normalizedClassName } = require("./phase2-assignment-preflight.cjs");
const { collectSnapshot } = require("./phase2-readiness-snapshot.cjs");

async function applyEmulatorRepairPlan({ db, auth, projectId, snapshot, report, plan }) {
  if (!process.env.FIRESTORE_EMULATOR_HOST || projectId !== "demo-eduresults" || snapshot.metadata?.source !== "emulator") throw new Error("Emulator repair requires demo-eduresults and FIRESTORE_EMULATOR_HOST.");
  applyRepairPlan(snapshot, report, plan);
  const freshSnapshot = await collectSnapshot({ db, auth, projectId, source: "emulator", runId: report.runId });
  const freshReport = analyzeSnapshot(freshSnapshot);
  if (freshReport.fingerprint !== report.fingerprint) throw new Error("Repair database snapshot changed after approval.");
  const expected = buildRepairPlan(snapshot, report).repairs.filter((row) => row.applyAllowed === true);
  return db.runTransaction(async (transaction) => {
    const controlRef = db.doc("systemState/classAssignmentMigration");
    const refs = expected.flatMap((repair) => [db.doc(`teachers/${repair.teacherId}`), db.doc(`classAssignments/${repair.destinationKey}`), ...(repair.sourceKey ? [db.doc(`classAssignments/${repair.sourceKey}`)] : [])]);
    const [control, ...documents] = await Promise.all([transaction.get(controlRef), ...refs.map((ref) => transaction.get(ref))]);
    const fence = control.data() || {};
    if (fence.maintenanceLock !== true || fence.phase !== "maintenance" || fence.runId !== report.runId) throw new Error("Repair fence mismatch.");
    let offset = 0;
    for (const repair of expected) {
      const teacher = documents[offset++];
      const destination = documents[offset++];
      const source = repair.sourceKey ? documents[offset++] : null;
      if (!teacher.exists || classKey(String(teacher.data().className || "")) !== repair.destinationKey) throw new Error("Repair database evidence changed.");
      if (destination.exists && destination.data().teacherId !== repair.teacherId) throw new Error("Repair destination is occupied.");
      if (source && (!source.exists || source.data().teacherId !== repair.teacherId || normalizedClassName(String(source.data().className || "")) !== normalizedClassName(repair.className))) throw new Error("Repair source evidence changed.");
    }
    for (const repair of expected) {
      const destinationRef = db.doc(`classAssignments/${repair.destinationKey}`);
      if (repair.sourceKey && repair.sourceKey !== repair.destinationKey) transaction.delete(db.doc(`classAssignments/${repair.sourceKey}`));
      transaction.set(destinationRef, { teacherId: repair.teacherId, className: repair.className });
    }
    return { applied: expected.length };
  });
}

module.exports = { applyEmulatorRepairPlan };
