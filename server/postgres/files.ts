import path from 'node:path';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import type { Express, Request, Response } from 'express';
import type { Actor } from './accounts.ts';
import { safeId, tokenHash } from './accounts.ts';
import type { Database, SqlClient } from './db.ts';
import { fail } from './db.ts';
import { MAX_FILE_SIZE, MAX_OCR_SIZE, SAFE_ID, isDocumentStoragePath, validFileTarget } from '../policy.ts';
import { isExpunged, requireDocumentAccess, requireFolderAccess } from './records.ts';

export type Authorizer = (req: Request) => Promise<Actor>;
export const asyncRoute = (fn: (req: Request, res: Response) => Promise<any>) => (req: Request, res: Response, next: any) => { Promise.resolve(fn(req, res)).catch(next); };
export function fileRoot() { return path.resolve(process.env.SANTA_SCAN_DATA_DIR || './data', 'files'); }
export function diskPath(name: string) {
  if (!/^[a-f0-9]{32}\.bin$/.test(name)) fail(400, 'Arquivo inválido.');
  return path.join(fileRoot(), name);
}
function secret() {
  const value = process.env.SANTA_SCAN_SIGNING_KEY;
  if (!value || value.length < 32) fail(503, 'Configure a chave permanente de assinatura do servidor.');
  return value;
}
const sessionHashPattern = /^[a-f0-9]{64}$/;
const uploadTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const writerRoles = new Set(['admin', 'gestor', 'operador']);

function requestSessionHash(req: Request) {
  return tokenHash((req.get('authorization') || '').replace(/^Bearer /, ''));
}

// A capability is usable only while its original session and account remain valid.
async function capabilityActor(client: SqlClient, sessionHash: string, lock = false): Promise<Actor> {
  if (!sessionHashPattern.test(sessionHash)) fail(403, 'Autorização inválida ou expirada.');
  const query = `SELECT u.id AS uid,u.company_id AS "workspaceId",c.cnpj,u.username,u.display_name AS "displayName",u.role,u.department
    FROM santa_sessions s JOIN santa_users u ON u.id=s.user_id JOIN santa_companies c ON c.id=u.company_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true`;
  let result = await client.query(query, [sessionHash]);
  if (lock && result.rows[0]) {
    // Password resets lock the user before revoking sessions; use the same order.
    await client.query('SELECT id FROM santa_users WHERE id=$1 FOR SHARE', [result.rows[0].uid]);
    await client.query('SELECT token_hash FROM santa_sessions WHERE token_hash=$1 FOR SHARE', [sessionHash]);
    result = await client.query(query, [sessionHash]);
  }
  return result.rows[0] || fail(403, 'Autorização inválida ou expirada.');
}

type UploadTarget = { workspace_id: string; doc_id: string; version: number; owner_id: string; folder_id?: string | null };
type UploadTicket = UploadTarget & { token_hash: string; session_hash: string; path: string; file_size: string | number; file_name: string; mime_type: string };

async function requireUploadAccess(client: SqlClient, actor: Actor, target: UploadTarget) {
  if (actor.uid !== target.owner_id || actor.workspaceId !== target.workspace_id || !writerRoles.has(actor.role)) fail(403, 'Envio não autorizado.');
  const document = await requireDocumentAccess(client, actor, target.doc_id, true);
  if (target.folder_id) {
    await requireFolderAccess(client, actor, target.folder_id);
    if (document && document.folderId !== target.folder_id) fail(409, 'Pasta do documento foi alterada.');
  }
  if (document) {
    if (['expurgo', 'expurgo_pendente'].includes(document.status) || document.checkedOutBy && document.checkedOutBy !== actor.uid && actor.role === 'operador') fail(409, 'Documento bloqueado.');
    if (target.version !== document.version + 1) fail(409, 'Versão inválida.');
  } else {
    if (await isExpunged(client, actor, target.doc_id)) fail(409, 'Documento expurgado.');
    if (target.version !== 1) fail(409, 'Versão inválida.');
  }
}

