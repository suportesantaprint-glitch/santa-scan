import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { request, type Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { migrate, type Database } from '../server/postgres/db.ts';
import { provision } from '../server/postgres/accounts.ts';
import { createPostgresApp } from '../server/postgres/app.ts';

let db: Database, server: Server, origin: string, temp: string;
let workspaceId: string, adminUid: string, operatorUid: string, adminToken: string, operatorToken: string;
const password = 'Senha de teste arquivos 123!';
const bytes = Buffer.from('%PDF-1.4\nTeste de ACL de arquivos\n');
const workspace = () => `workspaces/${workspaceId}`;
async function post(route: string, body: unknown, token = operatorToken) {
  return fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
}
async function login(username: string) {
  const response = await post('/api/auth/login', { cnpj: '18798287000102', username, password }, '');
  assert.equal(response.status, 200);
  return (await response.json()).token as string;
}
async function plan(docId: string, version = 1, folderId?: string, token = operatorToken) {
  return post(`/api/uploads/${workspaceId}/${docId}/${version}`, { fileName: 'teste.pdf', fileSize: bytes.length, mimeType: 'application/pdf', ...(folderId ? { folderId } : {}) }, token);
}
function upload(url: string) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'teste.pdf');
  return fetch(url, { method: 'POST', body: form });
}
async function folderRoles(id: string, roles: string[]) {
  await db.query("UPDATE santa_records SET data=jsonb_set(data,'{accessRoles}',$1::jsonb) WHERE path=$2", [JSON.stringify(roles), `${workspace()}/folders/${id}`]);
}
async function putRecord(kind: string, id: string, data: Record<string, unknown>) {
  const collection = `${workspace()}/${kind}`;
  await db.query('INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES($1,$2,$3,$4,$5,$6)', [`${collection}/${id}`, workspaceId, collection, id, kind, JSON.stringify({ workspaceId, ...data })]);
}
async function publish(docId: string, storagePath: string, folderId = 'shared') {
  await putRecord('documents', docId, { folderId, status: 'indexado', version: 1, title: docId, storagePath, ownerId: operatorUid, checkedOutBy: '' });
}
function getFile(docId: string, token = operatorToken) {
  return fetch(`${origin}/api/files/${workspaceId}/${docId}/1`, { headers: { Authorization: `Bearer ${token}` } });
}

before(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), 'santa-scan-file-auth-'));
  process.env.SANTA_SCAN_DATA_DIR = temp;
  process.env.SANTA_SCAN_SIGNING_KEY = 'test-only-signing-key-'.repeat(3);
  const engine = new PGlite(); await engine.waitReady;
  let tail = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = tail.then(work, work); tail = next.then(() => {}, () => {}); return next; };
  const client = { query: async (sql: string, values?: unknown[]) => {
    if (!values?.length && sql.includes(';')) { await engine.exec(sql); return { rows: [], rowCount: 0 }; }
    const result = await engine.query(sql, values); return { rows: result.rows as any[], rowCount: result.affectedRows };
  } };
  db = { query: (sql, values) => serial(() => client.query(sql, values)), close: () => engine.close(), transaction: (work) => serial(async () => {
    await engine.exec('BEGIN'); try { const result = await work(client); await engine.exec('COMMIT'); return result; } catch (error) { await engine.exec('ROLLBACK'); throw error; }
  }) };
  await migrate(db);
  const admin = await provision(db, { cnpj: '18798287000102', username: 'admin', password, displayName: 'Administrador', department: 'TI', role: 'admin', companyName: 'Empresa' });
  workspaceId = admin.workspaceId; adminUid = admin.uid;
  const operator = await provision(db, { cnpj: admin.cnpj, username: 'operador', password, displayName: 'Operador', department: 'GED', role: 'operador', workspaceId }, admin);
  operatorUid = operator.uid;
  await putRecord('folders', 'shared', { accessRoles: ['admin', 'operador'], parentId: '', ownerId: adminUid });
  await putRecord('folders', 'restricted', { accessRoles: ['admin'], parentId: '', ownerId: adminUid });
  await putRecord('folders', 'child', { accessRoles: ['admin', 'operador'], parentId: 'restricted', ownerId: adminUid });
  server = createPostgresApp(db, () => origin).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
  adminToken = await login('admin'); operatorToken = await login('operador');
});
after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  if (db) await db.close();
  if (temp) await rm(temp, { recursive: true, force: true });
});

test('upload aplica ACL da pasta e do pai, versão e reavalia permissões no consumo', async () => {
  assert.equal((await plan('wrong_version', 2)).status, 409);
  assert.equal((await plan('secret', 1, 'restricted')).status, 403);
  assert.equal((await plan('secret_child', 1, 'child')).status, 403);
  const response = await plan('revoked_acl', 1, 'shared');
  assert.equal(response.status, 201, await response.clone().text());
  const ticket = await response.json();
  await folderRoles('shared', ['admin']);
  try { assert.equal((await upload(ticket.url)).status, 403); }
  finally { await folderRoles('shared', ['admin', 'operador']); }
  const denied = await db.query('SELECT path FROM santa_files WHERE path=$1', [ticket.storagePath]);
  assert.equal(denied.rows.length, 0);
});

