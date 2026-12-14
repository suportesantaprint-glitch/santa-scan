import express from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database, SqlClient } from './db.ts';
import { fail } from './db.ts';
import { tokenHash, audit } from './accounts.ts';
import { asyncRoute, type Authorizer } from './files.ts';
import { getRecord } from './records.ts';

const hexId = /^[a-f0-9]{32}$/, hexSecret = /^[a-f0-9]{64}$/;
const writers = ['admin', 'gestor', 'operador'];
const matches = (secret: string, hash: string) => hexSecret.test(secret) && hexSecret.test(hash || '') && timingSafeEqual(Buffer.from(tokenHash(secret), 'hex'), Buffer.from(hash, 'hex'));
export function installCapture(app: express.Express, db: Database, authorize: Authorizer) {
  app.get('/api/embedded/:workspaceId/devices', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId || !writers.includes(actor.role)) fail(403, 'Acesso não autorizado.');
    const { rows } = await db.query('SELECT id,name,vendor,model,status FROM santa_devices WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 200', [actor.workspaceId]); res.json({ devices: rows });
  }));
  app.post('/api/embedded/:workspaceId/devices', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId || actor.role !== 'admin') fail(403, 'Acesso administrativo obrigatório.');
    const { name, vendor, model } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length > 100 || typeof model !== 'string' || !model.trim() || model.length > 100 || !['kyocera', 'ricoh', 'hp', 'konica', 'canon', 'xerox', 'generic'].includes(vendor)) fail(400, 'Equipamento inválido.');
    const id = randomBytes(16).toString('hex'), secret = randomBytes(32).toString('hex');
    await db.transaction(async (client) => {
      await client.query('INSERT INTO santa_devices(id,workspace_id,name,vendor,model,secret_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, actor.workspaceId, name.trim(), vendor, model.trim(), tokenHash(secret), actor.uid]);
      await audit(client, actor, 'EQUIPAMENTO_CADASTRADO', id, name);
    });
    res.status(201).json({ id, secret });
  }));
  app.post('/api/embedded/:workspaceId/devices/:deviceId/revoke', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId || actor.role !== 'admin' || !hexId.test(req.params.deviceId)) fail(403, 'Operação não autorizada.');
    await db.transaction(async (client) => {
      const result = await client.query("UPDATE santa_devices SET status='revoked' WHERE id=$1 AND workspace_id=$2 RETURNING name", [req.params.deviceId, actor.workspaceId]);
      if (!result.rows[0]) fail(404, 'Equipamento não encontrado.');
      await audit(client, actor, 'EQUIPAMENTO_REVOGADO', req.params.deviceId, result.rows[0].name);
    }); res.json({ revoked: true });
  }));
  app.post(['/api/capture/sessions/:workspaceId', '/api/embedded/:workspaceId/devices/:deviceId/sessions'], asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId || !writers.includes(actor.role)) fail(403, 'Captura não autorizada.');
    const id = randomBytes(16).toString('hex'), secret = randomBytes(32).toString('hex'), expires = new Date(Date.now() + 900000);
    await db.transaction(async (client) => {
      if (req.params.deviceId) {
        const { rows } = await client.query("SELECT id FROM santa_devices WHERE id=$1 AND workspace_id=$2 AND status='active' FOR SHARE", [req.params.deviceId, actor.workspaceId]);
        if (!rows[0]) fail(404, 'Equipamento inexistente ou revogado.');
      }
      await client.query('INSERT INTO santa_capture_sessions(id,workspace_id,user_id,secret_hash,device_id,expires_at) VALUES($1,$2,$3,$4,$5,$6)', [id, actor.workspaceId, actor.uid, tokenHash(secret), req.params.deviceId || null, expires.toISOString()]);
    }); res.status(201).json({ id, secret, expiresAt: expires.getTime() });
  }));
  const verifySession = async (client: SqlClient, req: express.Request, lock = false) => {
    if (!hexId.test(req.params.id) || !hexSecret.test(req.get('x-capture-secret') || '')) fail(401, 'Código de captura inválido.');
    const { rows } = await client.query(`SELECT * FROM santa_capture_sessions WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [req.params.id]);
    const session = rows[0];
    if (!session || !matches(req.get('x-capture-secret') || '', session.secret_hash) || new Date(session.expires_at).getTime() <= Date.now() || session.status !== 'waiting') fail(403, 'Código expirado, inválido ou já utilizado.');
    const user = await client.query('SELECT role,active FROM santa_users WHERE id=$1 AND company_id=$2', [session.user_id, session.workspace_id]);
    if (!user.rows[0]?.active || !writers.includes(user.rows[0].role)) fail(403, 'Operador sem acesso ativo.');
    if (session.device_id) {
      const device = await client.query("SELECT secret_hash FROM santa_devices WHERE id=$1 AND workspace_id=$2 AND status='active'", [session.device_id, session.workspace_id]);
      if (req.get('x-embedded-device') !== session.device_id || !device.rows[0] || !matches(req.get('x-embedded-secret') || '', device.rows[0].secret_hash)) fail(403, 'Equipamento não autorizado.');
    } else if (req.get('x-embedded-device') || req.get('x-embedded-secret')) fail(403, 'Sessão não vinculada ao equipamento.');
    return session;
  };
  app.put('/api/capture/inbox/:id', asyncRoute(async (req, res) => {
    await verifySession(db, req);
    if (!req.is('application/pdf')) fail(415, 'Envie um PDF.');
    await new Promise<void>((resolve, reject) => express.raw({ type: 'application/pdf', limit: 3 * 1024 * 1024, inflate: false })(req, res, (error) => error ? reject(error) : resolve()));
    if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== '%PDF-') fail(400, 'PDF inválido.');
    await db.transaction(async (client) => {
      await verifySession(client, req, true);
      await client.query("UPDATE santa_capture_sessions SET status='ready',pdf=$1 WHERE id=$2", [req.body, req.params.id]);
    }); res.status(201).json({ received: true });
  }));
  app.get('/api/capture/sessions/:workspaceId/:id', asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId || !writers.includes(actor.role)) fail(403, 'Captura não autorizada.');
    const { rows } = await db.query('SELECT status,pdf FROM santa_capture_sessions WHERE id=$1 AND workspace_id=$2 AND user_id=$3 AND expires_at>now()', [req.params.id, actor.workspaceId, actor.uid]);
    if (!rows[0]) fail(404, 'Captura inexistente ou expirada.');
    if (rows[0].status !== 'ready') { res.status(202).json({ status: rows[0].status }); return; }
    res.type('application/pdf').set('Content-Disposition', 'attachment; filename="captura.pdf"').send(Buffer.from(rows[0].pdf));
  }));
  const receiptRoute = '/api/ged/:workspaceId/documents/:docId/reading-receipts';
  app.get(receiptRoute, asyncRoute(async (req, res) => {
    const actor = await authorize(req); if (actor.workspaceId !== req.params.workspaceId) fail(403, 'Empresa não autorizada.');
    const document = await getRecord(db, actor, `workspaces/${actor.workspaceId}/documents/${req.params.docId}`); if (!document) fail(404, 'Documento não encontrado.');
    const canReport = ['admin', 'gestor'].includes(actor.role);
    const { rows } = await db.query(`SELECT user_id AS uid,name,version,sha256,acknowledged_at AS "acknowledgedAt" FROM santa_reading_receipts
      WHERE workspace_id=$1 AND doc_id=$2 AND version=$3 AND sha256=$4 ${canReport ? '' : 'AND user_id=$5'} ORDER BY acknowledged_at DESC LIMIT 101`, [actor.workspaceId, req.params.docId, document.version, document.sha256, ...(canReport ? [] : [actor.uid])]);
    res.json({ version: document.version, sha256: document.sha256, own: rows.find((r) => r.uid === actor.uid) || null, canReport, receipts: canReport ? rows.slice(0, 100) : [], truncated: rows.length > 100 });
  }));
  app.post(receiptRoute, asyncRoute(async (req, res) => {
    const actor = await authorize(req), { confirmed, version, sha256 } = req.body || {};
    if (actor.workspaceId !== req.params.workspaceId) fail(403, 'Empresa não autorizada.');
    if (confirmed !== true || !Number.isSafeInteger(version) || version < 1 || version > 999 || typeof sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha256)) fail(400, 'Confirmação explícita e versão válida são obrigatórias.');
    let inserted = false;
    await db.transaction(async (client) => {
      await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [actor.workspaceId]);
      const document = await getRecord(client, actor, `workspaces/${actor.workspaceId}/documents/${req.params.docId}`);
      if (!document) fail(404, 'Documento não encontrado.');
      if (document.version !== version || document.sha256.toLowerCase() !== sha256.toLowerCase() || ['expurgo', 'expurgo_pendente'].includes(document.status)) fail(409, 'Versão alterada ou indisponível. Atualize a visualização.');
      const result = await client.query('INSERT INTO santa_reading_receipts(workspace_id,doc_id,user_id,name,version,sha256) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING user_id', [actor.workspaceId, req.params.docId, actor.uid, actor.displayName, version, sha256.toLowerCase()]);
      inserted = Boolean(result.rows.length);
    }); res.status(inserted ? 201 : 200).json({ acknowledged: true });
  }));
}
