import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { migrate, type Database } from '../server/postgres/db.ts';
import { provision } from '../server/postgres/accounts.ts';
import { createPostgresApp } from '../server/postgres/app.ts';
import { maintain } from '../server/postgres/jobs.ts';

let db: Database, engine: PGlite, server: Server, origin: string, temp: string;
let companyA: string, companyB: string, adminToken: string, operatorToken: string, auditorToken: string, otherToken: string, operatorUid: string;
const password = 'Senha segura PostgreSQL 123!';
const stamp = { __santaServerTime: true };
async function post(route: string, body: unknown, token = adminToken) {
  return fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
}
const commit = (operations: unknown[], token = adminToken) => post('/api/data/commit', { operations }, token);
const get = (record: string, token = adminToken) => post('/api/data/get', { path: record }, token);
const base = () => `workspaces/${companyA}`;
before(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), 'santa-scan-pg-'));
  process.env.SANTA_SCAN_DATA_DIR = temp; process.env.SANTA_SCAN_SIGNING_KEY = 'test-only-signing-key-'.repeat(3);
  engine = new PGlite(); await engine.waitReady;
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
  const admin = await provision(db, { cnpj: '18798287000102', username: 'admin', password, displayName: 'Administrador', department: 'TI', role: 'admin', companyName: 'Empresa A' });
  const other = await provision(db, { cnpj: '11222333000181', username: 'admin', password, displayName: 'Outro Admin', department: 'TI', role: 'admin', companyName: 'Empresa B' });
  companyA = admin.workspaceId; companyB = other.workspaceId;
  const operator = await provision(db, { cnpj: admin.cnpj, username: 'financeiro', password, displayName: 'Financeiro', department: 'Financeiro', role: 'operador', workspaceId: companyA }, admin);
  await provision(db, { cnpj: admin.cnpj, username: 'auditoria', password, displayName: 'Auditoria', department: 'Auditoria', role: 'auditor', workspaceId: companyA }, admin);
  operatorUid = operator.uid;
  server = createPostgresApp(db, () => origin).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
  for (const [cnpj, username, save] of [
    ['18798287000102', 'admin', (v: string) => adminToken = v], ['18798287000102', 'financeiro', (v: string) => operatorToken = v],
    ['18798287000102', 'auditoria', (v: string) => auditorToken = v], ['11222333000181', 'admin', (v: string) => otherToken = v],
  ] as const) {
    const response = await post('/api/auth/login', { cnpj, username, password }, '');
    assert.equal(response.status, 200); save((await response.json()).token);
  }
});
after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  if (db) await db.close(); if (temp) await rm(temp, { recursive: true, force: true });
});
test('PostgreSQL: prontidão reprova armazenamento inválido e confirma o ambiente configurado', async () => {
  const ready = await fetch(origin + '/api/ready'); assert.equal(ready.status, 200);
  assert.equal((await ready.json()).features.files, true);
  const previous = process.env.SANTA_SCAN_DATA_DIR;
  const invalid = path.join(temp, 'not-a-directory'); await writeFile(invalid, 'teste');
  try {
    process.env.SANTA_SCAN_DATA_DIR = invalid;
    const response = await fetch(origin + '/api/ready'); assert.equal(response.status, 503);
    const status = await response.json(); assert.equal(status.features.database, true); assert.equal(status.features.files, false);
  } finally { process.env.SANTA_SCAN_DATA_DIR = previous; }
});

test('PostgreSQL: login identifica empresa e funcionário/setor sem Google', async () => {
  const response = await fetch(origin + '/api/auth/session', { headers: { Authorization: `Bearer ${operatorToken}` } });
  assert.equal(response.status, 200); const { user } = await response.json(); assert.equal(user.workspaceId, companyA); assert.equal(user.username, 'financeiro');
  assert.equal((await get(`users/${user.uid}`, operatorToken)).status, 200);
  const invalid = await post('/api/auth/login', { cnpj: '18798287000102', username: 'admin', password: 'errada' }, ''); assert.equal(invalid.status, 401);
});