test('tickets de upload não sobrevivem ao logout da sessão que os autorizou', async () => {
  const response = await plan('logout_upload', 1, 'shared');
  assert.equal(response.status, 201, await response.clone().text());
  const ticket = await response.json();
  const old = operatorToken; operatorToken = await login('operador');
  assert.equal((await post('/api/auth/logout', {}, old)).status, 200);
  assert.equal((await upload(ticket.url)).status, 403);
});

test('tickets de upload não permitem envio após rebaixamento para leitor', async () => {
  const response = await plan('downgraded', 1, 'shared');
  assert.equal(response.status, 201, await response.clone().text());
  const ticket = await response.json();
  await db.query("UPDATE santa_users SET role='auditor' WHERE id=$1", [operatorUid]);
  try { assert.equal((await upload(ticket.url)).status, 403); }
  finally { await db.query("UPDATE santa_users SET role='operador' WHERE id=$1", [operatorUid]); }
});

test('downloads exigem documento publicado, ACL atual e sessão de origem', async () => {
  const response = await plan('file_acl', 1, 'shared');
  assert.equal(response.status, 201, await response.clone().text());
  const ticket = await response.json();
  assert.equal((await upload(ticket.url)).status, 204);
  assert.equal((await getFile('file_acl')).status, 404);
  await publish('file_acl', ticket.storagePath);
  assert.equal((await plan('file_acl', 1, 'shared')).status, 409);
  const signed = await getFile('file_acl');
  assert.equal(signed.status, 200, await signed.clone().text());
  const { url } = await signed.json();
  const downloaded = await fetch(url);
  assert.equal(downloaded.status, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);

  await folderRoles('shared', ['admin']);
  try {
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await getFile('file_acl')).status, 403);
    const admin = await getFile('file_acl', adminToken);
    assert.equal(admin.status, 200, await admin.clone().text());
    assert.equal((await fetch((await admin.json()).url)).status, 200);
  } finally { await folderRoles('shared', ['admin', 'operador']); }

  const old = operatorToken; operatorToken = await login('operador');
  assert.equal((await post('/api/auth/logout', {}, old)).status, 200);
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await getFile('file_acl')).status, 200);
});

test('expurgo torna inválido ticket em transferência e impede reenviar o mesmo ID', async () => {
  const initial = await plan('expunge_race', 1, 'shared');
  assert.equal(initial.status, 201, await initial.clone().text());
  const first = await initial.json();
  assert.equal((await upload(first.url)).status, 204);
  await publish('expunge_race', first.storagePath);
  const next = await plan('expunge_race', 2, 'shared');
  assert.equal(next.status, 201, await next.clone().text());
  const ticket = await next.json();
  const boundary = 'santa-expunge-race-test';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="teste.pdf"\r\nContent-Type: application/pdf\r\n\r\n`);
  const end = Buffer.from(`\r\n--${boundary}--\r\n`);
  let incoming: ReturnType<typeof request>;
  const done = new Promise<number>((resolve, reject) => {
    incoming = request(ticket.url, { method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': head.length + bytes.length + end.length } }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode || 0));
    });
    incoming.on('error', reject);
    incoming.write(head); incoming.write(bytes.subarray(0, 1));
  });
  try {
    for (let i = 0; i < 100; i++) {
      const { rows } = await db.query('SELECT used FROM santa_uploads WHERE path=$1', [ticket.storagePath]);
      if (rows[0]?.used) break;
      if (i === 99) assert.fail('O upload não iniciou.');
      await delay(10);
    }
    await db.query("UPDATE santa_records SET data=jsonb_set(data,'{status}','\"expurgo_pendente\"'::jsonb) WHERE path=$1", [`${workspace()}/documents/expunge_race`]);
    const expunge = await post('/api/functions/approveRetentionExpunge', { workspaceId, docId: 'expunge_race' }, adminToken);
    assert.equal(expunge.status, 200, await expunge.clone().text());
    incoming!.end(Buffer.concat([bytes.subarray(1), end]));
    assert.ok([403, 409].includes(await done));
    assert.equal((await db.query('SELECT path FROM santa_files WHERE workspace_id=$1 AND doc_id=$2', [workspaceId, 'expunge_race'])).rows.length, 0);
    assert.equal((await plan('expunge_race', 1, 'shared')).status, 409);
    const diskFiles = await readdir(path.join(temp, 'files'));
    const { rows } = await db.query('SELECT disk_name FROM santa_files');
    assert.deepEqual(diskFiles.sort(), rows.map((row) => row.disk_name).sort());
  } finally { incoming!.destroy(); await done.catch(() => {}); }
});
