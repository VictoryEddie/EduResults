/* eslint-disable @typescript-eslint/no-require-imports */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');

// Compile using the project's installed TypeScript. No additional test framework.
require.extensions['.ts'] = (module, filename) => {
  let source = fs.readFileSync(filename, 'utf8');
  // Optional before/after proof for the three original authentication defects.
  if (process.env.REGRESSION_BASELINE === '1' && ['app/api/auth/demo-login/route.ts', 'app/api/create-profile/route.ts', 'app/api/session/route.ts'].includes(path.relative(root, filename).replaceAll('\\', '/'))) {
    const result = require('node:child_process').spawnSync('git', ['show', `HEAD:${path.relative(root, filename).replaceAll('\\', '/')}`], { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) throw Error('Cannot load baseline revision');
    source = result.stdout;
  }
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
};

let records, identities, mails, tokens, sequence, failMail, failAudit, failNotificationReceipt, failNotificationQueue, authUsers, failAuthDelete, failSessionDelete, failVerification, clientUser, signOutCount, resetCalls, failReset, failProfileRequest, fetchCalls, exportRows, exportWorkbook, exportFilename, pdfRows, pdfText, downloadedBlob, downloadedFilename, deniedClientPath;
let transactionQueue = Promise.resolve();
function snapshot(ref) { return { id: ref.id, ref, exists: records.has(ref.path), data: () => records.get(ref.path) }; }
class Ref {
  constructor(p) { this.path = p; this.id = p.split('/').at(-1); }
  get parent() { return new Query(this.path.split('/').slice(0, -1).join('/')); }
  collection(name) { return new Query(`${this.path}/${name}`); }
  async get() { if (failNotificationQueue && this.path.startsWith('resultNotifications/') && records.has(this.path)) throw Error('notification store unavailable'); return snapshot(this); }
  async set(data, options) { records.set(this.path, options?.merge ? { ...records.get(this.path), ...data } : data); }
  async update(data) { assert(records.has(this.path), `Missing ${this.path}`); records.set(this.path, { ...records.get(this.path), ...data }); }
  async delete() { if (failSessionDelete && this.path.startsWith('adminSessions/')) throw Error('session store unavailable'); records.delete(this.path); }
}
class Query {
  constructor(p, group = false, filters = [], max = Infinity) { this.path = p; this.group = group; this.filters = filters; this.max = max; this.id = p.split('/').at(-1); }
  get parent() { const parts = this.path.split('/'); return parts.length > 1 ? new Ref(parts.slice(0, -1).join('/')) : null; }
  doc(id = `auto-${++sequence}`) { return new Ref(`${this.path}/${id}`); }
  async add(data) { const ref = this.doc(); await ref.set(data); return ref; }
  where(field, op, value) { assert.equal(op, '=='); return new Query(this.path, this.group, [...this.filters, [field, value]], this.max); }
  limit(max) { return new Query(this.path, this.group, this.filters, max); }
  async get() {
    const docs = [...records.keys()].filter(p => this.group ? p.split('/').at(-2) === this.path : p.startsWith(`${this.path}/`) && p.split('/').length === this.path.split('/').length + 1)
      .filter(p => this.filters.every(([field, value]) => records.get(p)[field] === value)).slice(0, this.max).map(p => snapshot(new Ref(p)));
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}
function writer(transaction = false) {
  const ops = [];
  return {
    async get(ref) { if (transaction) assert.equal(ops.length, 0, 'Firestore requires all reads before writes'); return ref.get(); },
    async getAll(...refs) { if (transaction) assert.equal(ops.length, 0); return Promise.all(refs.map(r => r.get())); },
    set(ref, data, options) { ops.push(() => ref.set(data, options)); },
    create(ref, data) { ops.push(() => { assert(!records.has(ref.path), `Duplicate ${ref.path}`); return ref.set(data); }); },
    update(ref, data) { ops.push(() => {
      if (failNotificationReceipt && ref.path.startsWith('resultNotifications/') && data.status === 'sent') throw Error('notification receipt unavailable');
      return ref.update(data);
    }); },
    delete(ref) { ops.push(() => ref.delete()); },
    async commit() {
      const old = new Map(records);
      try { for (const op of ops) { await op(); } if (failAudit && [...records.keys()].some(k => k.startsWith('auditLog/') && !old.has(k))) throw Error('audit write failed'); }
      catch (error) { records = old; throw error; }
    },
  };
}
const db = {
  collection: p => new Query(p), collectionGroup: p => new Query(p, true),
  getAll: (...refs) => Promise.all(refs.map(r => r.get())), batch: () => writer(),
  async runTransaction(fn) {
    const task = transactionQueue.then(async () => { const tx = writer(true); const result = await fn(tx); await tx.commit(); return result; });
    transactionQueue = task.catch(() => {});
    return task;
  },
};
const auth = {
  async createUser(data) {
    if (authUsers.has(data.uid)) throw { code: 'auth/uid-already-exists' };
    if ([...authUsers.values()].some(u => u.email === data.email)) throw { code: 'auth/email-already-exists' };
    authUsers.set(data.uid, data); return data;
  },
  async getUser(uid) { if (!authUsers.has(uid)) throw { code: 'auth/user-not-found' }; return authUsers.get(uid); },
  async deleteUser(uid) { if (failAuthDelete) throw Error('Auth temporarily unavailable'); if (!authUsers.delete(uid)) throw { code: 'auth/user-not-found' }; },
  async verifyIdToken(token) { if (!identities[token]) throw Error('bad token'); return identities[token]; },
  async verifySessionCookie(token) { if (!identities[token]) throw Error('bad session'); return identities[token]; },
  async createSessionCookie(token) { return token; },
  async getUserByEmail(email) { const identity = Object.values(identities).find(i => i.email === email); if (!identity) throw Error('unknown user'); return identity; },
  async createCustomToken(uid, claims) { tokens.push({ uid, claims }); return `custom-${uid}`; },
};
const clientAuth = {
  async signInWithCustomToken() { return { user: { uid: "demo", emailVerified: false } }; },
  async createUserWithEmailAndPassword(_, email, password) {
    if (clientUser) throw { code: 'auth/email-already-in-use' };
    clientUser = { uid: 'client', email, password, emailVerified: false }; return { user: clientUser };
  },
  async signInWithEmailAndPassword(_, email, password) {
    if (!clientUser || clientUser.email !== email || clientUser.password !== password) throw { code: 'auth/invalid-credential' };
    return { user: clientUser };
  },
  async getIdToken(user) { return user.uid; },
  async sendEmailVerification() { if (failVerification) throw failVerification; },
  async signOut() { signOutCount++; },
  async sendPasswordResetEmail(_, email) { resetCalls.push(email); if (failReset) throw failReset; },
};
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  const resolved = request.startsWith('@/') ? path.join(root, request.slice(2)) : request;
  if (resolved.endsWith('firebaseAdmin') || resolved === './firebaseAdmin') return { adminDb: db, adminAuth: auth };
  if (resolved.endsWith('rateLimit')) return { checkRateLimit: async () => true, getIP: () => 'test', rateLimitResponse: () => ({ error: 'rate limited', status: 429 }) };
  if (resolved.endsWith('mailer') || resolved === './mailer') return { sendMail: async options => { if (failMail) throw Error('SMTP unavailable'); mails.push(options); } };
  if (request === 'firebase/auth') return clientAuth;
  if (resolved === './firebase') return { auth: {} };
  if (request === 'firebase/firestore') return {
    doc: (_, ...parts) => new Ref(parts.join('/')), collection: (_, ...parts) => new Query(parts.join('/')),
    getDocs: query => query.get(),
    getDoc: async ref => {
      if (ref.path === deniedClientPath) throw { code: 'permission-denied' };
      const data = snapshot(ref); return { ...data, exists: () => data.exists };
    },
  };
  if (request === 'xlsx') {
    const xlsx = originalLoad.call(this, request, parent, isMain);
    return {
      ...xlsx,
      utils: { ...xlsx.utils, aoa_to_sheet: rows => { exportRows = rows; return xlsx.utils.aoa_to_sheet(rows); } },
      writeFile: (workbook, filename) => { exportWorkbook = workbook; exportFilename = filename; },
    };
  }
  if (request === 'jspdf') return class {
    constructor() {
      this.internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
      return new Proxy(this, { get: (target, key) => key in target ? target[key] : (...args) => { if (key === 'text') pdfText.push(args[0]); } });
    }
  };
  if (request === 'jspdf-autotable') return (doc, options) => { pdfRows = options.body; doc.lastAutoTable = { finalY: 100 }; };
  return originalLoad.call(this, resolved, parent, isMain);
};
const { NextRequest } = require('next/server');
const load = p => require(path.join(root, p));
function request(body, cookie = 'teacher-token=teacher', method = 'POST') {
  const options = { method, headers: { cookie, 'content-type': 'application/json' } };
  if (!['GET', 'HEAD'].includes(method)) options.body = JSON.stringify(body);
  return new NextRequest('http://localhost/api/test', options);
}
const score = total => [{ subject: 'Maths', ca: Math.min(40, total), exam: Math.max(0, total - 40), total, grade: 'forged' }];
const key = '2026-2027-First Term';
function parseCsv(text) {
  const records = []; let record = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { record.push(field); field = ''; }
    else if (char === '\r' || char === '\n') {
      record.push(field); records.push(record); record = []; field = '';
      if (char === '\r' && text[i + 1] === '\n') i++;
    } else field += char;
  }
  record.push(field); records.push(record);
  return records;
}
function seedClass() {
  records.set('teachers/t1/students/s1', { name: 'Student One', parentEmail: 'parent@example.test' });
  records.set('teachers/t1/students/s2', { name: 'Student Two', parentEmail: 'parent@example.test' });
  records.set(`results/s1/terms/${key}`, { scores: score(40), published: false, teacherId: 't1', revision: 1 });
  records.set(`results/s2/terms/${key}`, { scores: score(90), published: false, teacherId: 't1', revision: 1 });
}
beforeEach(() => {
  Object.defineProperty(global.navigator, 'locks', { configurable: true, value: { request: async (_, operation) => operation() } });
  records = new Map([['teachers/t1', { email: 'teacher@example.test', name: 'Teacher', className: 'JSS 1' }], ['parents/p1', { email: 'parent@example.test', name: 'Parent' }]]);
  identities = { teacher: { uid: 't1', email: 'teacher@example.test', email_verified: true }, parent: { uid: 'p1', email: 'parent@example.test', email_verified: true } };
  mails = []; tokens = []; sequence = 0; failMail = false; failAudit = false; failNotificationReceipt = false; failNotificationQueue = false;
  authUsers = new Map(); failAuthDelete = false; failSessionDelete = false; failVerification = null; clientUser = null; signOutCount = 0; resetCalls = []; failReset = null; failProfileRequest = false; fetchCalls = [];
  exportRows = []; exportWorkbook = null; exportFilename = null; pdfRows = []; pdfText = []; downloadedBlob = null; downloadedFilename = null; deniedClientPath = null;
  global.document = { createElement: () => ({ click() { downloadedFilename = this.download; } }) };
  URL.createObjectURL = blob => { downloadedBlob = blob; return 'blob:test'; }; URL.revokeObjectURL = () => {};
  global.fetch = async (url, options) => {
    fetchCalls.push({ url, method: options.method, body: JSON.parse(options.body || '{}') });
    if (url === '/api/create-profile' && failProfileRequest) throw Error('Network connection lost');
    return Response.json({ success: true });
  };
  process.env.ENABLE_DEMO_LOGIN = 'true'; process.env.GMAIL_USER = 'sender@example.test'; process.env.GMAIL_APP_PASSWORD = 'test';
});

