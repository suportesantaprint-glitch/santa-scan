import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createApiApp } from '../server';

const projectId = 'demo-santa-capture';
const databaseId = 'ai-studio-f1fb0f12-d9dc-4404-b301-c064093c50ee';
const bucket = projectId + '.appspot.com';
const workspace = 'workspace_test';
const fixture = Buffer.from('%PDF-1.4\n% synthetic capture fixture\n%%EOF\n');
let app: ReturnType<typeof initializeApp>;
let db: ReturnType<typeof getFirestore>;
let server: Server;
let base: string;
let operator: string;
let other: string;
let auditor: string;

function auth(token: string) { return { Authorization: 'Bearer ' + token }; }

async function createUser(uid: string, role: string): Promise<string> {
  const email = uid + '@example.test';
  const password = 'only-test-password-123';
  await getAuth(app).createUser({ uid, email, password, emailVerified: true });
  await db.doc('workspaces/' + workspace + '/members/' + uid).set({ status: 'ativo', role });
  const res = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(res.status, 200);
  const data = await res.json() as { idToken: string };
  assert.ok(data.idToken);
  return data.idToken;
}

before(async () => {
  // Fail closed: these tests must never run against a live Firebase project.
  assert.equal(process.env.FIREBASE_PROJECT_ID, projectId);
  assert.equal(process.env.FIREBASE_STORAGE_BUCKET, bucket);
  assert.equal(process.env.FIRESTORE_DATABASE_ID, databaseId);
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9199');
  app = initializeApp({ projectId, storageBucket: bucket });
  db = getFirestore(app, databaseId);
  await db.doc('workspaces/' + workspace).set({ ownerId: 'test_owner' });
  operator = await createUser('test_operator', 'operador');
  other = await createUser('test_other', 'operador');
  auditor = await createUser('test_auditor', 'auditor');
  await new Promise<void>((resolve, reject) => {
    server = createApiApp().listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
  if (app) await deleteApp(app);
});

interface Pair { id: string; secret: string; expiresAt: number }

async function pair(): Promise<Pair> {
  const res = await fetch(base + '/api/capture/sessions/' + workspace, { method: 'POST', headers: auth(operator) });
  assert.equal(res.status, 201);
  const data = await res.json() as Pair;
  assert.match(data.id, /^[a-f0-9]{32}$/);
  assert.match(data.secret, /^[a-f0-9]{64}$/);
  return data;
}
function receive(id: string, token = operator) {
  return fetch(base + '/api/capture/sessions/' + workspace + '/' + id, { headers: auth(token) });
}
function upload(p: Pair, payload = fixture, secret = p.secret) {
  return fetch(base + '/api/capture/inbox/' + p.id, {
    method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Capture-Secret': secret },
    body: new Uint8Array(payload),
  });
}

test('authenticated pairing receives exactly the uploaded PDF and rejects replay', async () => {
  const p = await pair();
  assert.equal((await receive(p.id)).status, 202);
  assert.equal((await receive(p.id, other)).status, 404);
  assert.equal((await upload(p, fixture, '0'.repeat(64))).status, 403);
  assert.equal((await upload(p, Buffer.from('not a PDF'))).status, 400);
  const responses = await Promise.all([upload(p), upload(p)]);
  assert.equal(responses.filter(r => r.status === 201).length, 1);
  assert.ok(responses.every(r => [201, 403, 409].includes(r.status)));
  const received = await receive(p.id);
  assert.equal(received.status, 200);
  assert.match(received.headers.get('content-type') || '', /^application\/pdf/);
  assert.deepEqual(Buffer.from(await received.arrayBuffer()), fixture);
  assert.equal((await upload(p)).status, 403);
  const saved = (await db.collection('captureSessions').doc(p.id).get()).data();
  assert.equal(saved?.status, 'ready');
  assert.equal(saved?.secret, undefined);
  assert.notEqual(saved?.secretHash, p.secret);
});

test('auditors and unrelated workspaces cannot generate pairing codes', async () => {
  assert.equal((await fetch(base + '/api/capture/sessions/' + workspace, { method: 'POST', headers: auth(auditor) })).status, 403);
  assert.equal((await fetch(base + '/api/capture/sessions/other_workspace', { method: 'POST', headers: auth(operator) })).status, 403);
});

test('expired pairing is rejected for upload and retrieval', async () => {
  const p = await pair();
  await db.collection('captureSessions').doc(p.id).update({ expiresAt: Date.now() - 1000 });
  assert.equal((await upload(p)).status, 403);
  assert.equal((await receive(p.id)).status, 404);
});

test('suspending the operator invalidates the pending upload', async () => {
  const p = await pair();
  const member = db.doc('workspaces/' + workspace + '/members/test_operator');
  await member.update({ status: 'suspenso' });
  try {
    assert.equal((await upload(p)).status, 409);
    assert.equal((await receive(p.id)).status, 403);
  } finally { await member.update({ status: 'ativo' }); }
});


test('oversized capture is rejected without consuming the pairing code', async () => {
  const p = await pair();
  const oversized = Buffer.alloc(3 * 1024 * 1024 + 1);
  fixture.copy(oversized);
  assert.equal((await upload(p, oversized)).status, 413);
  assert.equal((await receive(p.id)).status, 202);
  assert.equal((await upload(p)).status, 201);
});


test('embedded devices require administrator enrollment and device-bound credentials', async () => {
  const administrator = await createUser('embedded_admin', 'admin');
  const endpoint = base + '/api/embedded/' + workspace + '/devices';
  const body = JSON.stringify({ name: 'Scanner test', vendor: 'kyocera', model: 'Synthetic' });
  const create = (token: string) => fetch(endpoint, { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body });
  assert.equal((await create(operator)).status, 403);
  const created = await create(administrator);
  assert.equal(created.status, 201);
  const device = await created.json() as { id: string; secret: string };
  const listed = await (await fetch(endpoint, { headers: auth(operator) })).json() as { devices: Record<string, unknown>[] };
  const item = listed.devices.find(d => d.id === device.id);
  assert.ok(item);
  assert.equal(item.secretHash, undefined);
  assert.equal(item.secret, undefined);
  const pairDevice = async () => {
    const response = await fetch(endpoint + '/' + device.id + '/sessions', { method: 'POST', headers: auth(operator) });
    assert.equal(response.status, 201);
    return await response.json() as Pair;
  };
  const sendDevice = (p: Pair, secret = device.secret) => fetch(base + '/api/capture/inbox/' + p.id, {
    method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Capture-Secret': p.secret, 'X-Embedded-Device': device.id, 'X-Embedded-Secret': secret },
    body: new Uint8Array(fixture),
  });
  const p = await pairDevice();
  assert.equal((await upload(p)).status, 403);
  assert.equal((await sendDevice(p, '0'.repeat(64))).status, 403);
  assert.equal((await sendDevice(await pair())).status, 403);
  assert.equal((await sendDevice(p)).status, 201);
  assert.deepEqual(Buffer.from(await (await receive(p.id)).arrayBuffer()), fixture);
  const pending = await pairDevice();
  assert.equal((await fetch(endpoint + '/' + device.id + '/revoke', { method: 'POST', headers: auth(operator) })).status, 403);
  assert.equal((await fetch(endpoint + '/' + device.id + '/revoke', { method: 'POST', headers: auth(administrator) })).status, 200);
  assert.equal((await sendDevice(pending)).status, 403);
  assert.equal((await fetch(endpoint + '/' + device.id + '/sessions', { method: 'POST', headers: auth(operator) })).status, 404);
});


test('GED acknowledgements are authenticated, immutable, idempotent and version-specific', async () => {
  const admin = await createUser('receipt_admin', 'admin');
  const ref = db.doc('workspaces/' + workspace + '/documents/receipt_test');
  const hash = 'a'.repeat(64);
  await db.doc('workspaces/' + workspace + '/folders/receipt_folder').set({ workspaceId: workspace, accessRoles: ['admin', 'operador'] });
  await ref.set({ workspaceId: workspace, folderId: 'receipt_folder', version: 1, sha256: hash, status: 'indexado' });
  const endpoint = base + '/api/ged/' + workspace + '/documents/receipt_test/reading-receipts';
  const post = (token: string, version = 1, sha256 = hash, confirmed = true) => fetch(endpoint, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, sha256, confirmed, uid: 'forged_user' }),
  });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await post(operator, 1, hash, false)).status, 400);
  assert.equal((await post(operator, 2)).status, 409);
  assert.equal((await post(operator)).status, 201);
  assert.equal((await post(operator)).status, 200);
  const self = await (await fetch(endpoint, { headers: auth(operator) })).json();
  assert.equal(self.own.uid, 'test_operator');
  assert.equal(self.canReport, false);
  assert.deepEqual(self.receipts, []);
  assert.ok(self.own.acknowledgedAt);
  const outsider = await (await fetch(endpoint, { headers: auth(other) })).json();
  assert.equal(outsider.own, null);
  const manager = await (await fetch(endpoint, { headers: auth(admin) })).json();
  assert.equal(manager.receipts.length, 1);
  assert.equal(manager.receipts[0].uid, 'test_operator');
  await ref.update({ version: 2, sha256: 'b'.repeat(64) });
  assert.equal((await post(operator)).status, 409);
  assert.equal((await (await fetch(endpoint, { headers: auth(operator) })).json()).own, null);
  assert.equal((await post(operator, 2, 'b'.repeat(64))).status, 201);
  await ref.update({ status: 'expurgo_pendente' });
  assert.equal((await post(other, 2, 'b'.repeat(64))).status, 409);
  assert.equal((await ref.collection('readingReceipts').get()).size, 2);
});

