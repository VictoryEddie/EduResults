/**
 * demo-fix.ts
 * Run with: npx tsx scripts/demo-fix.ts
 *
 * Fixes all demo parent profiles, links children, fixes typos, and publishes all term results.
 */

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { DEMO_ACCOUNTS } from "../lib/demoAccounts";

// ── Load .env.local ──────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "../.env.local");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf-8").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    }),
  });
}

const db = getFirestore();
const auth = getAuth();

const DEMO_PARENTS = DEMO_ACCOUNTS.parent;
const [babatunde, , mubarak] = DEMO_PARENTS;

async function main() {
  const password = process.env.DEMO_PARENT_PASSWORD;
  if (!password) throw new Error("DEMO_PARENT_PASSWORD is required to provision missing demo parents.");
  console.log("🚀 Starting Demo Data Fix & Synchronization...\n");

  // 1. Ensure Auth users exist & create profile docs in /parents/{uid}
  for (const [index, p] of DEMO_PARENTS.entries()) {
    let uid = "";
    try {
      const userRecord = await auth.getUserByEmail(p.email);
      uid = userRecord.uid;
      console.log(`[Auth] Demo parent ${index + 1}: existing account found`);
    } catch (e: unknown) {
      if ((e as { code?: string }).code === "auth/user-not-found") {
        const newUser = await auth.createUser({
          email: p.email,
          password,
          displayName: p.name,
        });
        uid = newUser.uid;
        console.log(`[Auth] Demo parent ${index + 1}: account created`);
      } else {
        throw e;
      }
    }

    // Write profile document to /parents/{uid}
    await db.collection("parents").doc(uid).set(
      {
        name: p.name,
        email: p.email.toLowerCase(),
        role: "parent",
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    console.log(`[Firestore] Demo parent ${index + 1}: profile ready`);
  }

  // Resolve only the explicitly configured demo teachers. Never scan or mutate a real roster.
  const demoTeacherDocs: FirebaseFirestore.DocumentSnapshot[] = [];
  for (const teacher of DEMO_ACCOUNTS.teacher) {
    const user = await auth.getUserByEmail(teacher.email);
    if (user.disabled) throw new Error("A configured demo teacher is disabled.");
    const profile = await db.collection("teachers").doc(user.uid).get();
    if (!profile.exists || profile.data()?.email?.toLowerCase() !== teacher.email.toLowerCase()) {
      throw new Error("A configured demo teacher does not have a matching profile.");
    }
    demoTeacherDocs.push(profile);
  }
  const demoStudentSnapshots = await Promise.all(
    demoTeacherDocs.map((teacher) => teacher.ref.collection("students").get()),
  );
  const demoStudents = demoStudentSnapshots.flatMap((snapshot) => snapshot.docs);

  // 2. Fix known demo-link typos inside demo-teacher rosters only.
  console.log("\n[Firestore] Checking demo rosters for legacy parent-link typos...");

  for (const sDoc of demoStudents) {
    const data = sDoc.data();
    const currentEmail = (data.parentEmail || "").toLowerCase().trim();

    // Repair known legacy misspellings of the first configured demo-parent link.
    if (babatunde.legacyEmails.some((legacyEmail) => legacyEmail === currentEmail)) {
      const repaired = await db.runTransaction(async (transaction) => {
        const current = await transaction.get(sDoc.ref);
        const email = (current.data()?.parentEmail || "").toLowerCase().trim();
        if (!babatunde.legacyEmails.some((legacyEmail) => legacyEmail === email)) return false;
        transaction.update(sDoc.ref, { parentEmail: babatunde.email });
        return true;
      });
      if (repaired) console.log("  Fixed one stale demo-parent link");
    }
  }

  // 3. Reassign 1 student to Mubarak Omoregie so he has 4 children total
  console.log("\n[Firestore] Checking the configured demo-parent distribution...");
  let mubarakCount = 0;
  let candidateForMubarak: FirebaseFirestore.QueryDocumentSnapshot | null = null;

  for (const sDoc of demoStudents) {
    const pe = (sDoc.data().parentEmail || "").toLowerCase().trim();
    if (pe === mubarak.email) {
      mubarakCount++;
    } else if (!candidateForMubarak && pe === "") {
      candidateForMubarak = sDoc;
    }
  }

  if (mubarakCount < 4 && candidateForMubarak) {
    const assigned = await db.runTransaction(async (transaction) => {
      const current = await transaction.get(candidateForMubarak!.ref);
      if (!current.exists || (current.data()?.parentEmail || "").trim() !== "") return false;
      transaction.update(candidateForMubarak!.ref, { parentEmail: mubarak.email });
      return true;
    });
    console.log(assigned ? "  Assigned one sample student to demo parent 3" : "  Candidate changed; no reassignment performed");
  } else {
    console.log(`  Demo parent 3 already has ${mubarakCount} linked students`);
  }

  // 4. Ensure all term results for all demo children are set to published: true and have parentEmail
  console.log("\n[Firestore] Publishing all term results and attaching parent emails...");
  const demoParentEmails = new Set(DEMO_PARENTS.map((p) => p.email.toLowerCase()));

  // Re-fetch only the verified demo rosters to get updated parent links.
  const updatedStudentSnapshots = await Promise.all(
    demoTeacherDocs.map((teacher) => teacher.ref.collection("students").get()),
  );
  const updatedDemoStudents = updatedStudentSnapshots.flatMap((snapshot) => snapshot.docs);
  let updatedResultsCount = 0;

  for (const sDoc of updatedDemoStudents) {
    const parentEmail = (sDoc.data().parentEmail || "").toLowerCase().trim();
    if (demoParentEmails.has(parentEmail)) {
      const termsSnap = await db.collection("results").doc(sDoc.id).collection("terms").get();
      for (const tDoc of termsSnap.docs) {
        const published = await db.runTransaction(async (transaction) => {
          const [currentStudent, currentTerm] = await Promise.all([
            transaction.get(sDoc.ref),
            transaction.get(tDoc.ref),
          ]);
          const currentParent = (currentStudent.data()?.parentEmail || "").toLowerCase().trim();
          if (!currentStudent.exists || !currentTerm.exists || !demoParentEmails.has(currentParent)) return false;
          transaction.update(tDoc.ref, {
            published: true,
            parentEmail: currentParent,
          });
          return true;
        });
        if (published) updatedResultsCount++;
      }
    }
  }

  console.log(`  ✓ Updated and published ${updatedResultsCount} term result records across demo children!`);
  console.log("\n✅ Demo Fix Complete!\n");
}

main().catch((err) => {
  console.error("❌ Error running demo fix:", err);
  process.exit(1);
});
