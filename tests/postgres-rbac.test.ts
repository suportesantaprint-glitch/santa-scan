import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { migrate, type Database } from '../server/postgres/db.ts';
import { provision, type Actor } from '../server/postgres/accounts.ts';
import { createPostgresApp } from '../server/postgres/app.ts';
import { notification } from '../server/postgres/jobs.ts';

let db: Database, engine: PGlite, server: Server, origin: string;
let admin: Actor, operator: Actor, adminToken: string, operatorToken: string;
const password = 'Homologação PostgreSQL 456!';
const stamp = { __santaServerTime: true };
const root = () => `workspaces/${admin.workspaceId}`;
const endpoint = () => `/api/ged/${admin.workspaceId}/folders/restricted/access`;
const send = (route: string, data: unknown, token = adminToken, method = 'POST') => fetch(origin + route, {
  method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});
const commit = (operations: unknown[], token = adminToken) => send('/api/data/commit', { operations }, token);
const get = (path: string, token = adminToken) => send('/api/data/get', { path }, token);
const query = (path: string, token = adminToken) => send('/api/data/query', { path }, token);
const folder = (name: string, parentId: string, accessRoles: string[]) => ({
  workspaceId: admin.workspaceId, name, parentId, accessRoles, department: 'Geral', retentionPolicyId: '',
  ownerId: admin.uid, createdAt: stamp, updatedAt: stamp,
});
const document = (title: string, folderId: string) => ({
  workspaceId: admin.workspaceId, folderId, title, code: title, docTypeId: 'test', docTypeName: 'Homologação',
  fileName: 'teste.pdf', mimeType: 'application/pdf', fileSize: 0, ocrText: 'Contrato de homologação', metadata: {},
  tags: [], version: 1, status: 'indexado', checkedOutBy: '', checkedOutByName: '', signatureStatus: 'nao_requerida',
  sha256: 'a'.repeat(64), ownerId: admin.uid, ownerName: admin.displayName, createdAt: stamp, updatedAt: stamp,
});
before(async () => {
  engine = new PGlite(); await engine.waitReady;
  let tail = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = tail.then(work, work); tail = next.then(() => {}, () => {}); return next; };
  const client = { query: async (sql: string, values?: unknown[]) => {
    if (!values?.length && sql.includes(';')) { await engine.exec(sql); return { rows: [], rowCount: 0 }; }
    const result = await engine.query(sql, values); return { rows: result.rows as unknown[], rowCount: result.affectedRows };
  } };
  db = { query: (sql, values) => serial(() => client.query(sql, values)), close: () => engine.close(), transaction: (work) => serial(async () => {
    await engine.exec('BEGIN'); try { const result = await work(client); await engine.exec('COMMIT'); return result; } catch (error) { await engine.exec('ROLLBACK'); throw error; }
  }) };
  await migrate(db);
  admin = await provision(db, { cnpj: '18798287000102', username: 'admin', password, displayName: 'Administrador', department: 'TI', role: 'admin', companyName: 'Empresa ACL' });
  operator = await provision(db, { cnpj: admin.cnpj, workspaceId: admin.workspaceId, username: 'operador', password, displayName: 'Operador', department: 'Recepção', role: 'operador' }, admin);
  server = createPostgresApp(db, () => origin).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const actor of [admin, operator]) {
    const response = await send('/api/auth/login', { cnpj: actor.cnpj, username: actor.username, password }, '');
    assert.equal(response.status, 200);
    const { token } = await response.json();
    if (actor.role === 'admin') adminToken = token; else operatorToken = token;
  }
  const response = await commit([
    { type: 'set', path: `${root()}/folders/public`, data: folder('Pública', '', ['admin', 'operador']) },
    { type: 'set', path: `${root()}/folders/restricted`, data: folder('Restrita', '', ['admin']) },
    { type: 'set', path: `${root()}/folders/child`, data: folder('Filha', 'restricted', ['admin', 'operador']) },
    { type: 'set', path: `${root()}/documents/public_doc`, data: document('public_doc', 'public') },
    { type: 'set', path: `${root()}/documents/secret_doc`, data: document('secret_doc', 'child') },
  ]);
  assert.equal(response.status, 200, await response.text());
  await notification(db, admin.workspaceId, 'secret_notice', operator.uid, 'retention_due', 'Documento confidencial', 'secret_doc');
  await notification(db, admin.workspaceId, 'public_notice', operator.uid, 'retention_due', 'Documento público', 'public_doc');
});
after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  if (db) await db.close();
});
test('ACL: leitura e listagem exigem perfis na pasta e no pai; pesquisa filtra antes de contar e paginar', async () => {
  for (const path of ['folders/restricted', 'folders/child', 'documents/secret_doc']) {
    assert.equal((await get(`${root()}/${path}`, adminToken)).status, 200);
    assert.equal((await get(`${root()}/${path}`, operatorToken)).status, 403);
  }
  const rows = (await (await query(`${root()}/documents`, operatorToken)).json()).documents;
  assert.deepEqual(rows.map((row: { id: string }) => row.id), ['public_doc']);
  const notices = (await (await query(`${root()}/notifications`, operatorToken)).json()).documents;
  assert.deepEqual(notices.map((row: { id: string }) => row.id), ['public_notice']);
  const search = `/api/search/${admin.workspaceId}?q=homologa%C3%A7%C3%A3o&page=1&perPage=1`;
  const result = await fetch(origin + search, { headers: { Authorization: `Bearer ${operatorToken}` } });
  assert.equal(result.status, 200, await result.clone().text());
  const data = await result.json();
  assert.equal(data.found, 1); assert.equal(data.documents[0].id, 'public_doc');
});
test('ACL: operador não promove a si mesmo, altera ACL genérica nem move documentos', async () => {
  assert.equal((await commit([{ type: 'update', path: `${root()}/folders/public`, data: { accessRoles: ['admin', 'operador', 'auditor'], updatedAt: stamp } }], operatorToken)).status, 403);
  assert.equal((await commit([{ type: 'update', path: `${root()}/folders/public`, data: { accessRoles: ['admin'], updatedAt: stamp } }])).status, 403);
  assert.equal((await commit([{ type: 'update', path: `${root()}/documents/public_doc`, data: { folderId: 'child', updatedAt: stamp } }], operatorToken)).status, 403);
  assert.equal((await commit([{ type: 'update', path: `${root()}/documents/secret_doc`, data: { title: 'conteúdo indevido', updatedAt: stamp } }], operatorToken)).status, 403);
  assert.equal((await send(endpoint(), { accessRoles: ['admin','operador'], expectedRoles: ['admin'] }, operatorToken, 'PATCH')).status, 403);
});
test('ACL: alteração concorrente exige expectedRoles e gera uma auditoria real', async () => {
  const data = { accessRoles: ['admin','operador'], expectedRoles: ['admin'] };
  const results = await Promise.all([send(endpoint(), data, adminToken, 'PATCH'), send(endpoint(), data, adminToken, 'PATCH')]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  assert.equal((await get(`${root()}/documents/secret_doc`, operatorToken)).status, 200);
  assert.equal((await send(endpoint(), { accessRoles: ['operador'], expectedRoles: ['admin','operador'] }, adminToken, 'PATCH')).status, 400);
  const logs = (await (await query(`${root()}/auditLogs`)).json()).documents;
  assert.equal(logs.filter((record: { data: { action: string } }) => record.data.action === 'PERMISSOES_PASTA_ALTERADAS').length, 1);
  assert.deepEqual((await (await query(`${root()}/auditLogs`, operatorToken)).json()).documents, []);
});
test('Auditoria: compatibilidade legada não permite adulterar logs do servidor', async () => {
  const fake = { workspaceId: admin.workspaceId, entityType: 'documento', entityId: 'public_doc', entityTitle: 'Documento', action: 'EXPURGO_APROVADO_E_EXECUTADO', details: 'Evento fabricado', actorId: operator.uid, actorName: operator.displayName, createdAt: stamp };
  assert.equal((await commit([{ type: 'set', path: `${root()}/auditLogs/fake`, data: fake }], operatorToken)).status, 200);
  assert.equal((await (await get(`${root()}/auditLogs/fake`)).json()).exists, false);
});
test('ACL e governança: administrador obrigatório na pasta, operador não altera guarda ou falsifica aprovação/assinatura', async () => {
  assert.equal((await commit([{ type: 'set', path: `${root()}/folders/invalid`, data: { ...folder('Inválida', '', ['operador']), ownerId: operator.uid } }], operatorToken)).status, 400);
  for (const data of [{ retentionUntil: '2000-01-01' }, { signatureStatus: 'assinado' }, { status: 'aprovado' }]) {
    assert.equal((await commit([{ type: 'update', path: `${root()}/documents/public_doc`, data: { ...data, updatedAt: stamp } }], operatorToken)).status, 403);
  }
  assert.equal((await commit([{ type: 'update', path: `${root()}/documents/public_doc`, data: { status: 'expurgo_pendente', updatedAt: stamp } }], operatorToken)).status, 200);
  assert.equal((await commit([{ type: 'update', path: `${root()}/documents/public_doc`, data: { status: 'expurgo', updatedAt: stamp } }], operatorToken)).status, 403);
});
test('ACL: dados antigos órfãos, profundos, cíclicos ou malformados falham fechados; derivados respeitam documento', async () => {
  const raw = async (kind: string, id: string, data: Record<string, unknown>, base = `${root()}/${kind}`) => {
    await db.query('INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES($1,$2,$3,$4,$5,$6)',
      [`${base}/${id}`, admin.workspaceId, base, id, kind, JSON.stringify({ ...data, workspaceId: admin.workspaceId })]);
  };
  for (const [id, parentId, roles] of [
    ['orphan', 'nonexistent', ['admin', 'operador']],
    ['deep', 'child', ['admin', 'operador']],
    ['cycle', 'cycle', ['admin', 'operador']],
    ['malformed', '', { operador: true }],
  ] as const) {
    await raw('folders', id, { name: id, parentId, accessRoles: roles });
    assert.equal((await get(`${root()}/folders/${id}`, operatorToken)).status, 403);
  }
  // Restore the restricted parent to test all document-dependent collections.
  assert.equal((await send(endpoint(), { accessRoles: ['admin'], expectedRoles: ['admin','operador'] }, adminToken, 'PATCH')).status, 200);
  await raw('workflowInstances', 'secret_flow', { docId: 'secret_doc' });
  await raw('signatureRequests', 'secret_signature', { docId: 'secret_doc' });
  await raw('comments', 'secret_comment', { docId: 'secret_doc' }, `${root()}/documents/secret_doc/comments`);
  await notification(db, admin.workspaceId, 'secret_task', operator.uid, 'task_assigned', 'Tramitação confidencial', 'secret_flow');
  for (const collection of ['workflowInstances', 'signatureRequests', 'documents/secret_doc/comments']) {
    const rows = (await (await query(`${root()}/${collection}`, operatorToken)).json()).documents;
    assert.deepEqual(rows, []);
  }
  const notices = (await (await query(`${root()}/notifications`, operatorToken)).json()).documents;
  assert.ok(notices.every((row: { id: string }) => !['secret_notice', 'secret_task'].includes(row.id)));
});
