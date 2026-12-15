import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { type ExecFileException, type ExecFileOptions } from 'node:child_process';
import { once } from 'node:events';
import { link, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { migrate, type Database } from '../server/postgres/db.ts';
import { provision, tokenHash, type Actor } from '../server/postgres/accounts.ts';
import { commitRecords, getRecord, queryRecords, updateFolderAccess } from '../server/postgres/records.ts';
import { createPostgresApp } from '../server/postgres/app.ts';

const cnpj = '18798287000102', otherCnpj = '11222333000181';
const password = 'Senha de teste da Ricoh 501!';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj <</Type /Catalog>> endobj\n%%EOF\n');
const stamp = { __santaServerTime: true };
const deliveryRoles = ['admin', 'operador', 'auditor'], restrictedRoles = ['admin', 'operador'];
let temp: string, inbox: string, origin: string, server: Server, db: Database;
let admin: Actor, operator: Actor, recipient: Actor, outsider: Actor;

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'santa-ricoh-'));
  inbox = join(temp, 'entrada smb');
  for (const company of [cnpj, otherCnpj]) await mkdir(join(inbox, company), { recursive: true });
  process.env.SANTA_SCAN_DATA_DIR = join(temp, 'dados');
  process.env.SANTA_SCAN_RICOH_INBOX = inbox;
  process.env.SANTA_SCAN_SIGNING_KEY = 'somente-para-testes-ricoh-'.repeat(3);
  delete process.env.SANTA_CAPTURE_ENGINE;
  delete process.env.WEB_ORIGIN;
  delete process.env.SANTA_SCAN_PANEL_ORIGIN;
  const engine = new PGlite();
  await engine.waitReady;
  db = {
    query: async (sql, values) => {
      if (!values?.length && sql.includes(';')) { await engine.exec(sql); return { rows: [] }; }
      return engine.query(sql, values);
    },
    transaction: work => engine.transaction(client => work(client)),
    close: () => engine.close(),
  };
  await migrate(db);
  admin = await provision(db, { cnpj, username: 'admin', password, displayName: 'Administrador', role: 'admin', companyName: 'Teste Ricoh', department: 'TI' });
  operator = await provision(db, { cnpj, username: 'operador', password, displayName: 'Operador', role: 'operador', workspaceId: admin.workspaceId, department: 'Compras' }, admin);
  recipient = await provision(db, { cnpj, username: 'financeiro', password, displayName: 'Marina', role: 'auditor', workspaceId: admin.workspaceId, department: 'Financeiro' }, admin);
  outsider = await provision(db, { cnpj: otherCnpj, username: 'admin', password, displayName: 'Outra empresa', role: 'admin', companyName: 'Outra empresa', department: 'TI' });
  await commitRecords(db, admin, [{ type: 'set', path: `workspaces/${admin.workspaceId}/docTypes/nota`, data: {
    workspaceId: admin.workspaceId, code: 'NFE', name: 'Nota fiscal', description: '', retentionPolicyId: '',
    fields: [{ key: 'numero', label: 'Número', type: 'text', required: true }],
    ownerId: admin.uid, createdAt: stamp, updatedAt: stamp,
  } }]);
  server = createPostgresApp(db, () => origin).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  if (db) await db.close();
  if (temp) await rm(temp, { recursive: true, force: true });
});