test('demo login refuses a real account even while demo mode is enabled', async () => {
  const response = await load('app/api/auth/demo-login/route.ts').POST(request({ role: 'teacher', email: identities.teacher.email }, ''));
  assert.equal(response.status, 403); assert.equal(tokens.length, 0);
});
test('demo login grants only an exact configured identity and marks its token read-only', async () => {
  identities.demo = { uid: 'demo-t', email: 'adewale.okafor@eduresults.com', email_verified: false };
  records.set('teachers/demo-t', { name: 'Demo', email: identities.demo.email });
  const route = load('app/api/auth/demo-login/route.ts');
  assert.equal((await route.POST(request({ role: 'teacher', email: identities.demo.email }, ''))).status, 200);
  assert.deepEqual(tokens, [{ uid: 'demo-t', claims: { demo: true } }]);
  process.env.ENABLE_DEMO_LOGIN = 'false';
  assert.equal((await route.POST(request({ role: 'teacher', email: identities.demo.email }, ''))).status, 403);
});
test('profile endpoint rejects teacher self-promotion without an access key', async () => {
  const response = await load('app/api/create-profile/route.ts').POST(request({ idToken: 'parent', role: 'teacher', profileData: { name: 'Intruder', className: 'JSS 2' } }, ''));
  assert.equal(response.status, 403); assert(!records.has('teachers/p1'));
});
test('teacher admission consumes a key atomically and prevents reuse/case-variant class collisions', async () => {
  identities.new = { uid: 'new', email: 'new@example.test', email_verified: false };
  records.set('accessKeys/123456', { used: false });
  const route = load('app/api/create-profile/route.ts');
  const body = { idToken: 'new', role: 'teacher', accessKey: '123456', profileData: { name: 'New Teacher', className: 'JSS 2' } };
  assert.equal((await route.POST(request(body, ''))).status, 200);
  assert.equal(records.get('accessKeys/123456').usedBy, 'new');
  identities.other = { uid: 'other', email: 'other@example.test' };
  records.set('accessKeys/654321', { used: false });
  assert.equal((await route.POST(request({ ...body, idToken: 'other', accessKey: '654321', profileData: { name: 'Other', className: 'jss 2' } }, ''))).status, 409);
  assert.equal(records.get('accessKeys/654321').used, false);
  assert(!records.has('teachers/other'));
});
test('concurrent registrations cannot consume the same teacher key', async () => {
  records.set('accessKeys/123456', { used: false });
  identities.a = { uid: 'a', email: 'a@example.test' }; identities.b = { uid: 'b', email: 'b@example.test' };
  const route = load('app/api/create-profile/route.ts');
  const responses = await Promise.all(['a', 'b'].map(id => route.POST(request({ idToken: id, role: 'teacher', accessKey: '123456', profileData: { name: id, className: id } }, ''))));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 403]);
});
test('sessions reject unverified parents and clear the opposite portal on successful login', async () => {
  const route = load('app/api/session/route.ts');
  identities.parent.email_verified = false;
  assert.equal((await route.POST(request({ idToken: 'parent', role: 'parent' }, ''))).status, 403);
  identities.parent.email_verified = true;
  const response = await route.POST(request({ idToken: 'parent', role: 'parent' }, 'teacher-token=teacher'));
  assert.equal(response.status, 200); assert.equal(response.cookies.get('teacher-token').value, '');
  assert.equal(response.cookies.get('parent-token').value, 'parent');
});
test('session resolution rejects ambiguity and identity/profile mismatches', async () => {
  const { verifySession } = load('lib/verifySession.ts');
  assert.equal(await verifySession(request({}, 'teacher-token=teacher; parent-token=parent')), null);
  records.get('parents/p1').email = 'someone-else@example.test';
  assert.equal(await verifySession(request({}, 'parent-token=parent'), 'parent'), null);
});
test('parent child lookup uses authenticated email and refuses teacher sessions', async () => {
  seedClass(); const route = load('app/api/get-children/route.ts');
  assert.equal((await route.POST(request({ email: 'parent@example.test' }))).status, 401);
  const response = await route.POST(request({ email: 'someone-else@example.test' }, 'parent-token=parent'));
  assert.equal(response.status, 200); assert.equal((await response.json()).children.length, 2);
});
test('result saves verify ownership, recompute grades, preserve historical fields, and return to draft', async () => {
  seedClass(); const ref = `results/s1/terms/${key}`;
  records.set(ref, { ...records.get(ref), published: true, publishedAt: 'old', promotionStatus: 'Promoted', className: 'Historic', position: 1, totalStudents: 2 });
  const route = load('app/api/teacher/results/route.ts');
  const body = { studentId: 's1', year: '2026-2027', term: 'First Term', scores: score(45), remark: 'Updated' };
  assert.equal((await route.POST(request(body))).status, 200);
  const result = records.get(ref);
  assert.equal(result.published, false); assert.equal(result.position, null); assert.equal(result.className, 'Historic');
  assert.equal(result.parentEmail, 'parent@example.test'); assert.equal(result.scores[0].grade, 'E'); assert.equal(result.revision, 2);
  assert.equal((await route.POST(request({ ...body, studentId: 'other' }))).status, 403);
  assert.equal((await route.POST(request({ ...body, scores: [{ subject: 'Maths', ca: 99, exam: 1 }] }))).status, 400);
});
test('third-term preview save preserves promotion status unless explicitly changed', async () => {
  seedClass(); const ref = 'results/s1/terms/2026-2027-Third Term';
  records.set(ref, { scores: score(45), promotionStatus: 'Promoted', teacherId: 't1', published: true });
  assert.equal((await load('app/api/teacher/results/route.ts').POST(request({ studentId: 's1', term: 'Third Term', year: '2026-2027', scores: score(50), remark: '' }))).status, 200);
  assert.equal(records.get(ref).promotionStatus, 'Promoted');
});
test('demo sessions cannot save results, archive students, or publish', async () => {
  seedClass(); identities.teacher.demo = true;
  // A real email carrying an unexpected demo claim is not a permitted demo identity.
  const routes = [load('app/api/teacher/results/route.ts'), load('app/api/teacher/students/route.ts'), load('app/api/publish-results/route.ts')];
  for (const route of routes) assert.notEqual((await route.POST(request({}))).status, 200);
  identities.teacher.email = 'adewale.okafor@eduresults.com'; records.get('teachers/t1').email = identities.teacher.email;
  for (const route of routes) assert.equal((await route.POST(request({}))).status, 403);
});
test('student archival is atomic with its audit, and cannot archive another teacher student', async () => {
  seedClass(); const route = load('app/api/teacher/students/route.ts');
  assert.equal((await route.DELETE(request({ studentId: 'other' }, undefined, 'DELETE'))).status, 404);
  assert.equal((await route.DELETE(request({ studentId: 's1' }, undefined, 'DELETE'))).status, 200);
  assert(!records.has('teachers/t1/students/s1')); assert(records.has('orphanedStudents/s1'));
  assert([...records.values()].some(v => v.action === 'student_removed' && v.actorId === 't1'));
});
test('parent link edits do not trust a supplied actor or teacher ID', async () => {
  seedClass(); const response = await load('app/api/teacher/students/route.ts').PATCH(request({ studentId: 's1', name: 'Student One', parentEmail: ' NEW@example.test ', teacherId: 'victim', actorId: 'victim' }, undefined, 'PATCH'));
  assert.equal(response.status, 200); assert.equal(records.get('teachers/t1/students/s1').parentEmail, 'new@example.test');
  const audit = [...records.values()].find(v => v.action === 'student_email_updated'); assert.equal(audit.actorId, 't1');
});
test('publishing a subset ranks against the entire class and retries without duplicate emails', async () => {
  seedClass(); const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1', 's1'], term: 'First Term', year: '2026-2027' };
  assert.equal((await route.POST(request(body))).status, 200);
  assert.equal(records.get(`results/s1/terms/${key}`).position, 2); assert.equal(records.get(`results/s1/terms/${key}`).totalStudents, 2);
  assert.equal(records.get(`results/s2/terms/${key}`).published, false); assert.equal(mails.length, 1);
  assert.equal((await route.POST(request(body))).status, 200); assert.equal(mails.length, 1);
  assert.equal([...records.values()].filter(v => v.action === 'results_published').length, 1);
});
test('failed notification does not undo publication and a retry delivers it once', async () => {
  seedClass(); failMail = true; const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  const first = await route.POST(request(body)); assert.equal(first.status, 200); assert.equal((await first.json()).failed, 1);
  assert.equal(records.get(`results/s1/terms/${key}`).published, true);
  failMail = false; assert.equal((await route.POST(request(body))).status, 200); assert.equal(mails.length, 1);
});
test('queued emails are cancelled after the parent link changes', async () => {
  seedClass(); failMail = true;
  await load('app/api/publish-results/route.ts').POST(request({ studentIds: ['s1'], term: 'First Term', year: '2026-2027' }));
  records.get('teachers/t1/students/s1').parentEmail = 'new@example.test'; failMail = false;
  const ids = [...records.keys()].filter(p => p.startsWith('resultNotifications/')).map(p => p.split('/').at(-1));
  await load('lib/notifications.ts').deliverResultNotifications(ids);
  assert.equal(mails.length, 0); assert.equal(records.get(`resultNotifications/${ids[0]}`).status, 'cancelled');
});
test('terminal notification states survive a delayed former-guardian worker', async () => {
  seedClass(); const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  await route.POST(request(body));
  const [jobPath] = [...records.keys()].filter(path => path.startsWith('resultNotifications/'));
  const jobId = jobPath.split('/').at(-1);
  records.get('teachers/t1/students/s1').parentEmail = 'second@example.test';
  await load('lib/notifications.ts').deliverResultNotifications([jobId]);
  assert.equal(records.get(jobPath).status, 'sent');
  records.get(jobPath).status = 'sending';
  const unresolved = await load('lib/notifications.ts').deliverResultNotifications([jobId]);
  assert.equal(records.get(jobPath).status, 'sending');
  assert.equal(unresolved.notificationPending, true);
});
test('republishing after a guardian change cancels the stale job and notifies the current guardian', async () => {
  seedClass(); failMail = true; const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  await route.POST(request(body));
  const oldJob = [...records.keys()].find(p => p.startsWith('resultNotifications/'));
  records.get('teachers/t1/students/s1').parentEmail = 'new@example.test';
  failMail = false;
  const response = await route.POST(request(body));
  assert.equal(response.status, 200); assert.equal(mails.length, 1); assert.equal(mails[0].to, 'new@example.test');
  assert.equal(records.get(oldJob).status, 'cancelled');
  assert([...records.entries()].some(([path, value]) => path !== oldJob && path.startsWith('resultNotifications/') && value.email === 'new@example.test' && value.status === 'sent'));
});
test('SMTP success with an unconfirmed receipt is not reported failed or retried automatically', async () => {
  seedClass(); failNotificationReceipt = true; const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  const first = await route.POST(request(body)); const outcome = await first.json();
  assert.equal(mails.length, 1); assert.equal(outcome.failed, 0); assert.equal(outcome.notificationPending, true); assert.deepEqual(outcome.unconfirmedEmails, ['parent@example.test']);
  failNotificationReceipt = false;
  const retry = await route.POST(request(body));
  const retryOutcome = await retry.json();
  assert.equal(mails.length, 1, 'an indeterminate SMTP receipt must require reconciliation rather than automatic duplicate delivery');
  assert.equal(retryOutcome.notificationPending, true, 'an unresolved SMTP receipt must remain visible on later publication attempts');
  assert.deepEqual(retryOutcome.unconfirmedEmails, ['parent@example.test']);
});
test('publication reports a queue outage as pending and the teacher UI treats it as a warning', async () => {
  seedClass(); failNotificationQueue = true;
  const response = await load('app/api/publish-results/route.ts').POST(request({ studentIds: ['s1'], term: 'First Term', year: '2026-2027' }));
  const outcome = await response.json();
  assert.equal(response.status, 200); assert.equal(outcome.notificationPending, true); assert.equal(outcome.failed, 0);
  const page = fs.readFileSync(path.join(root, 'app/teacher/(protected)/results/page.tsx'), 'utf8');
  const pendingBranch = page.indexOf('if (data.notificationPending)');
  const successBranch = page.indexOf('if (data.mailerConfigured)');
  assert(pendingBranch >= 0 && successBranch >= 0 && pendingBranch < successBranch);
});
test('restoring a former guardian reactivates only their definitively unsent notification', async () => {
  seedClass(); failMail = true; const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  await route.POST(request(body));
  records.get('teachers/t1/students/s1').parentEmail = 'second@example.test';
  await route.POST(request(body));
  records.get('teachers/t1/students/s1').parentEmail = 'parent@example.test';
  failMail = false;
  const response = await route.POST(request(body));
  assert.equal(response.status, 200);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'parent@example.test');
  const jobs = [...records.values()].filter(value => value.studentId === 's1');
  assert.equal(jobs.find(value => value.email === 'parent@example.test').status, 'sent');
  assert.equal(jobs.find(value => value.email === 'second@example.test').status, 'cancelled');
});
test('publication refuses foreign students and an audit failure leaves results unpublished', async () => {
  seedClass(); const route = load('app/api/publish-results/route.ts');
  const body = { studentIds: ['s1'], term: 'First Term', year: '2026-2027' };
  assert.equal((await route.POST(request({ ...body, studentIds: ['foreign'] }))).status, 403);
  failAudit = true; assert.equal((await route.POST(request(body))).status, 500);
  assert.equal(records.get(`results/s1/terms/${key}`).published, false); assert.equal(mails.length, 0);
});
test('arbitrary browser audit submissions are refused', async () => {
  assert.equal((await load('app/api/admin/audit/route.ts').POST(request({ action: 'student_removed', teacherId: 'victim' }, 'parent-token=parent'))).status, 405);
});
test('reassignment moves access ownership without overwriting historical authorship', async () => {
  seedClass();
  const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test', expiresAt: new Date(Date.now() + 60000).toISOString() });
  records.set('teachers/t2', { email: 'other@example.test', name: 'New Teacher', className: 'JSS 2' });
  records.set('orphanedStudents/s1', { ...records.get('teachers/t1/students/s1'), originalTeacherName: 'Original' });
  records.delete('teachers/t1/students/s1');
  const response = await load('app/api/admin/orphaned/assign/route.ts').POST(request({ studentId: 's1', teacherId: 't2' }, 'admin-token=admin'));
  assert.equal(response.status, 200);
  assert.equal(records.get(`results/s1/terms/${key}`).teacherId, 't1');
  assert.equal(records.get(`results/s1/terms/${key}`).ownerTeacherId, 't2');
  assert(records.has('teachers/t2/students/s1')); assert(!records.has('orphanedStudents/s1'));
});
test('admin logout removes the stored session rather than only clearing the browser cookie', async () => {
  const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test', expiresAt: new Date(Date.now() + 60000).toISOString() });
  const response = await load('app/api/session/route.ts').DELETE(request({}, 'admin-token=admin', 'DELETE'));
  assert.equal(response.status, 200); assert(!records.has(`adminSessions/${hash}`));
});
test('admin logout expires the browser cookie even when session-store cleanup fails', async () => {
  const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test' }); failSessionDelete = true;
  const response = await load('app/api/session/route.ts').DELETE(request({}, 'admin-token=admin', 'DELETE'));
  assert.equal(response.status, 200); assert.equal(response.cookies.get('admin-token').value, '');
  assert.equal((await response.json()).adminSessionRevoked, false); assert(records.has(`adminSessions/${hash}`));
});
test('legacy demo-admin sessions remain read-only and are refused when demos are disabled', async () => {
  const hash = require('node:crypto').createHash('sha256').update('demo-admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'demo.admin@eduresults.com', expiresAt: new Date(Date.now() + 60000).toISOString() });
  const { verifyAdminSession } = load('lib/verifyAdminSession.ts');
  assert.equal((await verifyAdminSession('demo-admin')).isDemo, true);
  process.env.ENABLE_DEMO_LOGIN = 'false';
  assert.equal(await verifyAdminSession('demo-admin'), null);
});
test('score validation rejects nonfinite, empty, duplicate and invalid ranges; tied ranks are consistent', () => {
  const { validateScores, rankResults, getGrade } = load('lib/results.ts');
  for (const rows of [[], [{ subject: 'Maths', ca: NaN, exam: 10 }], [{ subject: 'Maths', ca: 1, exam: Infinity }], [...score(40), ...score(40)]]) assert.throws(() => validateScores(rows));
  assert.equal(getGrade(39.99), 'F'); assert.equal(getGrade(40), 'E'); assert.equal(getGrade(80), 'A');
  assert.deepEqual([...rankResults([{ id: 'a', scores: score(90) }, { id: 'b', scores: score(90) }, { id: 'c', scores: score(40) }])], [['a', 1], ['b', 1], ['c', 3]]);
  assert.deepEqual([...rankResults([
    { id: 'fraction-a', scores: [{ subject: 'Maths', ca: 0.1, exam: 0 }, { subject: 'English', ca: 0.2, exam: 0 }] },
    { id: 'fraction-b', scores: [{ subject: 'Maths', ca: 0.3, exam: 0 }, { subject: 'English', ca: 0, exam: 0 }] },
  ])], [['fraction-a', 1], ['fraction-b', 1]]);
});

test('admin self-registration is unique and atomic with its audit entry', async () => {
  const bcrypt = require('bcryptjs');
  records.set('adminConfig/credentials', { accessKey: await bcrypt.hash('admin-access', 4) });
  const route = load('app/api/admin/register/route.ts');
  const body = { name: 'Admin', email: 'ADMIN@example.test', accessKey: 'admin-access', password: 'password1' };
  const responses = await Promise.all([route.POST(request(body, '')), route.POST(request(body, ''))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.equal([...records.entries()].filter(([path, value]) => path.startsWith('admins/') && value.email === 'admin@example.test').length, 1);
  assert.equal([...records.values()].filter(value => value.action === 'admin_registered').length, 1);

  records = new Map([['adminConfig/credentials', { accessKey: await bcrypt.hash('admin-access', 4) }]]);
  failAudit = true;
  const failed = await route.POST(request({ ...body, email: 'other@example.test' }, ''));
  assert.equal(failed.status, 500); assert.equal([...records.keys()].filter(path => path.startsWith('admins/')).length, 0);
});

test('interrupted self-registration resumes with the same password without deleting or duplicating Auth', async () => {
  const { registerAccount } = load('lib/authFlows.ts');
  failProfileRequest = true;
  await assert.rejects(registerAccount('teacher', ' New@Example.test ', 'password1', { name: 'New', className: 'JSS 2' }, '123456'));
  assert.equal(clientUser.email, 'new@example.test'); assert.equal(signOutCount, 1);
  failProfileRequest = false;
  await registerAccount('teacher', 'new@example.test', 'password1', { name: 'New', className: 'JSS 2' }, '123456');
  assert.equal(signOutCount, 2); assert.equal(fetchCalls.filter(c => c.url === '/api/create-profile').length, 2);
  await assert.rejects(registerAccount('teacher', 'new@example.test', 'wrong-password', { name: 'Impostor' }, '123456'), e => e.code === 'auth/invalid-credential');
});
test('completed profile retries do not overwrite records or consume a second access key', async () => {
  const response = await load('app/api/create-profile/route.ts').POST(request({ idToken: 'teacher', role: 'teacher', profileData: { name: 'Overwrite', className: 'Other' }, accessKey: '123456' }, ''));
  assert.equal(response.status, 200); assert.equal(records.get('teachers/t1').name, 'Teacher');
  assert.equal([...records.keys()].filter(k => k.startsWith('auditLog/')).length, 0);
});
test('verification delivery failure preserves the account and always signs out', async () => {
  const { registerAccount, loginAccount } = load('lib/authFlows.ts');
  failVerification = { code: 'auth/too-many-requests' };
  await assert.rejects(registerAccount('parent', 'parent@example.test', 'password1', { name: 'Parent' }), /account is saved/);
  assert.equal(signOutCount, 1);
  await assert.rejects(loginAccount('parent', 'parent@example.test', 'password1'), /recently requested/);
  assert.equal(signOutCount, 2); assert(!fetchCalls.some(c => c.url === '/api/session' && c.method === 'POST'));
});
test('password reset normalizes inboxes and does not reveal missing accounts', async () => {
  const { requestPasswordReset } = load('lib/authFlows.ts');
  failReset = { code: 'auth/user-not-found' }; await requestPasswordReset(' Unknown@Example.test ');
  assert.deepEqual(resetCalls, ['unknown@example.test']);
  failReset = { code: 'auth/network-request-failed' }; await assert.rejects(requestPasswordReset('unknown@example.test'));
});
test('admin creation resumes an Auth-only account after a transaction failure without changing its password', async () => {
  const { createManagedAccount } = load('lib/accountManagement.ts');
  const input = { firstName: 'New', lastName: 'Parent', email: ' NEW@example.test ', password: 'original-password' };
  failAudit = true; await assert.rejects(createManagedAccount('parent', input, 'admin@example.test'));
  assert.equal(authUsers.size, 1); assert(![...records.keys()].some(k => k.startsWith('parents/managed_')));
  failAudit = false; const result = await createManagedAccount('parent', { ...input, password: 'different-password' }, 'admin@example.test');
  assert.equal(authUsers.size, 1); assert.equal(authUsers.get(result.uid).password, 'original-password');
  assert.equal(records.get(`parents/${result.uid}`).email, 'new@example.test');
  await createManagedAccount('parent', input, 'admin@example.test');
  assert.equal([...records.values()].filter(v => v.action === 'parent_created').length, 1);
});
test('admin creation refuses to adopt a different existing account with the same email', async () => {
  authUsers.set('existing-user', { uid: 'existing-user', email: 'existing@example.test' });
  await assert.rejects(load('lib/accountManagement.ts').createManagedAccount('parent', { firstName: 'Other', lastName: 'User', email: 'existing@example.test', password: 'password1' }, 'admin@example.test'), e => e.status === 409);
  assert.equal(authUsers.size, 1);
});
test('teacher deletion archives and audits atomically, with retryable Auth cleanup', async () => {
  seedClass(); authUsers.set('t1', identities.teacher); records.set('classAssignments/jss%201', { teacherId: 't1' });
  const { removeManagedAccount } = load('lib/accountManagement.ts');
  failAuthDelete = true;
  assert.equal((await removeManagedAccount('teacher', 't1', 'admin@example.test')).authCleanupPending, true);
  assert(!records.has('teachers/t1')); assert(records.has('orphanedStudents/s1')); assert(!records.has('classAssignments/jss%201'));
  failAuthDelete = false;
  assert.equal((await removeManagedAccount('teacher', 't1', 'admin@example.test')).authCleanupPending, false);
  assert.equal([...records.values()].filter(v => v.action === 'teacher_removed').length, 1); assert(!authUsers.has('t1'));
});
test('failed deletion audit leaves teacher, students, and Auth untouched', async () => {
  seedClass(); authUsers.set('t1', identities.teacher); failAudit = true;
  await assert.rejects(load('lib/accountManagement.ts').removeManagedAccount('teacher', 't1', 'admin@example.test'));
  assert(records.has('teachers/t1')); assert(records.has('teachers/t1/students/s1')); assert(authUsers.has('t1')); assert(!records.has('orphanedStudents/s1'));
});
test('removed parent identities cannot recreate a profile while Auth cleanup is pending', async () => {
  authUsers.set('p1', identities.parent); failAuthDelete = true;
  await load('lib/accountManagement.ts').removeManagedAccount('parent', 'p1', 'admin@example.test');
  seedClass();
  const response = await load('app/api/create-profile/route.ts').POST(request({ idToken: 'parent', role: 'parent', profileData: { name: 'Parent' } }, ''));
  assert.equal(response.status, 403); assert(!records.has('parents/p1'));
});
test('pending Authentication cleanup remains visible and retryable after the admin page reloads', async () => {
  const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test', expiresAt: new Date(Date.now() + 60000).toISOString() });
  records.set('removedAccounts/pending-parent', { role: 'parent', name: 'Pending Parent', email: 'pending@example.test', authCleanupPending: true });
  const response = await load('app/api/admin/parents/route.ts').GET(request({}, 'admin-token=admin', 'GET'));
  const pending = (await response.json()).parents.find(parent => parent.id === 'pending-parent');
  assert.equal(pending.authCleanupPending, true); assert.equal(pending.name, 'Pending Parent');
  authUsers.set('pending-parent', { uid: 'pending-parent', email: 'pending@example.test' });
  const retried = await load('app/api/admin/parents/route.ts').DELETE(request({ parentId: 'pending-parent' }, 'admin-token=admin', 'DELETE'));
  assert.equal(retried.status, 200); assert.equal((await retried.json()).authCleanupPending, false); assert(!authUsers.has('pending-parent'));
});
test('parent and teacher report data agree on historical identity, grades and the published rank', async () => {
  seedClass(); const ref = `results/s1/terms/${key}`;
  records.set(ref, { ...records.get(ref), published: true, className: 'Historic Class', teacherName: 'Original Teacher', position: 5, totalStudents: 30 });
  const { loadTeacherReports, loadParentReport } = load('lib/reportClient.ts');
  const teacher = (await loadTeacherReports('t1', key)).find(r => r.studentId === 's1');
  const parent = await loadParentReport('s1', key);
  assert.deepEqual(teacher, parent); assert.equal(parent.className, 'Historic Class'); assert.equal(parent.teacherName, 'Original Teacher');
  assert.equal(parent.position, '5th'); assert.equal(parent.totalStudents, 30); assert.equal(parent.scores[0].grade, 'E');
});
test('draft reports calculate a provisional rank without using stale published positions', async () => {
  seedClass(); records.get(`results/s1/terms/${key}`).position = 1;
  const { loadTeacherReports, loadParentReport } = load('lib/reportClient.ts');
  const report = (await loadTeacherReports('t1', key)).find(r => r.studentId === 's1');
  assert.equal(report.position, '2nd'); assert.equal(report.totalStudents, 2);
  assert.equal(await loadParentReport('s1', key), null);
  records.get(`results/s1/terms/${key}`).published = true; deniedClientPath = `results/s1/terms/${key}`;
  assert.equal(await loadParentReport('s1', key), null);
});
test('CSV, spreadsheet and PDF export the same validated scores and historical class', async () => {
  seedClass(); const report = (await load('lib/reportClient.ts').loadTeacherReports('t1', key))[0];
  const { exportResult } = load('lib/exportResults.ts');
  const data = { ...report, className: 'Historic Class', remark: 'Good\rProgress', scores: [{ subject: 'Maths', ca: 20, exam: 25, total: 999, grade: 'A' }] };
  await exportResult(data, 'csv');
  const csv = await downloadedBlob.text(); assert(csv.includes('Class,Historic Class')); assert(csv.includes('Maths,20,25,45,E')); assert(!csv.includes('999'));
  assert.deepEqual(parseCsv(csv).find(row => row[0] === "Teacher's Remark"), ["Teacher's Remark", 'Good\rProgress']);
  assert.equal(downloadedFilename, `${data.studentName}-${data.term}-${data.year}.csv`);
  await exportResult(data, 'xlsx'); assert(exportRows.some(row => JSON.stringify(row) === JSON.stringify(['Maths', 20, 25, 45, 'E']))); assert.equal(exportFilename, `${data.studentName}-${data.term}-${data.year}.xlsx`);
  await exportResult(data, 'pdf'); assert.deepEqual(pdfRows, [['Maths', 20, 25, 45, 'E']]); assert(pdfText.includes('Historic Class'));
});
test('bulk export preserves numeric zero scores and protects spreadsheet formula text', async () => {
  seedClass(); const report = (await load('lib/reportClient.ts').loadTeacherReports('t1', key))[0];
  const { exportClassResults } = load('lib/exportResults.ts');
  await exportClassResults([{ ...report, studentName: '=1+1', scores: [{ subject: 'Maths', ca: 0, exam: 0, total: 50, grade: 'D' }] }], 'csv');
  const csv = await downloadedBlob.text(); assert(csv.includes("'=1+1,0,0,"));
  await exportClassResults([{ ...report, studentName: '=1+1', scores: [{ subject: 'Maths', ca: 0, exam: 0, total: 50, grade: 'D' }] }], 'xlsx');
  assert.deepEqual(exportRows[1].slice(0, 3), ['=1+1', 0, 0]); assert.match(exportFilename, /^Class-Results-.+\.xlsx$/);
  const XLSX = require('xlsx');
  const reopened = XLSX.read(XLSX.write(exportWorkbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer', cellFormula: true });
  const sheet = reopened.Sheets['Class Results'];
  assert.deepEqual({ value: sheet.A2.v, type: sheet.A2.t, formula: sheet.A2.f }, { value: '=1+1', type: 's', formula: undefined });
  assert.deepEqual({ value: sheet.B2.v, type: sheet.B2.t }, { value: 0, type: 'n' });
});
test('parent result links expose only an encoded opaque student identifier', () => {
  const dashboard = fs.readFileSync(path.join(root, 'app/parent/(protected)/dashboard/page.tsx'), 'utf8');
  const results = fs.readFileSync(path.join(root, 'app/parent/(protected)/results/page.tsx'), 'utf8');
  assert(dashboard.includes('studentId=${encodeURIComponent(child.id)}'));
  assert(!dashboard.includes('&class=') && !dashboard.includes('&name='));
  assert(!results.includes('params.get("class")') && !results.includes('params.get("name")'));
});
test('sensitive client data uses memory cache and logout clears protected queries', () => {
  const firebase = fs.readFileSync(path.join(root, 'lib/firebase.ts'), 'utf8');
  const navbar = fs.readFileSync(path.join(root, 'components/Navbar.tsx'), 'utf8');
  const timeout = fs.readFileSync(path.join(root, 'hooks/useSessionTimeout.ts'), 'utf8');
  const dashboard = fs.readFileSync(path.join(root, 'app/teacher/(protected)/dashboard/page.tsx'), 'utf8');
  const session = fs.readFileSync(path.join(root, 'lib/completeLogout.ts'), 'utf8');
  const provider = fs.readFileSync(path.join(root, 'components/QueryProvider.tsx'), 'utf8');
  assert(firebase.includes('memoryLocalCache()')); assert(firebase.includes('clearIndexedDbPersistence(db)')); assert(!firebase.includes('persistentLocalCache'));
  for (const source of [navbar, timeout, dashboard]) assert(source.includes('completeClientLogout'));
  assert(session.includes('queryClient.clear()'));
  assert(session.includes('broadcastSessionEnd(logoutMarker)'));
  assert(session.includes('window.location.replace("/")'));
  assert(dashboard.includes('onClick={() => completeClientLogout(queryClient)}'));
  assert(navbar.includes('role === "admin" || Boolean(user)'));
  assert(provider.includes('subscribeToSessionEnd'));
  assert(!provider.includes('markClientSessionEnded'));
  assert(fs.readFileSync(path.join(root, 'components/ProtectedHistoryGuard.tsx'), 'utf8').includes('subscribeToSessionChange'));
});
test('client logout verifies the server response and persists a recoverable origin-wide terminal marker', async () => {
  const { broadcastSessionEnd, clearClientSessionEnded, deleteServerSession, hasClientSessionEnded, markClientSessionEnded, subscribeToSessionEnd } = load('lib/clientSession.ts');
  global.fetch = async () => Response.json({ error: 'failed' }, { status: 500 });
  await assert.rejects(deleteServerSession(1), /did not confirm logout/);
  global.fetch = async () => Response.json({ success: true, adminSessionRevoked: false });
  assert.equal(await deleteServerSession(1), false);
  const previousWindow = global.window;
  global.window = {};
  Object.defineProperty(global.window, 'localStorage', { get() { throw Error('storage denied'); } });
  try { assert.equal(broadcastSessionEnd(), false); } finally { global.window = previousWindow; }
  let storageListenerAdded = false;
  global.window = {
    BroadcastChannel: class { constructor() { throw Error('channel denied'); } },
    addEventListener(type) { if (type === 'storage') storageListenerAdded = true; },
    removeEventListener() {},
  };
  try { const unsubscribe = subscribeToSessionEnd(() => {}); assert.equal(storageListenerAdded, true); unsubscribe(); }
  finally { global.window = previousWindow; }

  const sessionStorage = new Map();
  const localStorage = new Map();
  const storageApi = storage => ({ getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) });
  global.window = { sessionStorage: storageApi(sessionStorage), localStorage: storageApi(localStorage) };
  try {
    markClientSessionEnded();
    assert.equal(hasClientSessionEnded(), true);
    sessionStorage.clear();
    assert.equal(hasClientSessionEnded(), true, 'a newly opened tab must inherit the failed-logout marker');
    clearClientSessionEnded();
    assert.equal(hasClientSessionEnded(), false, 'a confirmed new login may clear both markers');
  }
  finally { global.window = previousWindow; }
});
test('a delayed older logout cannot end a newer confirmed login', () => {
  const { broadcastSessionEnd, clearClientSessionEnded, hasClientSessionEnded, markClientSessionEnded } = load('lib/clientSession.ts');
  const sessionStorage = new Map(); const localStorage = new Map();
  const storageApi = storage => ({ getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) });
  const previousWindow = global.window;
  global.window = { sessionStorage: storageApi(sessionStorage), localStorage: storageApi(localStorage) };
  try {
    const oldLogout = markClientSessionEnded();
    clearClientSessionEnded();
    assert.equal(broadcastSessionEnd(oldLogout), true);
    assert.equal(hasClientSessionEnded(), false);
  } finally { global.window = previousWindow; }
});
test('login and logout cookie mutations use one origin-wide browser lock', () => {
  const clientSession = fs.readFileSync(path.join(root, 'lib/clientSession.ts'), 'utf8');
  const logout = fs.readFileSync(path.join(root, 'lib/completeLogout.ts'), 'utf8');
  const flows = fs.readFileSync(path.join(root, 'lib/authFlows.ts'), 'utf8');
  const adminLogin = fs.readFileSync(path.join(root, 'app/admin/login/page.tsx'), 'utf8');
  assert(clientSession.includes('navigator.locks.request("eduresults-session-mutation"'));
  assert(logout.includes('withClientSessionMutation(revokeSession)'));
  assert(flows.includes('withClientSessionMutation(async () =>'));
  assert(adminLogin.includes('withClientSessionMutation(async () =>'));
  assert(logout.indexOf('hideProtectedDocument()') < logout.indexOf('withClientSessionMutation(revokeSession)'));
  assert(logout.includes('catch { await revokeSession(); }'));
});
test('a delayed logout event is ignored after a newer login clears its marker', () => {
  const { clearClientSessionEnded, markClientSessionEnded, subscribeToSessionEnd } = load('lib/clientSession.ts');
  const localStorage = new Map();
  const storageApi = { getItem: key => localStorage.get(key) ?? null, setItem: (key, value) => localStorage.set(key, value), removeItem: key => localStorage.delete(key) };
  let messageHandler; let ended = 0;
  const previousWindow = global.window;
  global.window = {
    localStorage: storageApi,
    BroadcastChannel: class { addEventListener(_, handler) { messageHandler = handler; } removeEventListener() {} close() {} },
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const unsubscribe = subscribeToSessionEnd(() => ended++);
    const oldMarker = markClientSessionEnded();
    clearClientSessionEnded();
    messageHandler({ data: oldMarker });
    assert.equal(ended, 0);
    const currentMarker = markClientSessionEnded();
    messageHandler({ data: currentMarker });
    assert.equal(ended, 1);
    unsubscribe();
  } finally { global.window = previousWindow; }
});
test('teacher profiles are readable only by their owning teacher identity', () => {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const parentReport = fs.readFileSync(path.join(root, 'lib/reportClient.ts'), 'utf8');
  assert(rules.includes('allow get: if teacher(id);'));
  assert(!parentReport.includes('getDoc(doc(db, "teachers", result.teacherId))'));
});
test('protected history restoration fails closed and revalidates the exact principal', async () => {
  const { isProtectedSessionCurrent, shouldRevalidateRestoredPage } = load('lib/protectedHistory.ts');
  assert.equal(shouldRevalidateRestoredPage(true, 'navigate', false), true);
  assert.equal(shouldRevalidateRestoredPage(false, 'back_forward', false), true);
  assert.equal(shouldRevalidateRestoredPage(false, 'navigate', true), true);
  assert.equal(shouldRevalidateRestoredPage(false, 'navigate', false), false);
  let request;
  const teacher = await isProtectedSessionCurrent('teacher', 'teacher-1', async (url, options) => {
    request = { url, options };
    return Response.json({ role: 'teacher', uid: 'teacher-1' });
  });
  assert.equal(teacher, true);
  assert.equal(request.url, '/api/auth/me');
  assert.equal(request.options.cache, 'no-store');
  assert.equal(request.options.credentials, 'include');
  assert(request.options.signal instanceof AbortSignal);
  assert.equal(await isProtectedSessionCurrent('teacher', 'teacher-1', async () => Response.json({ role: 'teacher', uid: 'teacher-2' })), false);
  assert.equal(await isProtectedSessionCurrent('parent', 'parent-1', async () => Response.json({ role: 'teacher', uid: 'parent-1' })), false);
  assert.equal(await isProtectedSessionCurrent('admin', 'Admin@Example.com', async () => Response.json({ authenticated: true, email: 'admin@example.com' })), true);
  assert.equal(await isProtectedSessionCurrent('admin', 'first@example.com', async () => Response.json({ authenticated: true, email: 'second@example.com' })), false);
  assert.equal(await isProtectedSessionCurrent('admin', 'admin@example.com', async () => Response.json({ authenticated: false }, { status: 401 })), false);
  assert.equal(await isProtectedSessionCurrent('teacher', 'teacher-1', async () => { throw Error('offline'); }), false);
  const guard = fs.readFileSync(path.join(root, 'components/ProtectedHistoryGuard.tsx'), 'utf8');
  assert(guard.includes('window.addEventListener("pagehide"'));
  assert(guard.includes('window.addEventListener("pageshow"'));
  assert(guard.includes('window.addEventListener("focus"'));
  assert(guard.includes('subscribeToSessionChange(validateRestoredPage)'));
  assert(guard.includes('currentValidation !== validationGeneration'));
  assert(guard.includes('!sessionIsCurrent || hasClientSessionEnded()'));
  const flows = fs.readFileSync(path.join(root, 'lib/authFlows.ts'), 'utf8');
  assert.equal((flows.match(/broadcastSessionChange\(\)/g) ?? []).length, 4);
  assert(guard.includes('window.location.replace("/")'));
  for (const [role, file] of [['teacher', 'app/teacher/(protected)/layout.tsx'], ['parent', 'app/parent/(protected)/layout.tsx'], ['admin', 'app/admin/(protected)/layout.tsx']]) {
    const layout = fs.readFileSync(path.join(root, file), 'utf8');
    assert(layout.includes(`<ProtectedHistoryGuard role="${role}" principal={`));
  }
});
test('demo identities have one application registry and diagnostics expose aggregate health only', () => {
  assert(!fs.existsSync(path.join(root, 'scripts/check-babatunde.ts')));
  const consumers = [
    'lib/policies.ts', 'app/parent/login/page.tsx', 'app/teacher/login/page.tsx',
    'app/api/demo-parent-counts/route.ts', 'scripts/demo-audit.ts', 'scripts/demo-fix.ts',
  ].map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  for (const source of consumers) assert(source.includes('demoAccounts'));
  const registry = fs.readFileSync(path.join(root, 'lib/demoAccounts.ts'), 'utf8');
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const registryEmails = [...registry.matchAll(/email:\s*"([^"]+)"/g)].map(match => match[1]).sort();
  const rulesDemoBlock = rules.match(/function demo\(\)[\s\S]*?function verified/)?.[0] ?? '';
  const rulesEmails = [...rulesDemoBlock.matchAll(/'([^']+@[^']+)'/g)].map(match => match[1]).sort();
  assert.deepEqual(rulesEmails, registryEmails, 'Firestore Rules demo allowlist must match lib/demoAccounts.ts');
  const audit = fs.readFileSync(path.join(root, 'scripts/demo-audit.ts'), 'utf8');
  assert(audit.includes('account: `${role}-${index + 1}`'));
  assert(audit.includes('console.log(JSON.stringify(report, null, 2))'));
  assert(!audit.includes('console.log(account.email)') && !audit.includes('console.log(account.name)'));
  const fix = fs.readFileSync(path.join(root, 'scripts/demo-fix.ts'), 'utf8');
  assert(!fix.includes('collectionGroup("students")'));
  assert(fix.includes('auth.getUserByEmail(teacher.email)'));
  assert(fix.includes('!candidateForMubarak && pe === ""'));
  assert(fix.includes('db.runTransaction'));
  assert(fix.includes('legacyEmails.some'));
  assert(!fix.includes('currentEmail.includes("chukwudum")'));
});
test('latest-term selection understands full academic years and real term order', () => {
  const { newestTerm, parseTermKey } = load('lib/reportData.ts');
  assert.equal(newestTerm(['2025-2026-Third Term', '2026-2027-First Term', '2026-2027-Third Term', '2026-2027-Second Term', 'bad']), '2026-2027-Third Term');
  assert.deepEqual(parseTermKey('2026-2027-Second Term'), { year: '2026-2027', term: 'Second Term' });
  assert.throws(() => parseTermKey('2026-2029-First Term'));
});
test('class reassignment uses case-insensitive reservations and rolls back on audit failure', async () => {
  const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test', expiresAt: new Date(Date.now() + 60000).toISOString() });
  records.set('teachers/t2', { name: 'Other', email: 'other@example.test', className: 'JSS 2' });
  records.set('classAssignments/jss%201', { teacherId: 't1' });
  const route = load('app/api/admin/teachers/class-name/route.ts');
  assert.equal((await route.POST(request({ teacherId: 't1', className: 'jss 2' }, 'admin-token=admin'))).status, 409);
  failAudit = true;
  assert.equal((await route.POST(request({ teacherId: 't1', className: 'JSS 3' }, 'admin-token=admin'))).status, 500);
  assert.equal(records.get('teachers/t1').className, 'JSS 1'); assert(records.has('classAssignments/jss%201')); assert(!records.has('classAssignments/jss%203'));
  failAudit = false;
  assert.equal((await route.POST(request({ teacherId: 't1', className: 'JSS 3' }, 'admin-token=admin'))).status, 200);
  assert.equal(records.get('teachers/t1').className, 'JSS 3'); assert(!records.has('classAssignments/jss%201'));
});
test('student reassignment retries do not duplicate audit entries', async () => {
  seedClass(); const hash = require('node:crypto').createHash('sha256').update('admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'admin@example.test', expiresAt: new Date(Date.now() + 60000).toISOString() });
  records.set('teachers/t2', { email: 'other@example.test', name: 'New', className: 'JSS 2' });
  records.set('orphanedStudents/s1', { name: 'Student One', parentEmail: 'parent@example.test', originalTeacherName: 'Original', originalClassName: 'Historic' });
  records.delete('teachers/t1/students/s1');
  const route = load('app/api/admin/orphaned/assign/route.ts');
  assert.equal((await route.POST(request({ studentId: 's1', teacherId: 't2' }, 'admin-token=admin'))).status, 200);
  assert.equal((await route.POST(request({ studentId: 's1', teacherId: 't2' }, 'admin-token=admin'))).status, 200);
  assert.equal([...records.values()].filter(v => v.action === 'student_reassigned').length, 1);
  assert.equal(records.get(`results/s1/terms/${key}`).teacherName, 'Original');
});
test('ordinary and demo sessions cannot call admin account mutations', async () => {
  const routes = [load('app/api/admin/parents/route.ts'), load('app/api/admin/teachers/route.ts')];
  for (const route of routes) assert.equal((await route.POST(request({}))).status, 401);
  const hash = require('node:crypto').createHash('sha256').update('demo-admin').digest('hex');
  records.set(`adminSessions/${hash}`, { adminEmail: 'demo.admin@eduresults.com', expiresAt: new Date(Date.now() + 60000).toISOString() });
  for (const route of routes) {
    assert.equal((await route.POST(request({}, 'admin-token=demo-admin'))).status, 403);
    assert.equal((await route.DELETE(request({}, 'admin-token=demo-admin', 'DELETE'))).status, 403);
  }
});
test('successful login clears old portal state and establishes only the requested role', async () => {
  clientUser = { uid: 'client', email: 'parent@example.test', password: 'password1', emailVerified: true };
  await load('lib/authFlows.ts').loginAccount('parent', ' Parent@Example.test ', 'password1');
  assert.deepEqual(fetchCalls.map(c => c.method), ['DELETE', 'POST']); assert.equal(fetchCalls[1].body.role, 'parent');
  assert.equal(signOutCount, 0);
});
test('interrupted session response signs Firebase out and gives a retryable message', async () => {
  clientUser = { uid: 'client', email: 'parent@example.test', password: 'password1', emailVerified: true };
  global.fetch = async (_, options) => options.method === 'DELETE' ? Response.json({ success: true }) : new Response('<html>gateway error</html>', { status: 502 });
  await assert.rejects(load('lib/authFlows.ts').loginAccount('parent', 'parent@example.test', 'password1'), /response was interrupted/);
  assert.equal(signOutCount, 1);
});
test('class summary uses canonical scores and handles an empty class', async () => {
  seedClass(); records.get(`results/s1/terms/${key}`).scores[0].total = 999;
  const { loadClassSummary } = load('lib/reportClient.ts');
  assert.deepEqual(await loadClassSummary('t1', key), { totalStudents: 2, resultsUploaded: 2, classAverage: 65, highest: 90, lowest: 40 });
  assert.deepEqual(await loadClassSummary('empty', key), { totalStudents: 0, resultsUploaded: 0, classAverage: 0, highest: 0, lowest: 0 });
});
test('recreating a removed managed account uses a fresh identity instead of reviving old tokens', async () => {
  const { createManagedAccount, removeManagedAccount } = load('lib/accountManagement.ts');
  const input = { firstName: 'New', lastName: 'Parent', email: 'new@example.test', password: 'password1' };
  const first = await createManagedAccount('parent', input, 'admin@example.test');
  await removeManagedAccount('parent', first.uid, 'admin@example.test');
  const second = await createManagedAccount('parent', input, 'admin@example.test');
  assert.notEqual(first.uid, second.uid); assert(!authUsers.has(first.uid)); assert(!records.has(`parents/${first.uid}`));
  assert(records.has(`parents/${second.uid}`)); assert(records.has(`removedAccounts/${first.uid}`));
});

for (const demo of [false, true]) {
  test((demo ? 'demo' : 'regular') + ' profile observer waits until session creation completes', async () => {
    clientUser = { uid: 'client', email: 'parent@example.test', password: 'password1', emailVerified: true };
    let finishSession, sessionStarted;
    const started = new Promise(resolve => { sessionStarted = resolve; });
    global.fetch = async (url, options) => {
      if (url === '/api/session' && options.method === 'POST') {
        sessionStarted();
        return new Promise(resolve => { finishSession = () => resolve(Response.json({ success: true })); });
      }
      return Response.json({ customToken: 'demo-token', success: true });
    };
    const flows = load('lib/authFlows.ts');
    const login = demo ? flows.loginDemoAccount('parent', 'parent@example.test') : flows.loginAccount('parent', 'parent@example.test', 'password1');
    await started;
    let profileRequested = false;
    const observer = load('lib/authTransition.ts').waitForAuthTransition().then(() => { profileRequested = true; });
    await Promise.resolve();
    assert.equal(profileRequested, false);
    finishSession(); await login; await observer;
    assert.equal(profileRequested, true); assert.equal(signOutCount, 0);
  });
}

test('failed demo session cleans up Firebase before releasing profile observers', async () => {
  const events = [];
  global.fetch = async (url, options) => {
    if (url === '/api/session' && options.method === 'POST') return Response.json({ error: 'Session rejected' }, { status: 403 });
    return Response.json({ customToken: 'demo-token', success: true });
  };
  const login = load('lib/authFlows.ts').loginDemoAccount('teacher', 'demo@example.test');
  const observer = load('lib/authTransition.ts').waitForAuthTransition().then(() => { events.push(signOutCount); });
  await assert.rejects(login, /Session rejected/); await observer;
  assert.deepEqual(events, [1]);
});

test('overlapping login attempts cannot replace an in-progress session handshake', async () => {
  const gate = load('lib/authTransition.ts');
  let finish;
  const first = gate.withAuthTransition(() => new Promise(resolve => { finish = resolve; }));
  await assert.rejects(gate.withAuthTransition(async () => {}), /already in progress/);
  finish(); await first; await gate.waitForAuthTransition();
});