test('GED library and document endpoints enforce folder access roles', async () => {
  const admin = await createUser('folder_admin', 'admin');
  const folders = db.collection('workspaces/' + workspace + '/folders');
  await folders.doc('restricted').set({ workspaceId: workspace, accessRoles: ['admin'] });
  await folders.doc('shared').set({ workspaceId: workspace, accessRoles: ['admin', 'operador'] });
  const docs = db.collection('workspaces/' + workspace + '/documents');
  const hash = 'f'.repeat(64);
  await docs.doc('secret_doc').set({ workspaceId: workspace, folderId: 'restricted', version: 1, sha256: hash });
  await docs.doc('public_doc').set({ workspaceId: workspace, folderId: 'shared', version: 1, sha256: hash });
  const library = base + '/api/ged/' + workspace + '/library';
  assert.equal((await fetch(library)).status, 401);
  const read = await (await fetch(library, { headers: auth(operator) })).json();
  assert.ok(read.folders.some((f: { id: string }) => f.id === 'shared'));
  assert.ok(!read.folders.some((f: { id: string }) => f.id === 'restricted'));
  assert.ok(!read.documents.some((d: { id: string }) => d.id === 'secret_doc'));
  assert.ok(read.documents.some((d: { id: string }) => d.id === 'public_doc'));
  const adminRead = await (await fetch(library, { headers: auth(admin) })).json();
  assert.ok(adminRead.documents.some((d: { id: string }) => d.id === 'secret_doc'));
  const receipt = base + '/api/ged/' + workspace + '/documents/secret_doc/reading-receipts';
  assert.equal((await fetch(receipt, { headers: auth(operator) })).status, 404);
  assert.equal((await fetch(receipt, { method: 'POST', headers: { ...auth(operator), 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, sha256: hash, confirmed: true }) })).status, 404);
  assert.equal((await fetch(base + '/api/files/' + workspace + '/secret_doc/1', { headers: auth(operator) })).status, 404);
  const search = await (await fetch(base + '/api/search/' + workspace + '?folderId=restricted', { headers: auth(operator) })).json();
  assert.equal(search.found, 0);
});