type DownloadCapability = { path: string; sessionHash: string; expires: number };
function downloadToken(storagePath: string, sessionHash: string) {
  const data = Buffer.from(JSON.stringify({ path: storagePath, sessionHash, expires: Date.now() + 300000 } satisfies DownloadCapability)).toString('base64url');
  return data + '.' + createHmac('sha256', secret()).update(data).digest('base64url');
}
export function verifyDownloadToken(token: string): DownloadCapability {
  const [data, signature, extra] = token.split('.');
  if (!data || !signature || extra !== undefined || token.length > 1500 || !/^[A-Za-z0-9_-]+$/.test(data) || !uploadTokenPattern.test(signature)) fail(403, 'Link inválido.');
  const expected = createHmac('sha256', secret()).update(data).digest(), supplied = Buffer.from(signature, 'base64url');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) fail(403, 'Link inválido.');
  let payload: Partial<DownloadCapability> | null;
  try { payload = JSON.parse(Buffer.from(data, 'base64url').toString()); } catch { fail(403, 'Link inválido.'); }
  if (!payload || typeof payload.path !== 'string' || typeof payload.sessionHash !== 'string' || !sessionHashPattern.test(payload.sessionHash) || typeof payload.expires !== 'number' || !Number.isFinite(payload.expires) || payload.expires < Date.now()) fail(403, 'Link expirado.');
  return payload as DownloadCapability;
}

async function requireReferencedFile(client: SqlClient, actor: Actor, storagePath: string) {
  const { rows } = await client.query('SELECT * FROM santa_files WHERE path=$1 AND workspace_id=$2', [storagePath, actor.workspaceId]);
  const file = rows[0]; if (!file) fail(404, 'Arquivo não encontrado.');
  const document = await requireDocumentAccess(client, actor, file.doc_id);
  if (document.status === 'expurgo' || !isDocumentStoragePath(storagePath, actor.workspaceId, file.doc_id)) fail(404, 'Arquivo não encontrado.');
  if (document.storagePath !== storagePath) {
    const versions = await client.query("SELECT 1 FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 AND data->>'storagePath'=$3 LIMIT 1", [actor.workspaceId, `workspaces/${actor.workspaceId}/documents/${file.doc_id}/versions`, storagePath]);
    if (!versions.rows[0]) fail(404, 'Arquivo não encontrado.');
  }
  return file;
}

