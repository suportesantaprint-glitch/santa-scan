import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Server } from 'node:http';
import { type Database, migrate } from '../server/postgres/db.ts';
import { provision, tokenHash, type Actor } from '../server/postgres/accounts.ts';
import { commitRecords } from '../server/postgres/records.ts';
import { createPostgresApp } from '../server/postgres/app.ts';
import { PANEL_MAX_FILE_SIZE } from '../server/konica/app.ts';

let db: Database, engine: PGlite, server: Server, origin: string, temp: string, admin: Actor, operator: Actor;
const password = 'Senha de teste Konica 123!';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj <</Type /Catalog>> endobj\n%%EOF\n');
const stamp = { __santaServerTime: true };
class Panel {
  jar = new Map<string, string>();
  async request(route: string, init: RequestInit = {}, cookies = true) {
    const headers = new Headers(init.headers);
    if (cookies) headers.set('cookie', [...this.jar].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await fetch(route.startsWith('http') ? route : origin + route, { ...init, headers, redirect: 'manual' });
    for (const value of response.headers.getSetCookie()) { const [pair] = value.split(';'), at = pair.indexOf('='); this.jar.set(pair.slice(0, at), pair.slice(at + 1)); }
    return { response, html: await response.text() };
  }
  async form(route: string, data: Record<string, string>) { return this.request(route, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) }); }
  async login(username = 'financeiro', cnpj = '18798287000102') {
    const entry = await this.request('/api/konica'); assert.equal(entry.response.status, 200);
    const result = await this.form('/api/konica/login', { csrf: value(entry.html, 'csrf'), cnpj, username, password });
    return result;
  }
  async prepare(values: Record<string, string> = {}) {
    const home = await this.request('/api/konica/home'); assert.equal(home.response.status, 200);
    return this.form('/api/konica/prepare', { csrf: value(home.html, 'csrf'), title: 'Nota fiscal digitalizada', folderId: '', docTypeId: '', ...values });
  }
}
function value(html: string, name: string) { const match = html.match(new RegExp(`name="${name}" value="([^"]+)"`)); assert.ok(match, 'campo ' + name); return match[1]; }
function target(html: string) { const match = html.match(/enctype="multipart\/form-data" action="([^"]+)"/); assert.ok(match); return match[1].replaceAll('&amp;', '&'); }
async function send(panel: Panel, page: string, bytes = pdf, fields: Record<string, string> = {}) {
  const form = new FormData(); form.set('nonce', value(page, 'nonce'));
  for (const [name, content] of Object.entries(fields)) form.set(name, content);
  form.set('file', new Blob([bytes], { type: 'application/pdf' }), 'digitalizacao.pdf');
  return panel.request(target(page), { method: 'POST', body: form }, false);
}
const binaryCount = () => readdir(path.join(temp, 'files')).then(files => files.length).catch(() => 0);
before(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), 'santa-konica-')); process.env.SANTA_SCAN_DATA_DIR = temp; process.env.SANTA_SCAN_SIGNING_KEY = 'konica-test-only-signing-key-'.repeat(3); delete process.env.WEB_ORIGIN;
  engine = new PGlite(); await engine.waitReady;
  let tail = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = tail.then(work, work); tail = next.then(() => {}, () => {}); return next; };
  const client = { query: async (sql: string, values?: unknown[]) => { if (!values?.length && sql.includes(';')) { await engine.exec(sql); return { rows: [] }; } const result = await engine.query(sql, values); return { rows: result.rows as any[] }; } };
  db = { query: (sql, values) => serial(() => client.query(sql, values)), close: () => engine.close(), transaction: work => serial(async () => { await engine.exec('BEGIN'); try { const result = await work(client); await engine.exec('COMMIT'); return result; } catch (error) { await engine.exec('ROLLBACK'); throw error; } }) };
  await migrate(db);
  admin = await provision(db, { cnpj: '18798287000102', username: 'admin', password, displayName: 'Administrador de teste', department: 'TI', role: 'admin', companyName: 'Santa Print Comércio e Serviços Ltda' });
  operator = await provision(db, { cnpj: admin.cnpj, username: 'financeiro', password, displayName: 'Financeiro', department: 'Financeiro', role: 'operador', workspaceId: admin.workspaceId }, admin);
  await provision(db, { cnpj: admin.cnpj, username: 'auditor', password, displayName: 'Auditoria', department: 'TI', role: 'auditor', workspaceId: admin.workspaceId }, admin);
  await provision(db, { cnpj: '11222333000181', username: 'financeiro', password, displayName: 'Outra empresa', department: 'Financeiro', role: 'admin', companyName: 'Outra empresa' });
  server = createPostgresApp(db, () => origin).listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve)); origin = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => { if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } if (db) await db.close(); if (temp) await rm(temp, { recursive: true, force: true }); });