test('related GED modules and direct Firestore reads do not expose restricted records', async () => {
  const root = db.doc('workspaces/' + workspace);
  const restricted = 'restricted';
  await root.collection('folders').doc(restricted).set({ workspaceId: workspace, accessRoles: ['admin'] });
  await root.collection('documents').doc('hidden_related').set({ workspaceId: workspace, folderId: restricted, version: 1 });
  await root.collection('workflowInstances').doc('hidden_process').set({ workspaceId: workspace, docId: 'hidden_related' });
  await root.collection('signatureRequests').doc('hidden_signature').set({ workspaceId: workspace, docId: 'hidden_related' });
  await root.collection('notifications').doc('hidden_notice').set({ workspaceId: workspace, recipientId: 'test_operator', kind: 'task_assigned', entityId: 'hidden_process', read: false });
  await root.collection('auditLogs').doc('hidden_audit').set({ workspaceId: workspace, entityId: 'hidden_related' });
  const response = await fetch(base + '/api/ged/' + workspace + '/related', { headers: auth(operator) });
  assert.equal(response.status, 200);
  const related = await response.json();
  assert.ok(!related.workflowInstances.some((d: {id: string}) => d.id === 'hidden_process'));
  assert.ok(!related.signatureRequests.some((d: {id: string}) => d.id === 'hidden_signature'));
  assert.ok(!related.notifications.some((d: {id: string}) => d.id === 'hidden_notice'));
  assert.deepEqual(related.auditLogs, []);
  const firestore = 'http://127.0.0.1:8080/v1/projects/' + projectId + '/databases/' + databaseId + '/documents/workspaces/' + workspace;
  for (const path of ['folders/restricted', 'documents/hidden_related', 'workflowInstances/hidden_process', 'signatureRequests/hidden_signature', 'notifications/hidden_notice', 'auditLogs/hidden_audit']) {
    assert.equal((await fetch(firestore + '/' + path, { headers: auth(operator) })).status, 403, path);
  }
  const upload = await fetch(base + '/api/files/' + workspace + '/hidden_related/2', {
    method: 'POST', headers: { ...auth(operator), 'X-Folder-Id': restricted, 'Content-Type': 'multipart/form-data' }, body: 'invalid',
  });
  assert.equal(upload.status, 403);
});