export function installFiles(app: Express, db: Database, authorize: Authorizer, publicOrigin: () => string) {
  const cors = (req: Request, res: Response, next: any) => {
    const origin = req.get('origin');
    if (origin && origin !== process.env.WEB_ORIGIN && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.status(403).json({ error: 'Origem não autorizada.' }); return; }
    if (origin) res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    next();
  };
  const upload = multer({ storage: multer.diskStorage({
    destination: (_req, _file, cb) => { mkdir(fileRoot(), { recursive: true }).then(() => cb(null, fileRoot())).catch((error) => cb(error, '')); },
    filename: (_req, _file, cb) => cb(null, `${safeId()}.bin`),
  }), limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 5 } });
  app.options('/api/uploads/binary/:ticket', cors, (_req, res) => { res.sendStatus(204); });
  app.post('/api/uploads/:workspaceId/:docId/:versionNumber', asyncRoute(async (req, res) => {
    const actor = await authorize(req), { workspaceId, docId } = req.params, version = Number(req.params.versionNumber);
    if (actor.workspaceId !== workspaceId || !['admin', 'gestor', 'operador'].includes(actor.role)) fail(403, 'Envio não autorizado.');
    if (!validFileTarget(workspaceId, docId, version)) fail(400, 'Documento ou versão inválidos.');
    const { fileName, fileSize, mimeType, folderId } = req.body || {};
    if (typeof fileName !== 'string' || !fileName || fileName.length > 200 || !Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE || typeof mimeType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType) || (folderId !== undefined && (typeof folderId !== 'string' || !SAFE_ID.test(folderId)))) fail(400, 'Arquivo ou pasta inválidos. Limite de 100 MB.');
    const ticket = randomBytes(32).toString('base64url'), sessionHash = requestSessionHash(req);
    const storagePath = `workspaces/${workspaceId}/documents/${docId}/versions/${version}/${safeId()}_${fileName.replace(/[^\w.-]/g, '_')}`;
    await db.transaction(async (client) => {
      await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [workspaceId]);
      const fresh = await capabilityActor(client, sessionHash, true);
      await requireUploadAccess(client, fresh, { workspace_id: workspaceId, doc_id: docId, version, owner_id: actor.uid, folder_id: folderId });
      await client.query(`INSERT INTO santa_uploads(token_hash,path,workspace_id,doc_id,version,owner_id,file_name,mime_type,file_size,session_hash,folder_id,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now()+interval '10 minutes')`, [tokenHash(ticket), storagePath, workspaceId, docId, version, actor.uid, fileName, mimeType, fileSize, sessionHash, folderId || null]);
    });
    res.status(201).json({ url: `${publicOrigin()}/api/uploads/binary/${ticket}`, fields: {}, storagePath });
  }));
  app.post('/api/uploads/binary/:ticket', cors, asyncRoute(async (req, res) => {
    if (!uploadTokenPattern.test(req.params.ticket)) fail(403, 'Autorização de envio inválida ou expirada.');
    const hash = tokenHash(req.params.ticket);
    const ticket = await db.transaction(async (client): Promise<UploadTicket> => {
      const initial = await client.query('SELECT * FROM santa_uploads WHERE token_hash=$1 AND used=false AND expires_at>now()', [hash]);
      const pending = initial.rows[0] as UploadTicket | undefined;
      if (!pending?.session_hash) fail(403, 'Autorização de envio inválida ou expirada.');
      await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [pending.workspace_id]);
      const actor = await capabilityActor(client, pending.session_hash, true);
      await requireUploadAccess(client, actor, pending);
      const { rows } = await client.query('UPDATE santa_uploads SET used=true WHERE token_hash=$1 AND used=false AND expires_at>now() RETURNING *', [hash]);
      return rows[0] || fail(403, 'Autorização de envio inválida ou expirada.');
    });
    await new Promise<void>((resolve, reject) => upload.single('file')(req, res, (error) => error ? reject(error) : resolve()));
    const file = req.file; if (!file) fail(400, 'Envie um arquivo.');
    try {
      if (file.size !== Number(ticket.file_size)) fail(400, 'O tamanho não corresponde ao envio autorizado.');
      const fileHash = createHash('sha256');
      for await (const chunk of createReadStream(file.path)) fileHash.update(chunk);
      const digest = fileHash.digest('hex');
      // Revalidate inside the same company lock used by expunge and role updates.
      // Do not hold a database transaction during the multipart transfer.
      await db.transaction(async (client) => {
        await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [ticket.workspace_id]);
        const { rows } = await client.query('SELECT * FROM santa_uploads WHERE token_hash=$1 AND used=true AND expires_at>now()', [hash]);
        if (!rows[0]?.session_hash) fail(403, 'Autorização de envio inválida ou expirada.');
        const actor = await capabilityActor(client, ticket.session_hash, true);
        await requireUploadAccess(client, actor, ticket);
        await client.query('INSERT INTO santa_files(path,workspace_id,doc_id,version,owner_id,file_name,mime_type,file_size,sha256,disk_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
          [ticket.path, ticket.workspace_id, ticket.doc_id, ticket.version, ticket.owner_id, ticket.file_name, ticket.mime_type, file.size, digest, file.filename]);
      });
      res.sendStatus(204);
    } catch (error) { await unlink(file.path).catch(() => {}); throw error; }
  }));
  app.get('/api/files/:workspaceId/:docId/:versionNumber', asyncRoute(async (req, res) => {
    const actor = await authorize(req), { workspaceId, docId } = req.params, version = Number(req.params.versionNumber);
    if (actor.workspaceId !== workspaceId) fail(403, 'Empresa não autorizada.');
    if (!validFileTarget(workspaceId, docId, version)) fail(400, 'Versão inválida.');
    const document = await requireDocumentAccess(db, actor, docId);
    if (document.status === 'expurgo') fail(404, 'Documento não encontrado.');
    let storagePath = document.storagePath;
    if (version !== document.version) {
      const versions = await db.query("SELECT data FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 AND (data->>'versionNumber')::integer=$3 LIMIT 1", [workspaceId, `workspaces/${workspaceId}/documents/${docId}/versions`, version]);
      storagePath = versions.rows[0]?.data.storagePath;
    }
    if (!isDocumentStoragePath(storagePath, workspaceId, docId)) fail(404, 'Binário não disponível.');
    await requireReferencedFile(db, actor, storagePath);
    res.json({ url: `${publicOrigin()}/api/download/${downloadToken(storagePath, requestSessionHash(req))}` });
  }));
  app.get('/api/download/:token', asyncRoute(async (req, res) => {
    const { path: storagePath, sessionHash } = verifyDownloadToken(req.params.token);
    const actor = await capabilityActor(db, sessionHash);
    const file = await requireReferencedFile(db, actor, storagePath);
    const inline = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mime_type);
    res.set({ 'Content-Type': inline ? file.mime_type : 'application/octet-stream', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.file_name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.sendFile(diskPath(file.disk_name));
  }));
  app.delete('/api/files/unreferenced', asyncRoute(async (req, res) => {
    const actor = await authorize(req), storagePath = req.body?.storagePath;
    if (typeof storagePath !== 'string') fail(400, 'Caminho inválido.');
    let diskName: string | undefined;
    await db.transaction(async (client) => {
      await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [actor.workspaceId]);
      const { rows } = await client.query('SELECT * FROM santa_files WHERE path=$1 AND workspace_id=$2 FOR UPDATE', [storagePath, actor.workspaceId]);
      const file = rows[0]; if (!file) return;
      if (file.owner_id !== actor.uid) fail(403, 'Arquivo de outro usuário.');
      const referenced = await client.query("SELECT 1 FROM santa_records WHERE workspace_id=$1 AND data->>'storagePath'=$2 LIMIT 1", [actor.workspaceId, storagePath]);
      if (referenced.rows[0]) fail(409, 'Arquivo vinculado a documento ou versão.');
      diskName = file.disk_name; await client.query('DELETE FROM santa_files WHERE path=$1', [storagePath]);
      await client.query('INSERT INTO santa_file_deletions(disk_name) VALUES($1) ON CONFLICT DO NOTHING', [diskName]);
    });
    if (diskName) await deleteQueuedFiles(db);
    res.json({ deleted: true });
  }));
}
export async function ocrFile(db: Database, actor: Actor, storagePath: string) {
  const { rows } = await db.query('SELECT * FROM santa_files WHERE path=$1 AND workspace_id=$2 AND owner_id=$3', [storagePath, actor.workspaceId, actor.uid]);
  const file = rows[0]; if (!file) fail(404, 'Arquivo temporário não encontrado.');
  // Staging files are private to their owner; any published document still requires its folder ACL.
  const document = await requireDocumentAccess(db, actor, file.doc_id, true);
  if (document?.status === 'expurgo' || !document && await isExpunged(db, actor, file.doc_id)) fail(404, 'Arquivo não encontrado.');
  if (Number(file.file_size) > MAX_OCR_SIZE) fail(413, 'OCR aceita até 18 MB por arquivo.');
  return { buffer: await readFile(diskPath(file.disk_name)), mimeType: file.mime_type };
}
export async function deleteQueuedFiles(db: Database) {
  const { rows } = await db.query('SELECT disk_name FROM santa_file_deletions LIMIT 100');
  for (const file of rows) {
    try { await unlink(diskPath(file.disk_name)).catch((error) => { if (error.code !== 'ENOENT') throw error; }); await db.query('DELETE FROM santa_file_deletions WHERE disk_name=$1', [file.disk_name]); }
    catch (error) { console.error('Remoção de binário será repetida:', error instanceof Error ? error.name : 'unknown'); }
  }
}
