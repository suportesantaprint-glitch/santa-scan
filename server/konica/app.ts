import express from 'express';
import multer from 'multer';
import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { login, audit, safeId, tokenHash, type Actor } from '../postgres/accounts.ts';
import { fail, HttpError, type Database, type SqlClient } from '../postgres/db.ts';
import { fileRoot } from '../postgres/files.ts';
import { commitRecords, getRecord, queryRecords } from '../postgres/records.ts';
import { panelCsp, panelCss, panelScript, loginPage, destinationPage, uploadPage, receiptPage, errorPage, helpPage } from './ui.ts';

const COOKIE = 'santa_panel', LOGIN_COOKIE = 'santa_panel_login';
export const PANEL_MAX_FILE_SIZE = 50 * 1024 * 1024;
const writers = ['admin', 'gestor', 'operador'];
const stamp = { __santaServerTime: true };
const identifier = /^[a-zA-Z0-9_-]{1,128}$/;
const capability = /^[A-Za-z0-9_-]{43}$/;
const field = (body: any, name: string, max = 200) => typeof body?.[name] === 'string' && body[name].length <= max ? body[name].trim() : '';
const cookie = (req: express.Request, name: string) => (req.get('cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))?.slice(name.length + 1) || '';
function key() {
  const value = process.env.SANTA_SCAN_SIGNING_KEY;
  if (!value || value.length < 32) fail(503, 'O servidor ainda precisa ser configurado pelo responsável pela implantação.');
  return value;
}
const sign = (value: string) => createHmac('sha256', key()).update(value).digest('base64url');
function equals(one: string, two: string) {
  const a = Buffer.from(one), b = Buffer.from(two); return a.length === b.length && timingSafeEqual(a, b);
}
function validOrigin(value: string, local: boolean) {
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) fail(503, 'O endereço seguro do servidor não está configurado. Avise o responsável pela implantação.');
  return url.origin;
}
function panelOrigin(req: express.Request) {
  const configured = process.env.SANTA_SCAN_PANEL_ORIGIN || process.env.WEB_ORIGIN;
  if (process.env.NODE_ENV === 'production' && !configured) fail(503, 'Configure o endereço HTTPS público do Santa Scan antes de usar o painel.');
  return validOrigin(configured || `http://127.0.0.1:${req.socket.localPort}`, !configured);
}
function setCookie(req: express.Request, res: express.Response, name: string, value: string, age: number) {
  res.append('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${panelOrigin(req).startsWith('https:') ? '; Secure' : ''}`);
}
function loginCsrf(req: express.Request, res: express.Response) {
  const content = randomBytes(24).toString('base64url') + '.' + (Date.now() + 600000);
  const csrf = content + '.' + sign('login:' + content); setCookie(req, res, LOGIN_COOKIE, csrf, 600); return csrf;
}
function checkLoginCsrf(req: express.Request) {
  const supplied = field(req.body, 'csrf', 200), expected = cookie(req, LOGIN_COOKIE), parts = supplied.split('.');
  if (!supplied || !equals(supplied, expected) || parts.length !== 3 || !Number.isFinite(Number(parts[1])) || Number(parts[1]) < Date.now() || !equals(parts[2], sign('login:' + parts[0] + '.' + parts[1]))) fail(403, 'A tela de acesso expirou. Volte ao início e tente novamente.');
}
function formCsrf(req: express.Request) { return sign('panel:' + cookie(req, COOKIE)); }
function checkFormCsrf(req: express.Request) {
  if (!equals(field(req.body, 'csrf', 200), formCsrf(req))) fail(403, 'Esta operação não foi autorizada. Abra o acesso novamente.');
}
async function sessionActor(client: SqlClient, hash: string, lock = false): Promise<Actor> {
  const { rows } = await client.query(`SELECT u.id AS uid,u.company_id AS "workspaceId",c.cnpj,u.username,u.display_name AS "displayName",u.role,u.department
    FROM santa_panel_sessions p JOIN santa_sessions s ON s.token_hash=p.token_hash JOIN santa_users u ON u.id=s.user_id JOIN santa_companies c ON c.id=u.company_id
    WHERE p.token_hash=$1 AND s.expires_at>now() AND u.active=true ${lock ? 'FOR SHARE OF s,u' : ''}`, [hash]);
  if (!rows[0] || !writers.includes(rows[0].role)) fail(401, 'Seu acesso expirou ou não permite digitalização. Entre novamente.');
  return rows[0];
}
async function panelActor(db: Database, req: express.Request) {
  const token = cookie(req, COOKIE); if (!capability.test(token)) fail(401, 'Entre com CNPJ, usuário e senha para continuar.');
  return sessionActor(db, tokenHash(token));
}
async function folderFor(client: SqlClient, actor: Actor, id: string) {
  if (!identifier.test(id)) fail(400, 'Pasta inválida.');
  const folder = await getRecord(client, actor, `workspaces/${actor.workspaceId}/folders/${id}`);
  if (!folder || (actor.role !== 'admin' && !folder.accessRoles?.includes(actor.role))) fail(403, 'Você não tem acesso à pasta selecionada.');
  return folder;
}
async function typeFor(client: SqlClient, actor: Actor, id: string) {
  if (!identifier.test(id)) fail(400, 'Tipo de documento inválido.');
  const type = await getRecord(client, actor, `workspaces/${actor.workspaceId}/docTypes/${id}`);
  if (!type) fail(400, 'O tipo de documento não está disponível.');
  return type;
}
const defaultFolder = (actor: Actor) => ({ workspaceId: actor.workspaceId, name: 'Entrada de digitalizações', parentId: '', department: 'Geral', retentionPolicyId: '', accessRoles: ['admin', 'gestor', 'operador', 'auditor'], ownerId: actor.uid, createdAt: stamp, updatedAt: stamp });
const defaultType = (actor: Actor) => ({ workspaceId: actor.workspaceId, code: 'SCAN', name: 'Documento digitalizado', description: 'PDF enviado pela multifuncional.', retentionPolicyId: '', fields: [], ownerId: actor.uid, createdAt: stamp, updatedAt: stamp });

export function installKonica(app: express.Express, db: Database, uploadOrigin: () => string) {
  const router = express.Router(), basePath = '/api/konica';
  const base = (req: express.Request) => panelOrigin(req) + basePath;
  const html = (res: express.Response, content: string, status = 200) => res.status(status).type('html').send(content);
  const route = (fn: (req: express.Request, res: express.Response) => Promise<any>) => (req: express.Request, res: express.Response, next: express.NextFunction) => { Promise.resolve(fn(req, res)).catch(next); };
  router.use((_req, res, next) => { res.set({ 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': panelCsp }); next(); });
  router.use((req, res, next) => {
    if (process.env.SANTA_SCAN_PANEL_ORIGIN && req.get('x-santa-panel-proxy') === 'vercel' && req.method === 'GET') {
      res.redirect(303, panelOrigin(req) + req.originalUrl); return;
    }
    next();
  });
  router.use(express.urlencoded({ extended: false, limit: '16kb', parameterLimit: 30 }));
  router.get('/assets/panel.css', (_req, res) => { res.type('css').send(panelCss); });
  router.get('/assets/panel.js', (_req, res) => { res.type('js').send(panelScript); });
  const showLogin = (req: express.Request, res: express.Response, message = '', status = 200) => html(res, loginPage(base(req), loginCsrf(req, res), message, { cnpj: field(req.body, 'cnpj', 18), username: field(req.body, 'username', 80) }), status);
  router.get('/', route(async (req, res) => {
    const current = cookie(req, COOKIE);
    if (capability.test(current)) await db.query('DELETE FROM santa_sessions WHERE token_hash=$1 AND EXISTS(SELECT 1 FROM santa_panel_sessions WHERE token_hash=$1)', [tokenHash(current)]);
    setCookie(req, res, COOKIE, '', 0); showLogin(req, res);
  }));
  router.get('/help', (req, res) => html(res, helpPage(base(req))));
  router.post('/login', route(async (req, res) => {
    checkLoginCsrf(req);
    const credentials = { cnpj: field(req.body, 'cnpj', 18), username: field(req.body, 'username', 80), password: typeof req.body.password === 'string' ? req.body.password : '' };
    try {
      const result = await login(db, credentials, req.get('x-santa-client-ip') || req.ip || 'local');
      if (!writers.includes(result.user.role)) {
        await db.query('DELETE FROM santa_sessions WHERE token_hash=$1', [tokenHash(result.token)]);
        return showLogin(req, res, 'Seu perfil permite consulta. Peça ao administrador acesso para digitalizar.', 403);
      }
      await db.transaction(async client => {
        await client.query("UPDATE santa_sessions SET expires_at=now()+interval '15 minutes' WHERE token_hash=$1", [tokenHash(result.token)]);
        await client.query('INSERT INTO santa_panel_sessions(token_hash) VALUES($1)', [tokenHash(result.token)]);
      });
      setCookie(req, res, COOKIE, result.token, 900); setCookie(req, res, LOGIN_COOKIE, '', 0);
      return res.redirect(303, base(req) + '/home');
    } catch (error) {
      if (error instanceof HttpError && [400, 401, 429].includes(error.status)) return showLogin(req, res, error.message, error.status);
      throw error;
    } finally { credentials.password = ''; if (req.body) delete req.body.password; }
  }));
  router.post('/logout', route(async (req, res) => {
    checkFormCsrf(req); const token = cookie(req, COOKIE);
    if (capability.test(token)) await db.query('DELETE FROM santa_sessions WHERE token_hash=$1 AND EXISTS(SELECT 1 FROM santa_panel_sessions WHERE token_hash=$1)', [tokenHash(token)]);
    setCookie(req, res, COOKIE, '', 0); return res.redirect(303, base(req));
  }));
  router.get('/home', route(async (req, res) => {
    const actor = await panelActor(db, req), root = `workspaces/${actor.workspaceId}`;
    const [company, folders, types] = await Promise.all([
      getRecord(db, actor, root), queryRecords(db, actor, { path: root + '/folders', limit: 200 }), queryRecords(db, actor, { path: root + '/docTypes', limit: 200 }),
    ]);
    return html(res, destinationPage({ base: base(req), csrf: formCsrf(req), company: company.name, cnpj: actor.cnpj, user: actor.displayName, folders: folders.filter(folder => actor.role === 'admin' || folder.data.accessRoles?.includes(actor.role)), types }));
  }));
  router.post('/prepare', route(async (req, res) => {
    const actor = await panelActor(db, req); checkFormCsrf(req);
    const folderId = field(req.body, 'folderId', 128) || 'konica_entrada', docTypeId = field(req.body, 'docTypeId', 128) || 'konica_documento';
    const root = `workspaces/${actor.workspaceId}`;
    let folder = await getRecord(db, actor, `${root}/folders/${folderId}`), type = await getRecord(db, actor, `${root}/docTypes/${docTypeId}`);
    if (folderId !== 'konica_entrada' || folder) folder = await folderFor(db, actor, folderId); else folder = defaultFolder(actor);
    if (docTypeId !== 'konica_documento' || type) type = await typeFor(db, actor, docTypeId); else type = defaultType(actor);
    const origin = validOrigin(uploadOrigin(), !process.env.WEB_ORIGIN);
    const title = field(req.body, 'title') || 'Digitalização ' + new Intl.DateTimeFormat('pt-BR', { timeZone: process.env.SANTA_SCAN_TIMEZONE || 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
    const ticket = randomBytes(32).toString('base64url');
    await db.query(`INSERT INTO santa_panel_uploads(token_hash,session_hash,workspace_id,user_id,doc_id,folder_id,doc_type_id,title,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '10 minutes')`, [tokenHash(ticket), tokenHash(cookie(req, COOKIE)), actor.workspaceId, actor.uid, `doc_${safeId()}`, folderId, docTypeId, title]);
    const company = await getRecord(db, actor, root);
    return html(res, uploadPage({ base: base(req), action: origin + basePath + '/uploads/' + ticket, csrf: formCsrf(req), nonce: sign('upload:' + ticket), user: actor.displayName, company: company.name, title, folder: folder.name, type: type.name, fields: type.fields }));
  }));
  const ticketInfo = async (ticket: string) => {
    if (!capability.test(ticket)) fail(403, 'O envio não está autorizado. Entre novamente.');
    const { rows } = await db.query('SELECT * FROM santa_panel_uploads WHERE token_hash=$1 AND expires_at>now()', [tokenHash(ticket)]);
    if (!rows[0]) fail(410, 'O prazo de envio terminou. Entre novamente para digitalizar.');
    return rows[0];
  };
  router.get('/uploads/:ticket', route(async (req, res) => {
    const ticket = await ticketInfo(req.params.ticket);
    if (ticket.status === 'complete') return html(res, receiptPage(base(req), ticket.result));
    await sessionActor(db, ticket.session_hash || '');
    return html(res, errorPage(base(req), 'Não há confirmação de salvamento para este envio. Se o navegador ainda estiver enviando o arquivo, aguarde. Caso tenha terminado sem confirmação, volte ao acesso antes de refazer a digitalização.'));
  }));
  const upload = multer({ storage: multer.diskStorage({
    destination: (_req, _file, cb) => { mkdir(fileRoot(), { recursive: true }).then(() => cb(null, fileRoot())).catch(error => cb(error, '')); },
    filename: (_req, _file, cb) => cb(null, safeId() + '.bin'),
  }), limits: { fileSize: PANEL_MAX_FILE_SIZE, files: 1, fields: 20, fieldSize: 4096, fieldNameSize: 100 } });
  router.post('/uploads/:ticket', route(async (req, res) => {
    const rawTicket = req.params.ticket, initial = await ticketInfo(rawTicket);
    if (initial.status === 'complete') return html(res, receiptPage(base(req), initial.result));
    await sessionActor(db, initial.session_hash || '');
    let committed = false;
    try {
      await new Promise<void>((resolve, reject) => upload.single('file')(req, res, error => error ? reject(error) : resolve()));
      if (!equals(field(req.body, 'nonce', 200), sign('upload:' + rawTicket))) fail(403, 'A confirmação de envio é inválida. Volte ao acesso.');
      const file = req.file; if (!file || file.size < 5) fail(400, 'Selecione um PDF digitalizado antes de salvar.');
      const handle = await open(file.path, 'r');
      try { const bytes = Buffer.alloc(5); await handle.read(bytes, 0, 5, 0); if (bytes.toString() !== '%PDF-') fail(415, 'A multifuncional deve enviar PDF ou PDF Compacto. Ajuste o formato e digitalize novamente.'); }
      finally { await handle.close(); }
      const hash = createHash('sha256'); for await (const bytes of createReadStream(file.path)) hash.update(bytes); const sha256 = hash.digest('hex');
      const result = await db.transaction(async client => {
        await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [initial.workspace_id]);
        const current = await client.query('SELECT * FROM santa_panel_uploads WHERE token_hash=$1 AND expires_at>now() FOR UPDATE', [tokenHash(rawTicket)]);
        const ticket = current.rows[0]; if (!ticket) fail(410, 'O prazo de envio terminou. O documento não foi salvo.');
        if (ticket.status === 'complete') return { receipt: ticket.result, saved: false };
        const actor = await sessionActor(client, ticket.session_hash || '', true), root = `workspaces/${actor.workspaceId}`;
        const operations: any[] = [];
        let folder = await getRecord(client, actor, `${root}/folders/${ticket.folder_id}`), type = await getRecord(client, actor, `${root}/docTypes/${ticket.doc_type_id}`);
        if (!folder && ticket.folder_id === 'konica_entrada') { folder = defaultFolder(actor); operations.push({ type: 'set', path: `${root}/folders/${ticket.folder_id}`, data: folder }); }
        else folder = await folderFor(client, actor, ticket.folder_id);
        if (!type && ticket.doc_type_id === 'konica_documento') { type = defaultType(actor); operations.push({ type: 'set', path: `${root}/docTypes/${ticket.doc_type_id}`, data: type }); }
        else type = await typeFor(client, actor, ticket.doc_type_id);
        const metadata = Object.create(null);
        for (const item of type.fields) {
          if (!/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(item.key) || ['constructor', 'prototype', '__proto__'].includes(item.key)) fail(400, 'O tipo de documento tem um campo inválido. Avise o administrador.');
          const value = field(req.body, 'meta_' + item.key);
          if (item.required && !value) fail(400, `Preencha o campo ${String(item.label).slice(0, 80)} antes de salvar.`);
          metadata[item.key] = value;
        }
        let retentionUntil = '';
        if (type.retentionPolicyId) {
          const policy = await getRecord(client, actor, `${root}/retentionPolicies/${type.retentionPolicyId}`);
          if (policy) {
            if (policy.finalDestination === 'guarda_permanente') retentionUntil = 'Guarda Permanente';
            else { const date = new Date(); date.setUTCFullYear(date.getUTCFullYear() + Number(policy.currentYears) + Number(policy.intermediateYears)); retentionUntil = date.toISOString().slice(0, 10); }
          }
        }
        const latin = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const original = latin.includes('\uFFFD') ? file.originalname : latin;
        const fileName = original.replace(/^.*[\\/]/, '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 180).replace(/\.pdf$/i, '') + '.pdf';
        const storagePath = `${root}/documents/${ticket.doc_id}/versions/1/${file.filename}.pdf`;
        const code = `SCN-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${ticket.doc_id.slice(-12).toUpperCase()}`;
        await client.query('INSERT INTO santa_files(path,workspace_id,doc_id,version,owner_id,file_name,mime_type,file_size,sha256,disk_name) VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9)', [storagePath, actor.workspaceId, ticket.doc_id, actor.uid, fileName, 'application/pdf', file.size, sha256, file.filename]);
        operations.push({ type: 'set', path: `${root}/documents/${ticket.doc_id}`, data: {
          workspaceId: actor.workspaceId, folderId: ticket.folder_id, docTypeId: ticket.doc_type_id, docTypeName: type.name, code, title: ticket.title,
          fileName, mimeType: 'application/pdf', fileSize: file.size, ocrText: '', summary: '', metadata, tags: ['bizhub'], version: 1, status: 'indexado',
          checkedOutBy: '', checkedOutByName: '', retentionUntil, signatureStatus: 'nao_requerida', sha256, storagePath,
          ownerId: actor.uid, ownerName: actor.displayName, createdAt: stamp, updatedAt: stamp,
        } }, { type: 'set', path: `${root}/documents/${ticket.doc_id}/versions/ver_1`, data: {
          workspaceId: actor.workspaceId, docId: ticket.doc_id, versionNumber: 1, notes: 'Envio pelo painel de digitalização bizhub.', fileName, fileSize: file.size,
          sha256, storagePath, authorId: actor.uid, authorName: actor.displayName, createdAt: stamp,
        } });
        const scoped: Database = { query: (sql, values) => client.query(sql, values), transaction: work => work(client), close: async () => {} };
        await commitRecords(scoped, actor, operations);
        await audit(client, actor, 'DOCUMENTO_RECEBIDO_PAINEL_BIZHUB', ticket.doc_id, ticket.title);
        const company = await getRecord(client, actor, root);
        const receipt = { docId: ticket.doc_id, title: ticket.title, company: company.name, folder: folder.name, code, user: actor.displayName, size: file.size };
        await client.query("UPDATE santa_panel_uploads SET status='complete',result=$1 WHERE token_hash=$2", [JSON.stringify(receipt), tokenHash(rawTicket)]);
        await client.query('DELETE FROM santa_sessions WHERE token_hash=$1', [ticket.session_hash]);
        return { receipt, saved: true };
      });
      committed = result.saved;
      return html(res, receiptPage(base(req), result.receipt));
    } finally {
      if (!committed && req.file) {
        // A lost COMMIT acknowledgement must never cause deletion of a saved document.
        const referenced = await db.query('SELECT 1 FROM santa_files WHERE disk_name=$1', [req.file.filename]).then(result => Boolean(result.rows[0])).catch(() => true);
        if (!referenced) await unlink(req.file.path).catch(() => {});
      }
    }
  }));
  router.use((error: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof multer.MulterError || error?.type === 'entity.too.large' ? 413 : 503;
    const message = error instanceof HttpError ? error.message : status === 413 ? 'O envio excedeu os limites. Use um PDF de até 50 MiB, com um único arquivo por envio.' : 'Não foi possível acessar o servidor. Avise o responsável e tente novamente quando a conexão voltar.';
    const raw = req.path.split('/').pop() || '';
    const retry = req.path.startsWith('/uploads/') && capability.test(raw) ? uploadOrigin() + basePath + '/uploads/' + raw : undefined;
    let back = basePath; try { back = base(req); } catch { }
    return html(res, errorPage(back, message, retry), status);
  });
  app.use(basePath, router);
}
