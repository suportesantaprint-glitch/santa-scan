import express from 'express';
import type { Database } from './db.ts';
import { fail, HttpError } from './db.ts';
import { authenticate, login, provision, tokenHash, updatePassword, audit, type Actor } from './accounts.ts';
import { commitRecords, getRecord, queryRecords, folderAccessSql, updateFolderAccess } from './records.ts';
import { inspectGedAcl } from '../gedAclPreflight.ts';
import { asyncRoute, installFiles, ocrFile, deleteQueuedFiles, fileRoot } from './files.ts';
import { access, mkdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { extractOcr } from '../ocr.ts';
import multer from 'multer';
import { installCapture } from './capture.ts';
import { installPanel } from '../panel/app.ts';

export function createPostgresApp(db: Database, origin: () => string = () => (process.env.PUBLIC_API_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, '')) {
  const app = express(); app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); next(); });
  app.use(express.json({ limit: '2mb' }));
  for (const vendor of ['konica', 'ricoh'] as const) {
    installPanel(app, db, origin, vendor);
    app.get('/' + vendor, (_req, res) => { res.redirect(303, '/api/' + vendor); });
  }
  const authorize = (req: express.Request) => authenticate(db, (req.get('authorization') || '').replace(/^Bearer /, ''));
  app.get('/api/health', (_req, res) => { res.json({ ok: true, service: 'santa-scan-api', version: '1.0.0', database: 'postgresql' }); });
  app.get('/api/ready', asyncRoute(async (_req, res) => {
    let database = false, files = false, panel = false;
    try { await db.query('SELECT 1 FROM santa_companies LIMIT 1'); database = true; } catch { }
    try { await db.query('SELECT 1 FROM santa_panel_sessions LIMIT 1'); panel = true; } catch { }
    try { await mkdir(fileRoot(), { recursive: true }); await access(fileRoot(), constants.W_OK | constants.R_OK); files = true; } catch { }
    const signing = Boolean(process.env.SANTA_SCAN_SIGNING_KEY && process.env.SANTA_SCAN_SIGNING_KEY.length >= 32);
    const configured = database && panel && files && signing;
    res.status(configured ? 200 : 503).json({ configured, features: { database, panel, files, signing, ocr: Boolean(process.env.GEMINI_API_KEY), search: database } });
  }));
  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    const result = await login(db, req.body, req.get('x-santa-client-ip') || req.get('cf-connecting-ip') || req.ip || 'local'); res.json(result);
  }));
  app.get('/api/auth/session', asyncRoute(async (req, res) => { res.json({ user: await authorize(req) }); }));
  app.post('/api/auth/logout', asyncRoute(async (req, res) => {
    await db.query('DELETE FROM santa_sessions WHERE token_hash=$1', [tokenHash((req.get('authorization') || '').replace(/^Bearer /, ''))]); res.json({ ok: true });
  }));
  app.post('/api/auth/accounts/:workspaceId', asyncRoute(async (req, res) => {
    const actor = await authorize(req);
    if (actor.role !== 'admin' || actor.workspaceId !== req.params.workspaceId) fail(403, 'Acesso administrativo obrigatório.');
    const created = await provision(db, { ...req.body, cnpj: actor.cnpj, workspaceId: actor.workspaceId, companyName: undefined }, actor);
    res.status(201).json({ uid: created.uid, username: created.username });
  }));
  app.post('/api/auth/password', asyncRoute(async (req, res) => {
    const actor = await authorize(req), { workspaceId, currentPassword, newPassword } = req.body || {};
    if (workspaceId !== actor.workspaceId || typeof currentPassword !== 'string' || currentPassword.length > 256 || typeof newPassword !== 'string') fail(400, 'Dados inválidos.');
    await updatePassword(db, actor, actor.uid, newPassword, currentPassword); res.json({ changed: true });
  }));
  app.post('/api/auth/accounts/:workspaceId/:userId/reset-password', asyncRoute(async (req, res) => {
    const actor = await authorize(req);
    if (actor.workspaceId !== req.params.workspaceId || actor.role !== 'admin' || typeof req.body?.password !== 'string') fail(403, 'Acesso administrativo obrigatório.');
    await updatePassword(db, actor, req.params.userId, req.body.password); res.json({ changed: true });
  }));
  app.post('/api/data/get', asyncRoute(async (req, res) => {
    const data = await getRecord(db, await authorize(req), req.body?.path); res.json({ exists: data !== undefined, data });
  }));
  app.post('/api/data/query', asyncRoute(async (req, res) => {
    res.json({ documents: await queryRecords(db, await authorize(req), req.body) });
  }));
  app.post('/api/data/commit', asyncRoute(async (req, res) => {
    await commitRecords(db, await authorize(req), req.body?.operations); res.json({ committed: true });
  }));
  installFiles(app, db, authorize, origin);
  installCapture(app, db, authorize);
  app.post('/api/ocr/extract', asyncRoute(async (req, res) => {
    const actor = await authorize(req), body = req.body || {};
    if (body.workspaceId !== actor.workspaceId || !['admin', 'gestor', 'operador'].includes(actor.role)) fail(403, 'OCR não autorizado.');
    const file = body.storagePath ? await ocrFile(db, actor, body.storagePath) : undefined;
    res.json(await extractOcr({ fileName: body.fileName, ...file, textContent: typeof body.textContent === 'string' ? body.textContent.slice(0, 30000) : undefined, availableDocTypes: Array.isArray(body.availableDocTypes) ? body.availableDocTypes.slice(0, 50) : [] }));
  }));
  app.get('/api/ged/:workspaceId/preflight', asyncRoute(async (req, res) => {
    const actor = await authorize(req);
    if (actor.workspaceId !== req.params.workspaceId || actor.role !== 'admin') fail(403, 'Acesso administrativo obrigatório.');
    res.json(await inspectGedAcl(db, actor.workspaceId));
  }));
  app.patch('/api/ged/:workspaceId/folders/:folderId/access', asyncRoute(async (req, res) => {
    const actor = await authorize(req);
    if (actor.workspaceId !== req.params.workspaceId || actor.role !== 'admin') fail(403, 'Acesso administrativo obrigatório.');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(req.params.folderId)) fail(400, 'Pasta inválida.');
    const { accessRoles, expectedRoles } = req.body || {};
    await updateFolderAccess(db, actor, req.params.folderId, accessRoles, expectedRoles);
    res.json({ updated: true });
  }));
  app.get('/api/search/:workspaceId', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (req.params.workspaceId !== actor.workspaceId) fail(403, 'Empresa não autorizada.');
    const q = String(req.query.q || '*').slice(0, 200).trim(), page = Math.max(1, Math.min(10000, Math.floor(Number(req.query.page) || 1))), perPage = Math.max(1, Math.min(50, Math.floor(Number(req.query.perPage) || 20)));
    const values: unknown[] = [actor.workspaceId, actor.role], clauses = ["r.workspace_id=$1", "r.kind='documents'", folderAccessSql('r.workspace_id', "r.data->>'folderId'", '$2')];
    if (q && q !== '*') { values.push(q, `%${q.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(search_text @@ plainto_tsquery('portuguese',$${values.length - 1}) OR data::text ILIKE $${values.length})`); }
    for (const key of ['status', 'docTypeId', 'folderId']) if (req.query[key]) { values.push(key, String(req.query[key]).slice(0, 128)); clauses.push(`data->>$${values.length - 1}=$${values.length}`); }
    if (req.query.onlyCheckedOut === 'true') clauses.push("coalesce(data->>'checkedOutBy','')<>''");
    const where = clauses.join(' AND '), count = await db.query(`SELECT count(*)::integer AS found FROM santa_records r WHERE ${where}`, values);
    const docs = await db.query(`SELECT record_id,data FROM santa_records r WHERE ${where} ORDER BY updated_at DESC,path LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, perPage, (page - 1) * perPage]);
    res.json({ found: count.rows[0].found, page, perPage, documents: docs.rows.map((r) => ({ ...r.data, id: r.record_id })) });
  }));
  app.post('/api/functions/reindexWorkspaceDocuments', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.role !== 'admin' || req.body.workspaceId !== actor.workspaceId) fail(403, 'Acesso administrativo obrigatório.');
    const { rows } = await db.query("SELECT count(*)::integer AS indexed FROM santa_records WHERE workspace_id=$1 AND kind='documents'", [actor.workspaceId]);
    res.json({ data: rows[0] });
  }));
  app.post('/api/functions/approveRetentionExpunge', asyncRoute(async (req, res) => {
    const actor = await authorize(req), { workspaceId, docId } = req.body || {};
    if (actor.role !== 'admin' || workspaceId !== actor.workspaceId || !/^[\w-]{1,128}$/.test(docId)) fail(403, 'Expurgo não autorizado.');
    await db.transaction(async (client) => {
      await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [workspaceId]);
      const fresh = await authenticate(client, (req.get('authorization') || '').replace(/^Bearer /, ''));
      if (fresh.role !== 'admin' || fresh.workspaceId !== workspaceId) fail(403, 'Expurgo não autorizado.');
      const path = `workspaces/${workspaceId}/documents/${docId}`, document = await getRecord(client, fresh, path);
      if (document?.status !== 'expurgo_pendente') fail(409, 'Documento não aguarda expurgo.');
      const files = await client.query('SELECT disk_name FROM santa_files WHERE workspace_id=$1 AND doc_id=$2 FOR UPDATE', [workspaceId, docId]);
      for (const file of files.rows) await client.query('INSERT INTO santa_file_deletions(disk_name) VALUES($1) ON CONFLICT DO NOTHING', [file.disk_name]);
      await client.query('DELETE FROM santa_uploads WHERE workspace_id=$1 AND doc_id=$2', [workspaceId, docId]);
      await client.query('DELETE FROM santa_files WHERE workspace_id=$1 AND doc_id=$2', [workspaceId, docId]);
      await client.query('DELETE FROM santa_records WHERE workspace_id=$1 AND (path=$2 OR collection_path=$3 OR collection_path=$4)', [workspaceId, path, `${path}/versions`, `${path}/comments`]);
      await audit(client, fresh, 'EXPURGO_APROVADO_E_EXECUTADO', docId, document.title);
    });
    await deleteQueuedFiles(db); res.json({ data: { deleted: true } });
  }));
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Rota não encontrada.' }); });
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' || error?.type === 'entity.too.large' ? 413 : error instanceof SyntaxError || error?.code === '23505' ? 400 : 500;
    if (status === 500) console.error('API PostgreSQL:', error?.name, error?.code);
    res.status(status).json({ error: error instanceof HttpError ? error.message : status === 413 ? 'Arquivo ou requisição muito grande.' : status === 400 ? 'Dados inválidos ou usuário já cadastrado.' : 'Serviço indisponível. Verifique o servidor.' });
  });
  return app;
}