function extract(html: string, pattern: RegExp) {
  const match = html.match(pattern);
  assert.ok(match, `Campo ausente no formulário da Ricoh: ${pattern}`);
  return match[1];
}
const csrf = (html: string) => extract(html, /name="csrf" value="([^"]+)"/);
const nonce = (html: string) => extract(html, /name="nonce" value="([^"]+)"/);
const action = (html: string) => extract(html, /action="([^"]*\/api\/ricoh\/uploads\/[\w-]{43})"/);
const scanCode = (html: string) => extract(html, /<strong id="scan-code">(\d{10})<\/strong>/);
const fileCount = async () => (await db.query('SELECT count(*)::integer AS n FROM santa_files')).rows[0].n;
const clientError = ({ status }: { status: number }) => assert.ok(status >= 400 && status < 500, `Esperado 4xx, recebido ${status}`);
const deliveryFolder = (id: string) => commitRecords(db, admin, [{
  type: 'set', path: `workspaces/${admin.workspaceId}/folders/${id}`, data: {
    workspaceId: admin.workspaceId, name: id, parentId: '', department: 'Financeiro', retentionPolicyId: '',
    accessRoles: deliveryRoles, ownerId: admin.uid, createdAt: stamp, updatedAt: stamp,
  },
}]);
const recipientStatus = (status: 'suspenso' | 'ativo') => commitRecords(db, admin, [{
  type: 'update', path: `workspaces/${admin.workspaceId}/members/${recipient.uid}`,
  data: { status, role: recipient.role, displayName: recipient.displayName, department: recipient.department },
}]);
const scanAlerts = (actor: Actor, docId: string) => queryRecords(db, actor, {
  path: `workspaces/${actor.workspaceId}/notifications`,
  filters: [{ field: 'kind', op: '==', value: 'scan_received' }, { field: 'entityId', op: '==', value: docId }],
});
async function preparedDocument(html: string): Promise<string> {
  const ticket = action(html).split('/').pop()!;
  const { rows } = await db.query('SELECT doc_id FROM santa_panel_uploads WHERE token_hash=$1', [tokenHash(ticket)]);
  assert.ok(rows[0]?.doc_id);
  return rows[0].doc_id;
}
function pdfForm(html: string) {
  const form = new FormData();
  form.set('nonce', nonce(html));
  form.set('file', new Blob([pdf], { type: 'application/pdf' }), 'digitalizacao.pdf');
  return form;
}

class RicohPanel {
  private cookies = new Map<string, string>();

  async request(route: string, body?: FormData | URLSearchParams, native = false) {
    const url = new URL(route, origin);
    assert.equal(url.origin, origin);
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET', body, redirect: 'manual',
      headers: { accept: native ? 'application/vnd.santascan.ricoh+json' : 'text/html', cookie: [...this.cookies].map(([k, v]) => k + '=' + v).join('; ') },
    });
    for (const header of response.headers.getSetCookie()) {
      const [name, value] = header.split(';')[0].split('=');
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return { status: response.status, headers: response.headers, html: await response.text() };
  }

  async login(username = 'operador', company = cnpj) {
    const entry = await this.request('/api/ricoh');
    assert.equal(entry.status, 200);
    assert.ok(this.cookies.has('santa_ricoh_login'));
    const result = await this.request('/api/ricoh/login', new URLSearchParams({ cnpj: company, username, password, csrf: csrf(entry.html) }));
    assert.equal(result.status, 303);
    assert.ok(this.cookies.has('santa_ricoh'));
    assert.equal((await this.request('/api/konica/home')).status, 401);
  }

  async prepare(fields: Record<string, string>) {
    const home = await this.request('/api/ricoh/home');
    assert.equal(home.status, 200);
    return this.request('/api/ricoh/prepare', new URLSearchParams({ csrf: csrf(home.html), ...fields }));
  }

  receive(html: string, fields: Record<string, string> = {}) {
    return this.request(action(html), new URLSearchParams({ nonce: nonce(html), csrf: csrf(html), ...fields }));
  }
}

test('Ricoh aceita o mesmo usuário com CNPJ digitado, pontuado ou parcialmente formatado, sem JavaScript', async () => {
  for (const value of [cnpj, '18.798.287/0001-02', '18798287/0001-02']) {
    const panel = new RicohPanel();
    await panel.login('operador', value);
    assert.equal((await panel.request('/api/ricoh/home')).status, 200);
    await panel.request('/api/ricoh');
  }
});

test('Ricoh volta do PDF, retoma a conexão e exige acesso após sair ou trocar de usuário', async () => {
  const panel = new RicohPanel();
  await panel.login();
  const file = await panel.prepare({ source: 'file' });
  const back = extract(file.html, /href="([^"]+)">Voltar ao destino/);
  assert.equal(back, '/api/ricoh/home?voltar=1');
  const destination = await panel.request(back);
  assert.equal(destination.status, 200);
  assert.match(destination.html, /name="source"/);
  assert.equal(csrf(destination.html), csrf(file.html));
  const resume = await panel.request('/api/ricoh');
  assert.match(resume.html, /id="ricoh-resume" hidden/);
  assert.doesNotMatch(resume.html, /Operador|Teste Ricoh|name="csrf"|uploads|18798287/);
  assert.equal(resume.headers.has('set-cookie'), false);
  const next = await panel.request(extract(resume.html, /href="([^"]+)">Retomar digitalização/));
  assert.equal(next.status, 200);
  assert.equal(csrf(next.html), csrf(destination.html));
  const logout = await panel.request('/api/ricoh/logout', new URLSearchParams({ csrf: csrf(next.html) }));
  assert.equal(logout.status, 303);
  assert.equal((await panel.request(back)).status, 401);
  await panel.login();
  const fresh = await panel.request('/api/ricoh?novo=1');
  assert.match(fresh.html, /name="password"/);
  assert.equal((await panel.request(back)).status, 401);
});