test('PostgreSQL: logins válidos não esgotam o limite de falhas da conta', async () => {
  for (let i = 0; i < 11; i++) {
    const response = await post('/api/auth/login', { cnpj: '18798287000102', username: 'financeiro', password }, '');
    assert.equal(response.status, 200);
  }
});
test('PostgreSQL: empresa não lê dados ou cria usuários em outro cliente', async () => {
  assert.equal((await get(`workspaces/${companyB}`, adminToken)).status, 403);
  assert.equal((await post(`/api/auth/accounts/${companyB}`, { username: 'invasor' }, adminToken)).status, 403);
  assert.equal((await get(`${base()}/loginAccounts/secret`, operatorToken)).status, 400);
  assert.equal((await post('/api/data/query', { path: `${base()}/documents`, filters: [] }, otherToken)).status, 403);
});
test('PostgreSQL: cadastro de conta exige administrador e valida campos antes de gravar', async () => {
  const route = `/api/auth/accounts/${companyA}`;
  const input = { username: 'teste_invalido', password, displayName: 'Teste', role: 'operador', department: { invalid: true } };
  assert.equal((await post(route, input)).status, 400);
  assert.equal((await post(route, { ...input, department: 'TI' }, operatorToken)).status, 403);
  assert.equal((await db.query('SELECT id FROM santa_users WHERE company_id=$1 AND username=$2', [companyA, input.username])).rows.length, 0);
});
test('PostgreSQL: transação cria pasta válida e rejeita campos injetados', async () => {
  const folder = { workspaceId: companyA, name: 'Financeiro', parentId: '', department: 'Financeiro', retentionPolicyId: '', accessRoles: ['admin', 'gestor', 'operador', 'auditor'], ownerId: (await (await fetch(origin + '/api/auth/session', { headers: { Authorization: `Bearer ${operatorToken}` } })).json()).user.uid, createdAt: stamp, updatedAt: stamp };
  assert.equal((await commit([{ type: 'set', path: `${base()}/folders/folder_1`, data: folder }], operatorToken)).status, 200);
  assert.equal((await commit([{ type: 'set', path: `${base()}/folders/injected`, data: { ...folder, isAdmin: true } }], operatorToken)).status, 400);
  assert.equal((await commit([{ type: 'set', path: `${base()}/folders/read_only`, data: folder }], auditorToken)).status, 403);
});
test('PostgreSQL: auditoria é imutável também no banco', async () => {
  const logs = await (await post('/api/data/query', { path: `${base()}/auditLogs`, filters: [] })).json();
  assert.ok(logs.documents.length > 0);
  const id = logs.documents[0].id;
  assert.equal((await commit([{ type: 'update', path: `${base()}/auditLogs/${id}`, data: { details: 'fraude' } }])).status, 403);
  await assert.rejects(db.query('DELETE FROM santa_records WHERE path=$1', [`${base()}/auditLogs/${id}`]));
});