test('folder permissions can only be changed by active administrators and are audited atomically', async () => {
  const admin = await createUser('acl_admin', 'admin');
  const root = db.doc('workspaces/' + workspace);
  const folder = root.collection('folders').doc('acl_edit');
  await folder.set({ workspaceId: workspace, name: 'ACL Test', accessRoles: ['admin', 'operador'] });
  await root.collection('documents').doc('acl_edit_doc').set({ workspaceId: workspace, folderId: 'acl_edit', version: 1 });
  const endpoint = base + '/api/ged/' + workspace + '/folders/acl_edit/access';
  const change = (token: string, accessRoles: string[], expectedRoles = ['admin', 'operador']) => fetch(endpoint, {
    method: 'PATCH', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ accessRoles, expectedRoles }),
  });
  assert.equal((await change(operator, ['admin'])).status, 403);
  assert.equal((await change(admin, ['operador'])).status, 400);
  assert.equal((await change(admin, ['admin', 'invalid'])).status, 400);
  assert.equal((await change(admin, ['admin'])).status, 200);
  assert.equal((await change(admin, ['admin', 'auditor'])).status, 409);
  const snapshot = await folder.get();
  assert.deepEqual(snapshot.get('accessRoles'), ['admin']);
  const audits = await root.collection('auditLogs').where('entityId', '==', 'acl_edit').get();
  assert.equal(audits.size, 1);
  assert.equal(audits.docs[0].get('actorId'), 'acl_admin');
  assert.equal(audits.docs[0].get('action'), 'PERMISSOES_PASTA_ALTERADAS');
  const library = await (await fetch(base + '/api/ged/' + workspace + '/library', { headers: auth(operator) })).json();
  assert.ok(!library.documents.some((d: {id: string}) => d.id === 'acl_edit_doc'));
  assert.equal((await change(admin, ['admin', 'operador'], ['admin'])).status, 200);
  const firestore = 'http://127.0.0.1:8080/v1/projects/' + projectId + '/databases/' + databaseId + '/documents/workspaces/' + workspace;
  assert.equal((await fetch(firestore + '/documents/acl_edit_doc', { headers: auth(operator) })).status, 200);
  await root.collection('members').doc('acl_admin').update({ status: 'suspenso' });
  assert.equal((await change(admin, ['admin'])).status, 403);
});

