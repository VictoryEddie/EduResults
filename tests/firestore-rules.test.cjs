/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Run with the Firebase CLI from this directory so firebase.json loads the
// authoritative rules. Never seed or test a real Firebase project.
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) {
  test('Firestore rules integration (requires the local Firebase emulator)', { skip: 'FIRESTORE_EMULATOR_HOST is not set' }, () => {});
} else {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) throw Error('Rules tests require a loopback-only emulator.');
  const { initializeApp, deleteApp } = require('firebase/app');
  const { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, terminate } = require('firebase/firestore');
  const { initializeApp: initializeAdmin, deleteApp: deleteAdmin } = require('firebase-admin/app');
  const { getFirestore: getAdminFirestore } = require('firebase-admin/firestore');
  const projectId = 'demo-eduresults';
  test('Firestore permissions enforce verified identity, current links, publication and server-owned writes', async () => {
    const admin = initializeAdmin({ projectId }, 'rules-seed');
    const db = getAdminFirestore(admin);
    const clients = [];
    const client = (uid, email, verified = true, demo = false) => {
      const app = initializeApp({ projectId, apiKey: 'test', appId: 'test' }, `rules-${clients.length}`);
      const firestore = getFirestore(app);
      const [hostname, port] = host.split(':');
      connectFirestoreEmulator(firestore, hostname, Number(port), { mockUserToken: { sub: uid, email, email_verified: verified, demo } });
      clients.push({ app, firestore });
      return firestore;
    };
    const resultPath = 'results/rules-student/terms/2026-2027-First Term';
    const studentPath = 'teachers/rules-teacher/students/rules-student';
    const teacher = client('rules-teacher', 'teacher@example.test');
    const parent = client('rules-parent', 'parent@example.test');
    const unverified = client('rules-parent', 'parent@example.test', false);
    const stranger = client('rules-stranger', 'stranger@example.test');
    const demo = client('rules-demo', 'adewale.okafor@eduresults.com', false, true);
    const denied = operation => assert.rejects(operation, e => e.code === 'permission-denied');
    try {
      await db.doc('teachers/rules-teacher').set({ name: 'Teacher', email: 'teacher@example.test' });
      await db.doc('teachers/rules-demo').set({ name: 'Demo', email: 'adewale.okafor@eduresults.com' });
      await db.doc('parents/rules-parent').set({ email: 'parent@example.test' });
      await db.doc('parents/rules-stranger').set({ email: 'parent@example.test' });
      await db.doc(studentPath).set({ name: 'Student', parentEmail: 'parent@example.test' });
      await db.doc(resultPath).set({ teacherId: 'rules-teacher', parentEmail: 'parent@example.test', published: false });
      assert.equal((await getDoc(doc(teacher, 'teachers/rules-teacher'))).exists(), true);
      assert.equal((await getDoc(doc(demo, 'teachers/rules-demo'))).exists(), true);
      await denied(getDoc(doc(parent, 'teachers/rules-teacher')));
      await denied(getDoc(doc(stranger, 'teachers/rules-teacher')));
      await denied(getDoc(doc(demo, 'teachers/rules-teacher')));
      assert.equal((await getDoc(doc(teacher, resultPath))).exists(), true);
      assert.equal((await getDoc(doc(teacher, 'results/rules-student/terms/missing'))).exists(), false);
      await denied(getDoc(doc(parent, resultPath)));
      await db.doc(resultPath).update({ published: true });
      assert.equal((await getDoc(doc(parent, resultPath))).exists(), true);
      await denied(getDoc(doc(unverified, resultPath)));
      // A forged Firestore profile email must not override the signed identity.
      await denied(getDoc(doc(stranger, resultPath)));
      await denied(setDoc(doc(parent, 'parents/rules-parent'), { email: 'other@example.test' }));
      await denied(setDoc(doc(parent, 'teachers/rules-parent'), { email: 'parent@example.test' }));
      await denied(setDoc(doc(teacher, studentPath), { parentEmail: 'other@example.test' }));
      await denied(setDoc(doc(teacher, resultPath), { published: true }));
      await denied(setDoc(doc(teacher, 'orphanedStudents/rules-student'), { name: 'Student' }));
      await denied(setDoc(doc(demo, 'teachers/rules-demo/subjects/2026-2027-First Term'), { list: ['Maths'] }));
      await setDoc(doc(teacher, 'teachers/rules-teacher/subjects/2026-2027-First Term'), { list: ['Maths'] });
      // Even though the result still has the old email, changing the live link revokes it.
      await db.doc(studentPath).update({ parentEmail: 'new@example.test' });
      await denied(getDoc(doc(parent, resultPath)));
    } finally {
      await Promise.all(clients.map(async ({ app, firestore }) => { await terminate(firestore); await deleteApp(app); }));
      for (const p of [resultPath, studentPath, 'parents/rules-parent', 'parents/rules-stranger', 'teachers/rules-teacher/subjects/2026-2027-First Term', 'teachers/rules-teacher', 'teachers/rules-demo']) await db.doc(p).delete();
      await deleteAdmin(admin);
    }
  });
}
