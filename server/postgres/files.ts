import path from 'node:path';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import type { Express, Request, Response } from 'express';
import type { Actor } from './accounts.ts';
import { safeId, tokenHash } from './accounts.ts';
import type { Database } from './db.ts';
import { fail } from './db.ts';
import { MAX_FILE_SIZE, MAX_OCR_SIZE, isDocumentStoragePath, validFileTarget } from '../policy.ts';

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
function downloadToken(storagePath: string) {
  const data = Buffer.from(JSON.stringify({ path: storagePath, expires: Date.now() + 300000 })).toString('base64url');
  return data + '.' + createHmac('sha256', secret()).update(data).digest('base64url');
}
export function verifyDownloadToken(token: string) {
  const [data, signature] = token.split('.');
  if (!data || !signature || token.length > 1500) fail(403, 'Link inválido.');
  const expected = createHmac('sha256', secret()).update(data).digest(), supplied = Buffer.from(signature, 'base64url');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) fail(403, 'Link inválido.');
  let payload: any; try { payload = JSON.parse(Buffer.from(data, 'base64url').toString()); } catch { fail(403, 'Link inválido.'); }
  if (typeof payload.path !== 'string' || !Number.isFinite(payload.expires) || payload.expires < Date.now()) fail(403, 'Link expirado.');
  return payload.path as string;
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
    const { fileName, fileSize, mimeType } = req.body || {};
    if (typeof fileName !== 'string' || !fileName || fileName.length > 200 || !Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE || typeof mimeType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType)) fail(400, 'Arquivo inválido. Limite de 100 MB.');
    const old = await db.query('SELECT data FROM santa_records WHERE path=$1 AND workspace_id=$2', [`workspaces/${workspaceId}/documents/${docId}`, workspaceId]);
    const data = old.rows[0]?.data;
    if (data && (data.status === 'expurgo' || data.checkedOutBy && data.checkedOutBy !== actor.uid && actor.role === 'operador')) fail(409, 'Documento bloqueado.');
    const ticket = randomBytes(32).toString('base64url');
    const storagePath = `workspaces/${workspaceId}/documents/${docId}/versions/${version}/${safeId()}_${fileName.replace(/[^\w.-]/g, '_')}`;
    await db.query(`INSERT INTO santa_uploads(token_hash,path,workspace_id,doc_id,version,owner_id,file_name,mime_type,file_size,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '10 minutes')`, [tokenHash(ticket), storagePath, workspaceId, docId, version, actor.uid, fileName, mimeType, fileSize]);
    res.status(201).json({ url: `${publicOrigin()}/api/uploads/binary/${ticket}`, fields: {}, storagePath });
  }));
  app.post('/api/uploads/binary/:ticket', cors, asyncRoute(async (req, res) => {
    const { rows } = await db.query(`UPDATE santa_uploads SET used=true WHERE token_hash=$1 AND used=false AND expires_at>now()
      AND EXISTS(SELECT 1 FROM santa_users WHERE id=owner_id AND active=true) RETURNING *`, [tokenHash(req.params.ticket)]);
    const ticket = rows[0]; if (!ticket) fail(403, 'Autorização de envio inválida ou expirada.');
    await new Promise<void>((resolve, reject) => upload.single('file')(req, res, (error) => error ? reject(error) : resolve()));
    const file = req.file; if (!file) fail(400, 'Envie um arquivo.');
    try {
      if (file.size !== Number(ticket.file_size)) fail(400, 'O tamanho não corresponde ao envio autorizado.');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file.path)) hash.update(chunk);
      await db.query('INSERT INTO santa_files(path,workspace_id,doc_id,version,owner_id,file_name,mime_type,file_size,sha256,disk_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [ticket.path, ticket.workspace_id, ticket.doc_id, ticket.version, ticket.owner_id, ticket.file_name, ticket.mime_type, file.size, hash.digest('hex'), file.filename]);
      res.sendStatus(204);
    } catch (error) { await unlink(file.path).catch(() => {}); throw error; }
  }));
  app.get('/api/files/:workspaceId/:docId/:versionNumber', asyncRoute(async (req, res) => {
    const actor = await authorize(req), { workspaceId, docId } = req.params, version = Number(req.params.versionNumber);
    if (actor.workspaceId !== workspaceId) fail(403, 'Empresa não autorizada.');
    if (!validFileTarget(workspaceId, docId, version)) fail(400, 'Versão inválida.');
    const { rows } = await db.query('SELECT data FROM santa_records WHERE path=$1 AND workspace_id=$2', [`workspaces/${workspaceId}/documents/${docId}`, workspaceId]);
    const document = rows[0]?.data; if (!document) fail(404, 'Documento não encontrado.');
    let storagePath = document.storagePath;
    if (version !== document.version) {
      const versions = await db.query("SELECT data FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 AND (data->>'versionNumber')::integer=$3 LIMIT 1", [workspaceId, `workspaces/${workspaceId}/documents/${docId}/versions`, version]);
      storagePath = versions.rows[0]?.data.storagePath;
    }
    if (!isDocumentStoragePath(storagePath, workspaceId, docId)) fail(404, 'Binário não disponível.');
    res.json({ url: `${publicOrigin()}/api/download/${downloadToken(storagePath)}` });
  }));
  app.get('/api/download/:token', asyncRoute(async (req, res) => {
    const storagePath = verifyDownloadToken(req.params.token), { rows } = await db.query('SELECT * FROM santa_files WHERE path=$1', [storagePath]);
    const file = rows[0]; if (!file) fail(404, 'Arquivo não encontrado.');
    const inline = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mime_type);
    res.set({ 'Content-Type': inline ? file.mime_type : 'application/octet-stream', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.file_name)}`, 'X-Content-Type-Options': 'nosniff' });
    res.sendFile(diskPath(file.disk_name));
  }));
  app.delete('/api/files/unreferenced', asyncRoute(async (req, res) => {
    const actor = await authorize(req), storagePath = req.body?.storagePath;
    if (typeof storagePath !== 'string') fail(400, 'Caminho inválido.');
    let diskName: string | undefined;
    await db.transaction(async (client) => {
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
