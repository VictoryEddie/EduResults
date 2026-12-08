/**
 * Sanitized, read-only health check for every configured demo account.
 * Run with: npx tsx scripts/demo-audit.ts
 *
 * Output intentionally contains only generic account slots, status flags, and
 * aggregate counts. It never prints names, emails, UIDs, document paths, or scores.
 */

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { DEMO_ACCOUNTS } from "../lib/demoAccounts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(scriptDirectory, "../.env.local");

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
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

const auth = getAuth();
const db = getFirestore();

type DemoRole = keyof typeof DEMO_ACCOUNTS;
type DemoAccount = (typeof DEMO_ACCOUNTS)[DemoRole][number];

interface AccountHealth {
  account: string;
  role: DemoRole;
  authAccount: boolean;
  profile: boolean;
  linkedStudents: number;
  resultRecords: number;
  publishedResults: number;
  status: "PASS" | "FAIL";
}

async function resultCounts(studentIds: string[]) {
  const termSnapshots = await Promise.all(
    studentIds.map((studentId) => db.collection("results").doc(studentId).collection("terms").get()),
  );
  let resultRecords = 0;
  let publishedResults = 0;
  for (const snapshot of termSnapshots) {
    resultRecords += snapshot.size;
    publishedResults += snapshot.docs.filter((term) => term.data().published === true).length;
  }
  return { resultRecords, publishedResults };
}

async function auditAccount(role: DemoRole, account: DemoAccount, index: number): Promise<AccountHealth> {
  const health: AccountHealth = {
    account: `${role}-${index + 1}`,
    role,
    authAccount: false,
    profile: false,
    linkedStudents: 0,
    resultRecords: 0,
    publishedResults: 0,
    status: "FAIL",
  };

  try {
    const user = await auth.getUserByEmail(account.email);
    health.authAccount = !user.disabled;
    const profile = await db.collection(role === "teacher" ? "teachers" : "parents").doc(user.uid).get();
    health.profile = profile.exists && profile.data()?.email?.toLowerCase() === account.email.toLowerCase();

    const students = role === "teacher"
      ? await db.collection("teachers").doc(user.uid).collection("students").get()
      : await db.collectionGroup("students").where("parentEmail", "==", account.email.toLowerCase()).get();

    health.linkedStudents = students.size;
    const counts = await resultCounts(students.docs.map((student) => student.id));
    health.resultRecords = counts.resultRecords;
    health.publishedResults = counts.publishedResults;
    health.status = health.authAccount && health.profile && health.linkedStudents > 0 && health.publishedResults > 0
      ? "PASS"
      : "FAIL";
  } catch {
    // The sanitized status is sufficient; provider errors may contain identifiers.
  }

  return health;
}

async function main() {
  const checks = await Promise.all([
    ...DEMO_ACCOUNTS.teacher.map((account, index) => auditAccount("teacher", account, index)),
    ...DEMO_ACCOUNTS.parent.map((account, index) => auditAccount("parent", account, index)),
  ]);
  const failed = checks.filter((check) => check.status === "FAIL").length;
  const report = {
    checkedAt: new Date().toISOString(),
    status: failed === 0 ? "PASS" : "FAIL",
    checkedAccounts: checks.length,
    failedAccounts: failed,
    checks,
  };

  console.log(JSON.stringify(report, null, 2));
  if (failed > 0) process.exitCode = 1;
}

main().catch(() => {
  console.error("Demo audit failed before checks completed.");
  process.exitCode = 1;
});