test('Ricoh MP 501 abre pelo atalho, oferece ajuda e aceita PDF sem transferir o ticket para a Konica', async () => {
  const panel = new RicohPanel();
  const alias = await panel.request('/ricoh');
  assert.equal(alias.status, 303);
  assert.equal(alias.headers.get('location'), '/api/ricoh');
  const entry = await panel.request('/api/ricoh');
  assert.match(entry.html, /Ricoh MP 501/i);
  assert.match(entry.headers.get('cache-control') ?? '', /no-store/);
  assert.doesNotMatch(entry.html, /bizhub|\/api\/konica/i);
  const help = await panel.request('/api/ricoh/help');
  assert.equal(help.status, 200);
  assert.match(help.html, /Ricoh/i);
  await panel.login();
  const upload = await panel.prepare({ title: 'PDF do navegador' });
  assert.equal(upload.status, 200);
  assert.match(upload.html, /type="file"/);
  const form = pdfForm(upload.html);
  form.set('recipientId', recipient.uid); // O destino só pode ser definido na preparação.
  const target = action(upload.html);
  clientError(await panel.request(target.replace('/api/ricoh/', '/api/konica/'), form));
  const saved = await panel.request(target, form);
  assert.equal(saved.status, 200);
  assert.match(saved.html, /SCN-/);
  assert.deepEqual(await scanAlerts(recipient, await preparedDocument(upload.html)), []);
  clientError(await panel.request(target.replace('/api/ricoh/', '/api/konica/')));
  assert.equal((await panel.request('/api/ricoh/home')).status, 401);
});

test('Ricoh SMB vincula o código à empresa, preserva o original e confirma uma única versão com protocolo', async () => {
  const panel = new RicohPanel();
  await panel.login();
  const title = 'Nota fiscal da MP 501';
  const upload = await panel.prepare({ title, source: 'smb', docTypeId: 'nota' });
  assert.equal(upload.status, 200);
  const code = scanCode(upload.html);
  const fields = { meta_numero: '501' };
  const count = await fileCount();
  await writeFile(join(inbox, otherCnpj, code + '.pdf'), pdf);
  await writeFile(join(inbox, cnpj, 'outro.pdf'), pdf);
  const missing = await panel.receive(upload.html, { ...fields, filename: 'outro.pdf', cnpj: otherCnpj });
  assert.equal(missing.status, 409);
  assert.equal(scanCode(missing.html), code);
  assert.equal(await fileCount(), count);
  const source = join(inbox, cnpj, code + '_202612151742.PDF');
  await writeFile(source, pdf);
  const result = await panel.receive(missing.html, fields);
  assert.equal(result.status, 200);
  assert.match(result.html, /SCN-/);
  assert.equal((await panel.request('/api/ricoh/home')).status, 401);
  await panel.receive(upload.html, fields);
  assert.equal(await fileCount(), count + 1);
  assert.deepEqual(await readFile(source), pdf);
  const { rows } = await db.query(`SELECT d.record_id, d.data, f.disk_name FROM santa_records d
    JOIN santa_files f ON f.path=d.data->>'storagePath'
    WHERE d.kind='documents' AND d.workspace_id=$1 AND d.data->>'title'=$2`, [operator.workspaceId, title]);
  assert.equal(rows.length, 1);
  const [doc] = rows;
  assert.equal(doc.data.ownerId, operator.uid);
  assert.equal(doc.data.metadata.numero, '501');
  assert.ok(doc.data.tags.includes('ricoh'));
  assert.deepEqual(await readFile(join(temp, 'dados', 'files', doc.disk_name)), pdf);
  const versions = await db.query("SELECT 1 FROM santa_records WHERE kind='versions' AND data->>'docId'=$1", [doc.record_id]);
  assert.equal(versions.rows.length, 1);
  const audit = await db.query(`SELECT 1 FROM santa_records WHERE kind='auditLogs' AND data->>'entityId'=$1
    AND data->>'action'='DOCUMENTO_RECEBIDO_PAINEL_RICOH' AND data->>'actorId'=$2`, [doc.record_id, operator.uid]);
  assert.equal(audit.rows.length, 1);
});