test('Konica: entrada pede CNPJ, usuário e senha, com logo fornecido e sem armazenamento no navegador', async () => {
  const page = await new Panel().request('/api/konica'); assert.equal(page.response.status, 200);
  assert.match(page.html, /CNPJ da empresa/); assert.match(page.html, /name="username"/); assert.match(page.html, /type="password"/); assert.match(page.html, /data:image\/png;base64/);
  assert.match(page.response.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax/); assert.match(page.response.headers.get('cache-control')!, /no-store/);
  assert.match(page.response.headers.get('content-security-policy')!, /frame-ancestors 'none'/); assert.doesNotMatch(page.html, /localStorage|sessionStorage|https:\/\/fonts/);
  const css = await new Panel().request('/api/konica/assets/panel.css'); assert.match(css.response.headers.get('content-type')!, /text\/css/); assert.match(css.html, /\.login-card/);
  const source = await readFile('public/santa-scan-logo.png'); const panel = await readFile('server/konica/panel-logo.png'); assert.deepEqual(source, panel);
});
test('Konica: login rejeita CSRF ausente ou alterado antes de criar sessão', async () => {
  const panel = new Panel(); await panel.request('/api/konica');
  const result = await panel.form('/api/konica/login', { csrf: 'alterado', cnpj: admin.cnpj, username: 'financeiro', password }); assert.equal(result.response.status, 403);
  assert.equal((await db.query('SELECT count(*)::integer AS total FROM santa_panel_sessions')).rows[0].total, 0);
});
test('Konica: senha incorreta não aparece na resposta e auditor não ganha permissão de digitalização', async () => {
  const panel = new Panel(), entry = await panel.request('/api/konica');
  const bad = await panel.form('/api/konica/login', { csrf: value(entry.html, 'csrf'), cnpj: admin.cnpj, username: 'financeiro', password: 'segredo-incorreto' }); assert.equal(bad.response.status, 401); assert.doesNotMatch(bad.html, /segredo-incorreto/);
  const readonly = await new Panel().login('auditor'); assert.equal(readonly.response.status, 403);
});
test('Konica: sessão do painel dura 15 minutos e reabrir o app exige novo login', async () => {
  const panel = new Panel(); assert.equal((await panel.login()).response.status, 303);
  const session = panel.jar.get('santa_panel')!; const row = (await db.query('SELECT expires_at FROM santa_sessions WHERE token_hash=$1', [tokenHash(session)])).rows[0];
  assert.ok(new Date(row.expires_at).getTime() - Date.now() <= 900000);
  const home = await panel.request('/api/konica/home'); assert.equal(home.response.status, 200); assert.match(home.html, /Santa Print Comércio/); assert.doesNotMatch(home.html, new RegExp(session));
  await panel.request('/api/konica'); assert.equal((await panel.request('/api/konica/home')).response.status, 401);
});

test('Konica: modo de origem única redireciona a entrada Vercel ao painel HTTPS e emite cookie seguro', async () => {
  process.env.SANTA_SCAN_PANEL_ORIGIN = 'https://painel.example.test';
  try {
    const fromVercel = await new Panel().request('/api/konica', { headers: { 'x-santa-panel-proxy': 'vercel' } });
    assert.equal(fromVercel.response.status, 303); assert.equal(fromVercel.response.headers.get('location'), 'https://painel.example.test/api/konica');
    const direct = await new Panel().request('/api/konica'); assert.equal(direct.response.status, 200);
    assert.match(direct.html, /action="https:\/\/painel.example.test\/api\/konica\/login"/);
    assert.ok(direct.response.headers.getSetCookie().every(value => value.includes('; Secure')));
  } finally { delete process.env.SANTA_SCAN_PANEL_ORIGIN; }
});