test('GED search returns only verified live matches and never exposes raw index totals', async () => {
  const root = db.doc('workspaces/' + workspace);
  const timestamp = Timestamp.fromMillis(1730000000000);
  await root.collection('folders').doc('search_allowed').set({ workspaceId: workspace, accessRoles: ['admin', 'operador'] });
  await root.collection('folders').doc('search_hidden').set({ workspaceId: workspace, accessRoles: ['admin'] });
  const docs = root.collection('documents');
  for (const [id, folderId] of [['match_good', 'search_allowed'], ['match_hidden', 'search_hidden'], ['match_stale', 'search_allowed']]) {
    await docs.doc(id).set({ workspaceId: workspace, folderId, version: 1, updatedAt: timestamp, title: id });
  }
  const mock = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    assert.ok(url.searchParams.get('filter_by')?.includes('search_allowed'));
    assert.ok(!url.searchParams.get('filter_by')?.includes('search_hidden'));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ found: 999, hits: [
      { document: { docId: 'match_good', updatedAt: timestamp.toMillis() } },
      { document: { docId: 'match_hidden', updatedAt: timestamp.toMillis() } },
      { document: { docId: 'match_stale', updatedAt: timestamp.toMillis() - 1000 } },
      { document: { docId: 'match_deleted', updatedAt: timestamp.toMillis() } },
    ] }));
  });
  await new Promise<void>((resolve, reject) => { mock.once('error', reject); mock.listen(0, '127.0.0.1', resolve); });
  const previousHost = process.env.TYPESENSE_HOST;
  const previousKey = process.env.TYPESENSE_API_KEY;
  process.env.TYPESENSE_HOST = 'http://127.0.0.1:' + (mock.address() as AddressInfo).port;
  process.env.TYPESENSE_API_KEY = 'synthetic-test-key';
  try {
    const endpoint = base + '/api/search/' + workspace;
    const response = await fetch(endpoint + '?q=match&page=1&perPage=1', { headers: auth(operator) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.found, 1);
    assert.deepEqual(body.documents.map((d: {id: string}) => d.id), ['match_good']);
    const next = await (await fetch(endpoint + '?q=match&page=2&perPage=1', { headers: auth(operator) })).json();
    assert.equal(next.found, 1);
    assert.deepEqual(next.documents, []);
  } finally {
    if (previousHost === undefined) delete process.env.TYPESENSE_HOST; else process.env.TYPESENSE_HOST = previousHost;
    if (previousKey === undefined) delete process.env.TYPESENSE_API_KEY; else process.env.TYPESENSE_API_KEY = previousKey;
    mock.closeAllConnections();
    await new Promise<void>((resolve, reject) => mock.close(err => err ? reject(err) : resolve()));
  }
});