test('Ricoh SMB não escolhe entre dois PDFs e aguarda o fim da gravação antes de importar', async () => {
  const panel = new RicohPanel();
  await panel.login();
  const { html } = await panel.prepare({ source: 'smb' });
  const code = scanCode(html), count = await fileCount();
  const source = join(inbox, cnpj, code + '.pdf');
  const duplicate = join(inbox, cnpj, code + '_20261215174203_0001.PDF');
  await writeFile(source, pdf);
  await writeFile(duplicate, pdf);
  const ambiguous = await panel.receive(html);
  assert.equal(ambiguous.status, 409);
  assert.equal(scanCode(ambiguous.html), code);
  await rm(duplicate);
  await writeFile(source, '%PDF-1.4\n1 0 obj\n');
  const partial = await panel.receive(html);
  assert.equal(partial.status, 409);
  assert.equal(scanCode(partial.html), code);
  assert.equal(await fileCount(), count);
  await writeFile(source, pdf);
  assert.equal((await panel.receive(partial.html)).status, 200);
  assert.equal(await fileCount(), count + 1);
});

test('Ricoh SMB recusa sessão alheia, CSRF ou nonce incorreto, conteúdo inválido e ticket vencido', async () => {
  const owner = new RicohPanel(), other = new RicohPanel();
  await owner.login();
  await other.login('admin');
  const { html } = await owner.prepare({ source: 'smb' });
  const count = await fileCount();
  const source = join(inbox, cnpj, scanCode(html) + '.pdf');
  await writeFile(source, pdf);
  const otherCsrf = csrf((await other.request('/api/ricoh/home')).html);
  clientError(await other.receive(html, { csrf: otherCsrf }));
  clientError(await owner.receive(html, { csrf: 'errado' }));
  clientError(await owner.receive(html, { nonce: 'errado' }));
  await writeFile(source, '<html>inválido</html>\n%%EOF\n');
  clientError(await owner.receive(html));
  await writeFile(source, pdf);
  const ticket = action(html).split('/').pop()!;
  await db.query("UPDATE santa_panel_uploads SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [tokenHash(ticket)]);
  clientError(await owner.receive(html));
  assert.equal(await fileCount(), count);
});

test('Ricoh SMB recusa arquivo anterior ao pedido e link para o PDF de outra empresa', async () => {
  const panel = new RicohPanel();
  await panel.login();
  const { html } = await panel.prepare({ source: 'smb' });
  const count = await fileCount();
  const name = scanCode(html) + '.pdf';
  const local = join(inbox, cnpj, name), outside = join(inbox, otherCnpj, name);
  await writeFile(local, pdf);
  const previousDay = new Date(Date.now() - 86_400_000);
  await utimes(local, previousDay, previousDay);
  assert.equal((await panel.receive(html)).status, 409);
  await rm(local);
  await writeFile(outside, pdf);
  await link(outside, local);
  assert.equal((await panel.receive(html)).status, 409);
  assert.equal(await fileCount(), count);
  assert.deepEqual(await readFile(outside), pdf);
});

test('Ricoh oferece o envio manual quando a pasta SMB está desativada', async () => {
  const panel = new RicohPanel();
  delete process.env.SANTA_SCAN_RICOH_INBOX;
  try {
    await panel.login();
    const page = await panel.prepare({ source: 'file' });
    assert.equal(page.status, 200);
    assert.match(page.html, /type="file"/);
    assert.doesNotMatch(page.html, /id="scan-code"/);
    const blocked = await panel.prepare({ source: 'smb' });
    assert.ok(blocked.status >= 400);
    assert.doesNotMatch(blocked.html, /id="scan-code"/);
  } finally {
    process.env.SANTA_SCAN_RICOH_INBOX = inbox;
  }
});

test('Ricoh encaminha uma única notificação ao destinatário e respeita a ACL mesmo após a entrega', async () => {
  const panel = new RicohPanel(), folderId = 'financeiro', title = 'Entrega da Ricoh';
  await deliveryFolder(folderId);
  await panel.login();
  const home = await panel.request('/api/ricoh/home');
  const options = extract(home.html, /<select[^>]*name="recipientId"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(options.includes(`value="${recipient.uid}"`));
  assert.ok(!options.includes(operator.uid) && !options.includes(outsider.uid));
  clientError(await panel.prepare({ folderId, recipientId: operator.uid }));
  clientError(await panel.prepare({ folderId, recipientId: outsider.uid }));
  const upload = await panel.prepare({ source: 'smb', title, folderId, recipientId: recipient.uid });
  assert.equal(upload.status, 200);
  const docId = await preparedDocument(upload.html), count = await fileCount();
  await writeFile(join(inbox, cnpj, scanCode(upload.html) + '.pdf'), pdf);
  const saved = await panel.receive(upload.html, { recipientId: admin.uid });
  assert.equal(saved.status, 200);
  assert.ok(saved.html.includes(recipient.displayName));
  const replay = await panel.receive(upload.html);
  assert.equal(replay.status, 200);
  assert.equal(extract(replay.html, /(SCN-[A-Z0-9-]+)/), extract(saved.html, /(SCN-[A-Z0-9-]+)/));
  assert.equal(await fileCount(), count + 1);

  const alerts = await scanAlerts(recipient, docId);
  assert.equal(alerts.length, 1);
  const [alert] = alerts, root = `workspaces/${recipient.workspaceId}`;
  assert.equal(alert.data.recipientId, recipient.uid);
  assert.equal(alert.data.read, false);
  assert.match(alert.data.title, /^Operador enviou /);
  assert.ok(alert.data.title.includes(title));
  const documentPath = `${root}/documents/${docId}`, alertPath = `${root}/notifications/${alert.id}`;
  assert.equal((await getRecord(db, recipient, documentPath)).title, title);
  const markRead = [{ type: 'update', path: alertPath, data: { read: true } }];
  for (const actor of [operator, admin]) {
    assert.deepEqual(await scanAlerts(actor, docId), []);
    assert.equal(await getRecord(db, actor, alertPath), undefined);
    await assert.rejects(commitRecords(db, actor, markRead), { status: 403 });
  }
  const events = await db.query(`SELECT kind FROM santa_records WHERE data->>'entityId'=$1
    AND (kind='notifications' OR data->>'action'='DIGITALIZACAO_ENCAMINHADA') ORDER BY kind`, [docId]);
  assert.deepEqual(events.rows, [{ kind: 'auditLogs' }, { kind: 'notifications' }]);
  await commitRecords(db, recipient, markRead);
  assert.equal((await getRecord(db, recipient, alertPath)).read, true);
  await updateFolderAccess(db, admin, folderId, restrictedRoles, deliveryRoles);
  assert.deepEqual(await scanAlerts(recipient, docId), []);
  assert.equal(await getRecord(db, recipient, alertPath), undefined);
  await assert.rejects(getRecord(db, recipient, documentPath), { status: 403 });
  await assert.rejects(commitRecords(db, recipient, markRead), { status: 403 });
});

for (const [change, reason] of [['acl', 'sem acesso à pasta'], ['conta', 'suspenso'], ['empresa', 'de outra empresa']] as const) {
  test(`Ricoh recusa destinatário ${reason} na preparação e na confirmação, sem salvar parcialmente`, async t => {
    const folderId = 'entrega_' + change;
    const panel = new RicohPanel(), fields = { source: 'file', folderId, recipientId: recipient.uid };
    await deliveryFolder(folderId);
    await panel.login();
    const upload = await panel.prepare(fields);
    assert.equal(upload.status, 200);
    const docId = await preparedDocument(upload.html), count = await fileCount();
    if (change === 'acl') {
      await updateFolderAccess(db, admin, folderId, restrictedRoles, deliveryRoles);
    } else if (change === 'conta') {
      await recipientStatus('suspenso');
      t.after(async () => { await recipientStatus('ativo'); });
    } else {
      const move = (workspace: string) => db.query('UPDATE santa_users SET company_id=$1 WHERE id=$2', [workspace, recipient.uid]);
      await move(outsider.workspaceId);
      t.after(async () => { await move(admin.workspaceId); });
    }
    if (change !== 'acl') assert.ok(!(await panel.request('/api/ricoh/home')).html.includes(recipient.uid));
    assert.equal((await panel.prepare(fields)).status, 403);
    assert.equal((await panel.request(action(upload.html), pdfForm(upload.html))).status, 403);
    assert.equal(await fileCount(), count);
    const records = await db.query(`SELECT kind FROM santa_records WHERE record_id=$1 OR data->>'docId'=$1 OR data->>'entityId'=$1`, [docId]);
    assert.deepEqual(records.rows, []);
  });
}

test('Ricoh TWAIN valida o papel e os metadados antes de acionar o duplex uma única vez', async t => {
  const engine = join(temp, 'captura.cjs'), log = join(temp, 'capturas.txt');
  await writeFile(engine, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args[args.indexOf('--source') + 1] + '\\n');
fs.writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(pdf.toString())});
`, { mode: 0o700 });
  if (process.platform === 'win32') {
    const execute = childProcess.execFile;
    t.mock.method(childProcess, 'execFile', (file: string, args: string[], options: ExecFileOptions, done: (err: ExecFileException | null) => void) => {
      assert.equal(file, engine);
      return execute(process.execPath, [file, ...args], options, done);
    });
  }
  const panel = new RicohPanel();
  await panel.login();
  const fields = { source: 'twain', recipientId: recipient.uid, docTypeId: 'nota' };
  assert.equal((await panel.prepare(fields)).status, 503);
  const previous = { ...process.env };
  t.after(() => { process.env = previous; });
  Object.assign(process.env, { SANTA_CAPTURE_ENGINE: engine, SANTA_SCAN_RICOH_DEVICE: 'Ricoh teste', SANTA_SCAN_RICOH_CNPJ: cnpj });
  const options = await panel.request('/api/ricoh/home');
  assert.match(options.html, /value="twain">Digitalizar na Ricoh/);
  const upload = await panel.prepare(fields);
  assert.equal(upload.status, 200);
  assert.ok(upload.html.includes('name="paper"') && upload.html.includes('value="duplex"'));
  assert.ok(!upload.html.includes('type="file"'));
  const docId = await preparedDocument(upload.html), count = await fileCount();
  const valid = { paper: 'duplex', meta_numero: '501' };
  clientError(await panel.receive(upload.html, { ...valid, paper: 'outro' }));
  clientError(await panel.receive(upload.html, { paper: 'duplex' }));
  clientError(await panel.receive(upload.html, { ...valid, csrf: 'invalido' }));
  await recipientStatus('suspenso');
  try {
    assert.equal((await panel.receive(upload.html, valid)).status, 403);
  } finally {
    await recipientStatus('ativo');
  }
  await assert.rejects(readFile(log), { code: 'ENOENT' });
  const saved = await panel.receive(upload.html, valid);
  assert.equal(saved.status, 200);
  assert.ok(saved.html.includes(recipient.displayName));
  assert.equal((await panel.receive(upload.html, valid)).status, 200);
  assert.equal(await readFile(log, 'utf8'), 'duplex\n');
  assert.equal(await fileCount(), count + 1);
  assert.equal((await scanAlerts(recipient, docId)).length, 1);
  const document = await getRecord(db, recipient, `workspaces/${recipient.workspaceId}/documents/${docId}`);
  assert.equal(document.metadata.numero, '501');
  assert.equal((await panel.request('/api/ricoh/home')).status, 401);
});

test('APK da MP 501 usa JSON, sessão, preparo com destinatário e confirmação por protocolo', async () => {
  const panel = new RicohPanel();
  async function call(route: string, fields?: Record<string, string>, status = 200) {
    const response = await panel.request('/api/ricoh' + route, fields && new URLSearchParams(fields), true);
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
    return JSON.parse(response.html);
  }
  const login = await call('');
  await call('/login', { cnpj, username: 'operador', password, csrf: login.csrf });
  const home = await call('/home');
  assert.equal(home.smb, true);
  assert.equal(home.twain, false);
  assert.ok(home.people.some((member: {id: string}) => member.id === recipient.uid));
  assert.ok(!JSON.stringify(home).includes(outsider.uid));
  await call('/prepare', { source: 'file', csrf: home.csrf }, 400);
  await call('/prepare', { source: 'smb', csrf: home.csrf, folderId: 'invalido/..' }, 400);
  const job = await call('/prepare', { source: 'smb', csrf: home.csrf, recipientId: recipient.uid });
  assert.match(job.code, /^\d{10}$/);
  const route = '/uploads/' + job.ticket, confirm = { csrf: home.csrf, nonce: job.nonce };
  const pending = await call(route, confirm, 409);
  assert.ok(pending.error);
  await writeFile(join(inbox, cnpj, job.code + '.pdf'), pdf);
  const { receipt } = await call(route, confirm);
  assert.match(receipt.code, /^SCN-/);
  assert.ok(receipt.recipient.includes(recipient.displayName));
  assert.deepEqual((await call(route)).receipt, receipt);
  await call('/home', undefined, 401);
});