let storagePath: string;
const bytes = Buffer.from('%PDF-1.4\nDocumento de homologação\n');
const hash = createHash('sha256').update(bytes).digest('hex');
test('PostgreSQL: upload com capacidade temporária salva binário e impede reutilização', async () => {
  const plan = await post(`/api/uploads/${companyA}/doc_1/1`, { fileName: 'contrato.pdf', fileSize: bytes.length, mimeType: 'application/pdf' }, operatorToken);
  assert.equal(plan.status, 201); const result = await plan.json(); storagePath = result.storagePath;
  const form = new FormData(); form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'contrato.pdf');
  assert.equal((await fetch(result.url, { method: 'POST', body: form })).status, 204);
  assert.equal((await fetch(result.url, { method: 'POST', body: form })).status, 403);
});
test('PostgreSQL: arquivo, metadados e versão são publicados em transação', async () => {
  const user = (await (await fetch(origin + '/api/auth/session', { headers: { Authorization: `Bearer ${operatorToken}` } })).json()).user;
  const document = { workspaceId: companyA, folderId: 'folder_1', docTypeId: 'type_1', docTypeName: 'Contrato', code: 'GED-001', title: 'Contrato Fornecedor', fileName: 'contrato.pdf', mimeType: 'application/pdf', fileSize: bytes.length,
    ocrText: 'Pagamento financeiro autorizado', summary: '', metadata: {}, tags: ['financeiro'], version: 1, status: 'indexado', checkedOutBy: '', checkedOutByName: '', retentionUntil: '', signatureStatus: 'nao_requerida', sha256: hash, storagePath, ownerId: user.uid, ownerName: user.displayName, createdAt: stamp, updatedAt: stamp };
  const version = { workspaceId: companyA, docId: 'doc_1', versionNumber: 1, notes: 'Primeira versão', fileName: 'contrato.pdf', fileSize: bytes.length, sha256: hash, storagePath, authorId: user.uid, authorName: user.displayName, createdAt: stamp };
  const response = await commit([{ type: 'set', path: `${base()}/documents/doc_1`, data: document }, { type: 'set', path: `${base()}/documents/doc_1/versions/v1`, data: version }], operatorToken);
  assert.equal(response.status, 200, await response.text());
});
test('PostgreSQL: busca completa encontra OCR e mantém isolamento', async () => {
  const found = await fetch(`${origin}/api/search/${companyA}?q=financeiro`, { headers: { Authorization: `Bearer ${operatorToken}` } });
  assert.equal(found.status, 200); assert.equal((await found.json()).found, 1);
  const other = await fetch(`${origin}/api/search/${companyA}?q=*`, { headers: { Authorization: `Bearer ${otherToken}` } }); assert.equal(other.status, 403);
});
test('PostgreSQL: download temporário recupera o binário correto e limpeza respeita referências', async () => {
  const signed = await fetch(`${origin}/api/files/${companyA}/doc_1/1`, { headers: { Authorization: `Bearer ${operatorToken}` } });
  assert.equal(signed.status, 200); const { url } = await signed.json();
  const response = await fetch(url); assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  const cleanup = await fetch(origin + '/api/files/unreferenced', { method: 'DELETE', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${operatorToken}` }, body: JSON.stringify({ storagePath }) }); assert.equal(cleanup.status, 409);
});
test('PostgreSQL: atualização mantém dados, timestamp e bloqueio exclusivo', async () => {
  assert.equal((await commit([{ type: 'update', path: `${base()}/documents/doc_1`, data: { checkedOutBy: operatorUid, checkedOutByName: 'Financeiro', updatedAt: stamp } }], operatorToken)).status, 200);
  const doc = await (await get(`${base()}/documents/doc_1`)).json(); assert.equal(doc.data.checkedOutBy, operatorUid);
  assert.equal((await commit([{ type: 'update', path: `${base()}/documents/doc_1`, data: { ownerId: 'forjado', updatedAt: stamp } }], operatorToken)).status, 400);
});
test('PostgreSQL: senha redefinida revoga sessão e usuário suspenso perde acesso', async () => {
  const changed = await post(`/api/auth/accounts/${companyA}/${operatorUid}/reset-password`, { password: 'Nova senha PostgreSQL 456!' }); assert.equal(changed.status, 200);
  assert.equal((await get(`${base()}/documents/doc_1`, operatorToken)).status, 401);
  const members = await (await post('/api/data/query', { path: `${base()}/members`, filters: [] })).json();
  const user = members.documents.find((d: any) => d.id === operatorUid).data;
  assert.equal((await commit([{ type: 'update', path: `${base()}/members/${operatorUid}`, data: { displayName: user.displayName, role: user.role, department: user.department, status: 'suspenso', updatedAt: stamp } }])).status, 200);
  assert.equal((await post('/api/auth/login', { cnpj: '18798287000102', username: 'financeiro', password: 'Nova senha PostgreSQL 456!' }, '')).status, 401);
});
test('PostgreSQL: captura pareada é de uso único, privada e expira', async () => {
  const pairing = await post(`/api/capture/sessions/${companyA}`, {}); assert.equal(pairing.status, 201);
  const session = await pairing.json();
  const upload = () => fetch(`${origin}/api/capture/inbox/${session.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Capture-Secret': session.secret }, body: bytes });
  const results = await Promise.all([upload(), upload()]); assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
  const receive = await fetch(`${origin}/api/capture/sessions/${companyA}/${session.id}`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(receive.status, 200); assert.deepEqual(Buffer.from(await receive.arrayBuffer()), bytes);
  const cross = await fetch(`${origin}/api/capture/sessions/${companyA}/${session.id}`, { headers: { Authorization: `Bearer ${otherToken}` } }); assert.equal(cross.status, 403);
  const expired = await (await post(`/api/capture/sessions/${companyA}`, {})).json();
  await db.query("UPDATE santa_capture_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.id]);
  assert.equal((await fetch(`${origin}/api/capture/inbox/${expired.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Capture-Secret': expired.secret }, body: bytes })).status, 403);
});
test('PostgreSQL: multifuncional revogada não envia em sessões pendentes', async () => {
  const created = await post(`/api/embedded/${companyA}/devices`, { name: 'MFP teste', vendor: 'generic', model: 'Homologação' }); assert.equal(created.status, 201);
  const device = await created.json();
  const session = await (await post(`/api/embedded/${companyA}/devices/${device.id}/sessions`, {})).json();
  assert.equal((await post(`/api/embedded/${companyA}/devices/${device.id}/revoke`, {})).status, 200);
  const upload = await fetch(`${origin}/api/capture/inbox/${session.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Capture-Secret': session.secret, 'X-Embedded-Device': device.id, 'X-Embedded-Secret': device.secret }, body: bytes });
  assert.equal(upload.status, 403);
  const listed = await (await fetch(`${origin}/api/embedded/${companyA}/devices`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
  assert.equal('secret_hash' in listed.devices[0], false); assert.equal('secret' in listed.devices[0], false);
});
test('PostgreSQL: leitura exige confirmação explícita da versão e é imutável', async () => {
  const route = `/api/ged/${companyA}/documents/doc_1/reading-receipts`;
  assert.equal((await post(route, { version: 1, sha256: hash, confirmed: false })).status, 400);
  assert.equal((await post(route, { version: 1, sha256: hash, confirmed: true })).status, 201);
  assert.equal((await post(route, { version: 1, sha256: hash, confirmed: true })).status, 200);
  assert.equal((await post(route, { version: 2, sha256: hash, confirmed: true })).status, 409);
  const report = await (await fetch(origin + route, { headers: { Authorization: `Bearer ${adminToken}` } })).json(); assert.equal(report.receipts.length, 1);
  await assert.rejects(db.query('DELETE FROM santa_reading_receipts WHERE workspace_id=$1', [companyA]));
});
test('PostgreSQL: fluxo atribui tarefas, SLA e temporalidade geram notificações idempotentes', async () => {
  const admin = (await (await fetch(origin + '/api/auth/session', { headers: { Authorization: `Bearer ${adminToken}` } })).json()).user;
  const definition = { workspaceId: companyA, code: 'FLOW-1', name: 'Aprovação', description: '', docTypeId: 'type_1', active: true,
    steps: [{ order: 1, name: 'Revisar', assigneeRole: 'admin', slaHours: 1, requireComment: false }], ownerId: admin.uid, createdAt: stamp, updatedAt: stamp };
  const flow = { workspaceId: companyA, workflowId: 'flow_1', workflowName: 'Aprovação', docId: 'doc_1', docTitle: 'Contrato', docCode: 'GED-001', protocol: 'PROC-001', currentStepIndex: 0,
    currentStepName: 'Revisar', currentAssigneeRole: 'admin', status: 'em_andamento', priority: 'normal', slaHours: 1, history: [], requesterId: admin.uid, requesterName: admin.displayName, createdAt: stamp, updatedAt: stamp };
  const response = await commit([{ type: 'set', path: `${base()}/workflows/flow_1`, data: definition }, { type: 'set', path: `${base()}/workflowInstances/instance_1`, data: flow }]);
  assert.equal(response.status, 200, await response.text());
  await db.query("UPDATE santa_records SET data=jsonb_set(data,'{slaDueAt}',to_jsonb($1::text)) WHERE path=$2", [new Date(Date.now() - 60000).toISOString(), `${base()}/workflowInstances/instance_1`]);
  assert.equal((await commit([{ type: 'update', path: `${base()}/documents/doc_1`, data: { retentionUntil: '2000-01-01', updatedAt: stamp } }])).status, 200);
  await maintain(db); await maintain(db);
  const result = await (await post('/api/data/query', { path: `${base()}/notifications`, filters: [] })).json();
  assert.equal(result.documents.filter((v: any) => v.data.kind === 'task_assigned').length, 1);
  assert.equal(result.documents.filter((v: any) => v.data.kind === 'sla_overdue').length, 1);
  assert.equal(result.documents.filter((v: any) => v.data.kind === 'retention_due').length, 1);
  assert.equal((await (await get(`${base()}/documents/doc_1`)).json()).data.status, 'expurgo_pendente');
  assert.equal((await post('/api/functions/approveRetentionExpunge', { workspaceId: companyA, docId: 'doc_1' })).status, 200);
  assert.equal((await (await get(`${base()}/documents/doc_1`)).json()).exists, false);
});