test('Firestore client writes enforce folder access and prevent non-admin moves', async () => {
  const root = db.doc('workspaces/' + workspace);
  await root.collection('folders').doc('write_allowed').set({ workspaceId: workspace, accessRoles: ['admin', 'operador', 'auditor'] });
  await root.collection('folders').doc('write_other').set({ workspaceId: workspace, accessRoles: ['admin', 'operador'] });
  await root.collection('folders').doc('write_hidden').set({ workspaceId: workspace, accessRoles: ['admin'] });
  const prefix = 'projects/' + projectId + '/databases/' + databaseId + '/documents';
  const commitUrl = 'http://127.0.0.1:8080/v1/' + prefix + ':commit';
  const name = (id: string) => prefix + '/workspaces/' + workspace + '/documents/' + id;
  const str = (value: string) => ({ stringValue: value });
  const integer = (value: number) => ({ integerValue: String(value) });
  const commit = (token: string, writes: unknown[]) => fetch(commitUrl, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }),
  });
  function create(id: string, folderId: string, uid: string) {
    return { update: { name: name(id), fields: {
      workspaceId: str(workspace), folderId: str(folderId), docTypeId: str('type_test'),
      docTypeName: str('Tipo'), code: str('DOC-001'), title: str('Documento'), fileName: str('test.pdf'),
      mimeType: str('application/pdf'), fileSize: integer(12), ocrText: str(''), summary: str(''),
      metadata: { mapValue: { fields: {} } }, tags: { arrayValue: { values: [] } }, version: integer(1),
      status: str('indexado'), checkedOutBy: str(''), checkedOutByName: str(''), retentionUntil: str(''),
      signatureStatus: str('nao_requerida'), sha256: str('a'.repeat(64)), ownerId: str(uid), ownerName: str('Operador'),
    } }, currentDocument: { exists: false }, updateTransforms: [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }, { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ] };
  }
  const created = await commit(operator, [create('write_test', 'write_allowed', 'test_operator')]);
  assert.equal(created.status, 200, await created.text());
  assert.equal((await commit(operator, [create('write_denied', 'write_hidden', 'test_operator')])).status, 403);
  assert.equal((await commit(auditor, [create('write_auditor', 'write_allowed', 'test_auditor')])).status, 403);
  const move = (folderId: string) => ({ update: { name: name('write_test'), fields: { folderId: str(folderId) } },
    updateMask: { fieldPaths: ['folderId'] }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] });
  assert.equal((await commit(operator, [move('write_other')])).status, 403);
  assert.equal((await commit(operator, [move('write_hidden')])).status, 403);
  const admin = await createUser('write_admin', 'admin');
  const moved = await commit(admin, [move('write_other')]);
  assert.equal(moved.status, 200, await moved.text());
});