test('Konica: abrir o painel não revoga uma sessão comum do sistema', async () => {
  const response = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cnpj: admin.cnpj, username: 'financeiro', password }) });
  const { token } = await response.json(); const panel = new Panel(); panel.jar.set('santa_panel', token);
  await panel.request('/api/konica');
  assert.equal((await fetch(origin + '/api/auth/session', { headers: { authorization: 'Bearer ' + token } })).status, 200);
});
test('Konica: PDF salva arquivo, documento, versão e auditoria atomicamente; encerra acesso e repetição não duplica', async () => {
  const panel = new Panel(); await panel.login(); const page = await panel.prepare({ title: 'NF <script>alert(1)</script>' }); assert.equal(page.response.status, 200);
  const result = await send(panel, page.html); assert.equal(result.response.status, 200, result.html); assert.match(result.html, /Documento salvo/); assert.match(result.html, /Sessão|sessão/); assert.doesNotMatch(result.html, /<script>alert/);
  const row = (await db.query("SELECT data FROM santa_records WHERE kind='documents' AND workspace_id=$1", [admin.workspaceId])).rows[0].data;
  assert.equal(row.ownerId, operator.uid); assert.equal(row.fileSize, pdf.length); assert.equal(row.sha256, createHash('sha256').update(pdf).digest('hex'));
  const file = (await db.query('SELECT * FROM santa_files WHERE path=$1', [row.storagePath])).rows[0]; assert.deepEqual(await readFile(path.join(temp, 'files', file.disk_name)), pdf);
  assert.equal((await db.query("SELECT count(*)::integer AS total FROM santa_records WHERE kind='versions'")).rows[0].total, 1);
  assert.equal((await db.query("SELECT count(*)::integer AS total FROM santa_records WHERE kind='auditLogs' AND data->>'action'='DOCUMENTO_RECEBIDO_PAINEL_BIZHUB'")).rows[0].total, 1);
  assert.equal((await panel.request('/api/konica/home')).response.status, 401);
  const repeat = await panel.request(target(page.html), { method: 'POST', body: 'corpo ignorado' }, false); assert.equal(repeat.response.status, 200); assert.match(repeat.html, /Documento salvo/);
  const receipt = await panel.request(target(page.html), {}, false); assert.equal(receipt.response.status, 200);
  assert.equal((await db.query('SELECT count(*)::integer AS total FROM santa_files')).rows[0].total, 1);
});
test('Konica: arquivo inválido e confirmação alterada não publicam nem deixam binário temporário', async () => {
  const panel = new Panel(); await panel.login(); const page = await panel.prepare(); const count = await binaryCount();
  const bad = await send(panel, page.html, Buffer.from('<html>nao e PDF</html>')); assert.equal(bad.response.status, 415); assert.equal(await binaryCount(), count);
  const data = new FormData(); data.set('nonce', 'invalido'); data.set('file', new Blob([pdf]), 'arquivo.pdf');
  const denied = await panel.request(target(page.html), { method: 'POST', body: data }, false); assert.equal(denied.response.status, 403); assert.equal(await binaryCount(), count);
});
test('Konica: metadados obrigatórios são conferidos no servidor e mantêm a classificação', async () => {
  const root = `workspaces/${admin.workspaceId}`;
  await commitRecords(db, admin, [{ type: 'set', path: `${root}/docTypes/nfe`, data: { workspaceId: admin.workspaceId, code: 'NFE', name: 'Nota fiscal', description: '', retentionPolicyId: '', fields: [{ key: 'numero', label: 'Número da nota', type: 'text', required: true }], ownerId: admin.uid, createdAt: stamp, updatedAt: stamp } }]);
  const panel = new Panel(); await panel.login(); const page = await panel.prepare({ docTypeId: 'nfe' }); assert.match(page.html, /meta_numero/);
  assert.equal((await send(panel, page.html)).response.status, 400);
  const good = await send(panel, page.html, pdf, { meta_numero: '12345' }); assert.equal(good.response.status, 200, good.html);
  assert.equal((await db.query("SELECT data FROM santa_records WHERE kind='documents' AND data->>'docTypeId'='nfe'")).rows[0].data.metadata.numero, '12345');
});
test('Konica: empresa diferente não escolhe pasta nem classificação de outro cliente', async () => {
  const panel = new Panel(); await panel.login('financeiro', '11222333000181');
  const denied = await panel.prepare({ docTypeId: 'nfe' }); assert.equal(denied.response.status, 400);
  const folders = await panel.prepare({ folderId: 'pasta_inexistente' }); assert.equal(folders.response.status, 403);
});
test('Konica: expiração e suspensão impedem upload antes de receber o arquivo', async () => {
  const panel = new Panel(); await panel.login(); const page = await panel.prepare();
  const ticket = target(page.html).split('/').pop()!;
  await db.query("UPDATE santa_panel_uploads SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [tokenHash(ticket)]);
  assert.equal((await send(panel, page.html)).response.status, 410);
  const next = await panel.prepare(); await db.query('UPDATE santa_users SET active=false WHERE id=$1', [operator.uid]);
  try { assert.equal((await send(panel, next.html)).response.status, 401); }
  finally { await db.query('UPDATE santa_users SET active=true WHERE id=$1', [operator.uid]); }
});
test('Konica: duas confirmações concorrentes resultam em um único documento e um único binário', async () => {
  const panel = new Panel(); await panel.login(); const page = await panel.prepare({ title: 'Concorrente' }); const before = await binaryCount();
  const results = await Promise.all([send(panel, page.html), send(panel, page.html)]);
  assert.ok(results.some(result => result.response.status === 200));
  assert.ok(results.every(result => [200, 401].includes(result.response.status)), results.map(result => result.response.status).join(','));
  assert.equal((await db.query("SELECT count(*)::integer AS total FROM santa_records WHERE kind='documents' AND data->>'title'='Concorrente'")).rows[0].total, 1); assert.equal(await binaryCount(), before + 1);
});
test('Konica: fluxo rejeita PDF acima de 50 MiB e remove o arquivo parcial', async () => {
  const panel = new Panel(); await panel.login(); const page = await panel.prepare(); const count = await binaryCount();
  const boundary = 'KonicaTestBoundary', nonce = value(page.html, 'nonce');
  async function* body() {
    yield Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="nonce"\r\n\r\n${nonce}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="grande.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-`);
    const chunk = Buffer.alloc(1048576, 32); for (let n = 0; n < PANEL_MAX_FILE_SIZE / chunk.length + 1; n++) yield chunk;
    yield Buffer.from(`\r\n--${boundary}--\r\n`);
  }
  const response = await fetch(target(page.html), { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, body: Readable.from(body()) as any, duplex: 'half' } as RequestInit);
  assert.equal(response.status, 413); assert.match(await response.text(), /50 MiB/); assert.equal(await binaryCount(), count);
});