test('GED child folders cannot grant access denied by the parent', async () => {
  const root = db.doc('workspaces/' + workspace);
  const folders = root.collection('folders');
  const docs = root.collection('documents');
  const parent = folders.doc('inherit_root');
  await parent.set({ workspaceId: workspace, parentId: '', name: 'Root', accessRoles: ['admin'] });
  await folders.doc('inherit_child').set({ workspaceId: workspace, parentId: 'inherit_root', accessRoles: ['admin','operador'] });
  await folders.doc('inherit_deep').set({ workspaceId: workspace, parentId: 'inherit_child', accessRoles: ['admin','operador'] });
  await folders.doc('inherit_orphan').set({ workspaceId: workspace, parentId: 'missing_parent', accessRoles: ['admin','operador'] });
  await folders.doc('inherit_null').set({ workspaceId: workspace, parentId: null, accessRoles: ['admin','operador'] });
  const hash = 'a'.repeat(64);
  for (const folderId of ['inherit_child','inherit_deep','inherit_orphan','inherit_null']) {
    await docs.doc(folderId + '_doc').set({ workspaceId: workspace, folderId, version: 1, sha256: hash, status: 'indexado' });
  }
  const library = base + '/api/ged/' + workspace + '/library';
  const read = async () => (await (await fetch(library, { headers: auth(operator) })).json()).documents as { id: string }[];
  assert.ok(!(await read()).some(d => d.id.startsWith('inherit_')));
  const rest = 'http://127.0.0.1:8080/v1/projects/' + projectId + '/databases/' + databaseId + '/documents/workspaces/' + workspace;
  const receipt = base + '/api/ged/' + workspace + '/documents/inherit_child_doc/reading-receipts';
  const confirm = () => fetch(receipt, { method: 'POST', headers: { ...auth(operator), 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, sha256: hash, confirmed: true }) });
  assert.equal((await fetch(rest + '/documents/inherit_child_doc', { headers: auth(operator) })).status, 403);
  assert.equal((await fetch(rest + '/documents/inherit_null_doc', { headers: auth(operator) })).status, 403);
  assert.equal((await confirm()).status, 404);
  const admin = await createUser('inherit_admin','admin');
  const endpoint = base + '/api/ged/' + workspace + '/folders/inherit_root/access';
  const change = (accessRoles: string[], expectedRoles: string[]) => fetch(endpoint, { method: 'PATCH', headers: { ...auth(admin), 'Content-Type': 'application/json' }, body: JSON.stringify({ accessRoles, expectedRoles }) });
  assert.equal((await change(['admin','operador'], ['admin'])).status, 200);
  assert.ok((await read()).some(d => d.id === 'inherit_child_doc'));
  assert.ok(!(await read()).some(d => d.id === 'inherit_deep_doc' || d.id === 'inherit_orphan_doc' || d.id === 'inherit_null_doc'));
  assert.equal((await fetch(rest + '/documents/inherit_child_doc', { headers: auth(operator) })).status, 200);
  assert.equal((await confirm()).status, 201);
  assert.equal((await change(['admin'], ['admin','operador'])).status, 200);
  assert.equal((await confirm()).status, 404);
  assert.ok(!(await read()).some(d => d.id.startsWith('inherit_')));
});

test('workspace ownership does not bypass suspended membership or a downgraded role', async () => {
  const root = db.doc('workspaces/' + workspace);
  const owner = await createUser('owner_acl_test', 'admin');
  const previousOwner = (await root.get()).get('ownerId');
  await root.update({ ownerId: 'owner_acl_test' });
  const member = root.collection('members').doc('owner_acl_test');
  try {
    const library = base + '/api/ged/' + workspace + '/library';
    assert.equal((await fetch(library, { headers: auth(owner) })).status, 200);
    const session = await fetch(base + '/api/capture/sessions/' + workspace, { method: 'POST', headers: auth(owner) });
    assert.equal(session.status, 201);
    const pending = await session.json() as Pair;
    await member.update({ status: 'suspenso' });
    assert.equal((await fetch(library, { headers: auth(owner) })).status, 403);
    assert.equal((await upload(pending)).status, 409);
    await member.update({ status: 'ativo', role: 'auditor' });
    assert.equal((await fetch(base + '/api/capture/sessions/' + workspace, { method: 'POST', headers: auth(owner) })).status, 403);
    const related = await (await fetch(base + '/api/ged/' + workspace + '/related', { headers: auth(owner) })).json();
    assert.deepEqual(related.auditLogs, []);
  } finally { await root.update({ ownerId: previousOwner }); }
});

test('GED preflight is admin-only, aggregate-only and read-only', async () => {
  const admin = await createUser('preflight_admin', 'admin');
  const root = db.doc('workspaces/' + workspace);
  const owner = (await root.get()).get('ownerId');
  const folder = root.collection('folders').doc('preflight_invalid');
  const record = root.collection('documents').doc('preflight_orphan');
  await folder.set({ workspaceId: workspace, parentId: 'missing_parent', accessRoles: ['invalid'] });
  await record.set({ workspaceId: workspace, folderId: 'missing_parent', title: 'private_fixture_title', storagePath: 'outside_workspace' });
  const beforeFolder = (await folder.get()).data();
  const beforeRecord = (await record.get()).data();
  const endpoint = base + '/api/ged/' + workspace + '/preflight';
  try {
    assert.equal((await fetch(endpoint, { headers: auth(operator) })).status, 403);
    assert.equal((await fetch(endpoint)).status, 401);
    const response = await fetch(endpoint, { headers: auth(admin) });
    assert.equal(response.status, 200);
    const raw = await response.text();
    const report = JSON.parse(raw);
    assert.equal(report.compatible, false);
    assert.ok(report.invalidRoles >= 1);
    assert.ok(report.invalidHierarchy >= 1);
    assert.ok(report.orphanDocuments >= 1);
    assert.ok(report.invalidDocumentPaths >= 1);
    assert.ok(!raw.includes('private_fixture_title'));
    assert.ok(!raw.includes('preflight_orphan'));
    assert.deepEqual((await folder.get()).data(), beforeFolder);
    assert.deepEqual((await record.get()).data(), beforeRecord);
    assert.equal((await root.get()).get('ownerId'), owner);
  } finally {
    await folder.delete();
    await record.delete();
  }
});

test('Firebase email lifecycle: registration, verification gate, verification link and password reset', async () => {
  const email='email_lifecycle@example.test',initial='Synthetic-password-123',next='Synthetic-password-456';
  const identity='http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:';
  const request=async(action:string,body:Record<string,unknown>)=>{
    const response=await fetch(identity+action+'?key=fake-key',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    return {status:response.status,data:await response.json() as Record<string,unknown>};
  };
  async function codeFor(requestType:string){
    const response=await fetch('http://127.0.0.1:9099/emulator/v1/projects/'+projectId+'/oobCodes');
    assert.equal(response.status,200);
    const {oobCodes}=await response.json() as {oobCodes:{email:string;requestType:string;oobCode:string}[]};
    const codes=oobCodes.filter(x=>x.email===email&&x.requestType===requestType);
    assert.ok(codes.length>0,'Emulator did not issue the requested code');
    return codes.at(-1)!.oobCode;
  }
  const signup=await request('signUp',{email,password:initial,returnSecureToken:true});
  assert.equal(signup.status,200);
  assert.equal(typeof signup.data.idToken,'string');
  const uid=String(signup.data.localId);
  const member=db.doc('workspaces/'+workspace+'/members/'+uid);
  await member.set({workspaceId:workspace,userId:uid,status:'ativo',role:'operador'});
  const library=base+'/api/ged/'+workspace+'/library';
  try{
    assert.equal((await fetch(library,{headers:auth(String(signup.data.idToken))})).status,403);
    assert.equal((await request('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:signup.data.idToken})).status,200);
    const verifyCode=await codeFor('VERIFY_EMAIL');
    assert.equal((await request('update',{oobCode:verifyCode})).status,200);
    assert.equal((await getAuth(app).getUser(uid)).emailVerified,true);
    const verified=await request('signInWithPassword',{email,password:initial,returnSecureToken:true});
    assert.equal(verified.status,200);
    assert.equal((await fetch(library,{headers:auth(String(verified.data.idToken))})).status,200);
    assert.equal((await request('sendOobCode',{requestType:'PASSWORD_RESET',email})).status,200);
    const resetCode=await codeFor('PASSWORD_RESET');
    assert.equal((await request('resetPassword',{oobCode:resetCode,newPassword:next})).status,200);
    assert.equal((await request('signInWithPassword',{email,password:initial,returnSecureToken:true})).status,400);
    const reset=await request('signInWithPassword',{email,password:next,returnSecureToken:true});
    assert.equal(reset.status,200);
    assert.equal((await fetch(library,{headers:auth(String(reset.data.idToken))})).status,200);
    await member.update({status:'suspenso'});
    assert.equal((await fetch(library,{headers:auth(String(reset.data.idToken))})).status,403);
  }finally{await member.delete();await getAuth(app).deleteUser(uid);}
});
