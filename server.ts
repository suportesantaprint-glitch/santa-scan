import { storageVersion, isSharedRevisionOrigin } from './server/documentVersionPath';
import { inspectGedAcl } from './server/gedAclPreflight';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import multer from 'multer';
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_FILE_SIZE = 100 * 1024 * 1024;
const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

function getAdminApp() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT;
  if (!projectId) {
    throw new Error('Configure FIREBASE_PROJECT_ID para habilitar o armazenamento central.');
  }
  return getApps()[0] || initializeApp({
    credential: applicationDefault(),
    projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  });
}

function getWorkspaceDb() {
  const databaseId = process.env.FIRESTORE_DATABASE_ID;
  if (!databaseId) throw new Error('Configure FIRESTORE_DATABASE_ID para o Firestore nomeado.');
  return getFirestore(getAdminApp(), databaseId);
}

function getStorageBucket() {
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET;
  if (!bucketName) throw new Error('Configure FIREBASE_STORAGE_BUCKET para habilitar arquivos.');
  return getStorage(getAdminApp()).bucket(bucketName);
}

async function authorizeWorkspace(
  req: Request,
  res: Response,
  workspaceId: string
): Promise<{ uid: string; role: string } | null> {
  const authorization = req.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) {
    res.status(401).json({ error: 'Autenticação obrigatória.' });
    return null;
  }

  try {
    const decoded = await getAuth(getAdminApp()).verifyIdToken(token);
    if (decoded.email_verified !== true) {
      res.status(403).json({ error: 'A conta precisa ter e-mail verificado.' });
      return null;
    }

    const db = getWorkspaceDb();
    const [member, workspace] = await Promise.all([
      db.doc(`workspaces/${workspaceId}/members/${decoded.uid}`).get(),
      db.doc(`workspaces/${workspaceId}`).get(),
    ]);
    const role = member.get('role');
    const isMember = workspace.exists && member.exists && member.get('status') === 'ativo' &&
      ['admin', 'gestor', 'operador', 'auditor'].includes(role);
    if (!isMember) {
      res.status(403).json({ error: 'Você não tem acesso a este workspace.' });
      return null;
    }

    return {
      uid: decoded.uid,
      role: String(role),
    };
  } catch (error) {
    console.error('Workspace authorization failed:', error);
    res.status(401).json({ error: 'Token inválido ou serviço de autenticação indisponível.' });
    return null;
  }
}


// One level of subfolders keeps the server and Firestore rules within the same bounded policy.
type FolderSnapshot = FirebaseFirestore.DocumentSnapshot;
function folderAllows(folder: FolderSnapshot | undefined, workspaceId: string, role: string): boolean {
  return !!folder?.exists && folder.get('workspaceId') === workspaceId &&
    (role === 'admin' || (Array.isArray(folder.get('accessRoles')) && folder.get('accessRoles').includes(role)));
}
async function canAccessFolder(workspaceId: string, folderId: unknown, role: string,
  read?: (id: string) => Promise<FolderSnapshot>): Promise<boolean> {
  if (typeof folderId !== 'string' || !SAFE_ID.test(folderId)) return false;
  const lookup = read || ((id: string) => getWorkspaceDb().doc(`workspaces/${workspaceId}/folders/${id}`).get());
  const folder = await lookup(folderId);
  if (!folderAllows(folder, workspaceId, role)) return false;
  if (role === 'admin') return true;
  const parentId = folder.get('parentId') === undefined ? '' : folder.get('parentId');
  if (parentId === '') return true;
  if (typeof parentId !== 'string' || !SAFE_ID.test(parentId) || parentId === folderId) return false;
  const parent = await lookup(parentId);
  return folderAllows(parent, workspaceId, role) && (parent.get('parentId') === undefined || parent.get('parentId') === '');
}

async function listAccessibleFolders(workspaceId: string, role: string) {
  const snapshot = await getWorkspaceDb().collection(`workspaces/${workspaceId}/folders`)
    .where('workspaceId', '==', workspaceId).limit(201).get();
  if (snapshot.size > 200) throw new Error('Limite de pastas excedido; paginação necessária.');
  const byId = new Map(snapshot.docs.map(folder => [folder.id, folder]));
  return snapshot.docs.filter(folder => {
    if (!folderAllows(folder, workspaceId, role)) return false;
    if (role === 'admin') return true;
    const parentId = folder.get('parentId') === undefined ? '' : folder.get('parentId');
    if (parentId === '') return true;
    if (typeof parentId !== 'string' || !SAFE_ID.test(parentId) || parentId === folder.id) return false;
    const parent = byId.get(parentId);
    return folderAllows(parent, workspaceId, role) && (parent?.get('parentId') === undefined || parent?.get('parentId') === '');
  });
}

const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 0, parts: 2 },
});

function safeFileName(fileName: string): string {
  const baseName = path.basename(fileName).replace(/[^\w.-]/g, '_').slice(0, 180);
  return baseName || 'documento';
}

function typesenseConfig() {
  const host = process.env.TYPESENSE_HOST?.replace(/\/+$/, '');
  const apiKey = process.env.TYPESENSE_API_KEY;
  if (!host || !apiKey) {
    throw new Error('Configure TYPESENSE_HOST e TYPESENSE_API_KEY para habilitar a busca.');
  }
  return { host, apiKey };
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface DocTypeHint {
  id: string;
  name: string;
  code: string;
  fields: Array<{ key: string; label: string; type: string }>;
}

interface OcrRequestBody {
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
  textContent?: string;
  availableDocTypes?: DocTypeHint[];
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'santa-scan-api' });
  });

  // Temporary, one-file pairing sessions. The desktop never receives a Firebase credential.
  const captureIdPattern = /^[a-f0-9]{32}$/;
  const captureSecretPattern = /^[a-f0-9]{64}$/;
  const captureHash = (value: string) => createHash('sha256').update(value).digest('hex');
  const capturePath = (id: string) => `capture-inbox/${id}.pdf`;
  const captureRef = (id: string) => getWorkspaceDb().collection('captureSessions').doc(id);
  const captureWriter = (role: string) => ['admin', 'gestor', 'operador'].includes(role);
  const captureHeaders = (res: Response) => res.set('Cache-Control', 'no-store');

  const embeddedVendors = ['kyocera', 'ricoh', 'hp', 'konica', 'canon', 'xerox', 'generic'];
  const embeddedRef = (id: string) => getWorkspaceDb().collection('embeddedDevices').doc(id);
  function matchesDevice(data: FirebaseFirestore.DocumentData | undefined, workspaceId: string, secret: string): boolean {
    return !!data && data.workspaceId === workspaceId && data.status === 'active' &&
      typeof data.secretHash === 'string' && captureSecretPattern.test(data.secretHash) &&
      captureSecretPattern.test(secret) &&
      timingSafeEqual(Buffer.from(data.secretHash, 'hex'), Buffer.from(captureHash(secret), 'hex'));
  }

  app.get('/api/embedded/:workspaceId/devices', async (req, res) => {
    captureHeaders(res);
    const { workspaceId } = req.params;
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (!captureWriter(actor.role)) { res.status(403).json({ error: 'Perfil sem permissão.' }); return; }
    try {
      const snapshot = await getWorkspaceDb().collection('embeddedDevices').where('workspaceId', '==', workspaceId).limit(200).get();
      res.json({ devices: snapshot.docs.map(doc => {
        const data = doc.data();
        return { id: doc.id, name: data.name, vendor: data.vendor, model: data.model, status: data.status, createdAt: data.createdAt };
      }) });
    } catch { res.status(503).json({ error: 'Não foi possível listar equipamentos.' }); }
  });

  app.post('/api/embedded/:workspaceId/devices', async (req, res, next) => {
    captureHeaders(res);
    const { workspaceId } = req.params;
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (actor.role !== 'admin') { res.status(403).json({ error: 'Apenas administradores podem cadastrar equipamentos.' }); return; }
    res.locals.actor = actor;
    next();
  }, express.json({ limit: '4kb' }), async (req, res) => {
    const { workspaceId } = req.params;
    const { name, vendor, model } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
        typeof vendor !== 'string' || !embeddedVendors.includes(vendor) ||
        typeof model !== 'string' || !model.trim() || model.length > 100) {
      res.status(400).json({ error: 'Informe nome, fabricante e modelo válidos.' }); return;
    }
    try {
      const id = randomBytes(16).toString('hex');
      const secret = randomBytes(32).toString('hex');
      await embeddedRef(id).create({ workspaceId, name: name.trim(), vendor, model: model.trim(), status: 'active',
        secretHash: captureHash(secret), createdAt: Date.now(), createdBy: res.locals.actor.uid });
      res.status(201).json({ id, secret });
    } catch { res.status(503).json({ error: 'Não foi possível cadastrar equipamento.' }); }
  });

  app.post('/api/embedded/:workspaceId/devices/:deviceId/revoke', async (req, res) => {
    captureHeaders(res);
    const { workspaceId, deviceId } = req.params;
    if (!SAFE_ID.test(workspaceId) || !captureIdPattern.test(deviceId)) { res.status(400).json({ error: 'Equipamento inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (actor.role !== 'admin') { res.status(403).json({ error: 'Apenas administradores podem revogar equipamentos.' }); return; }
    try {
      const found = await getWorkspaceDb().runTransaction(async tx => {
        const ref = embeddedRef(deviceId);
        const snap = await tx.get(ref);
        if (!snap.exists || snap.get('workspaceId') !== workspaceId) return false;
        tx.update(ref, { status: 'revoked', revokedAt: Date.now(), revokedBy: actor.uid });
        return true;
      });
      if (!found) { res.status(404).json({ error: 'Equipamento não encontrado.' }); return; }
      res.json({ revoked: true });
    } catch { res.status(503).json({ error: 'Não foi possível revogar equipamento.' }); }
  });

  app.post(['/api/capture/sessions/:workspaceId', '/api/embedded/:workspaceId/devices/:deviceId/sessions'], async (req, res) => {
    captureHeaders(res);
    const { workspaceId } = req.params;
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (!captureWriter(actor.role)) { res.status(403).json({ error: 'Perfil sem permissão de captura.' }); return; }
    try {
      const id = randomBytes(16).toString('hex');
      const secret = randomBytes(32).toString('hex');
      const expiresAt = Date.now() + 15 * 60_000;
      const deviceId = req.params.deviceId;
      const data = { workspaceId, uid: actor.uid, secretHash: captureHash(secret), expiresAt, status: 'waiting' };
      if (deviceId !== undefined) {
        if (!captureIdPattern.test(deviceId)) { res.status(400).json({ error: 'Equipamento inválido.' }); return; }
        const created = await getWorkspaceDb().runTransaction(async tx => {
          const device = await tx.get(embeddedRef(deviceId));
          if (!device.exists || device.get('workspaceId') !== workspaceId || device.get('status') !== 'active') return false;
          tx.create(captureRef(id), { ...data, embeddedDeviceId: deviceId });
          return true;
        });
        if (!created) { res.status(404).json({ error: 'Equipamento inexistente ou revogado.' }); return; }
      } else {
        await captureRef(id).create(data);
      }
      res.status(201).json({ id, secret, expiresAt });
    } catch {
      res.status(503).json({ error: 'Não foi possível iniciar a captura.' });
    }
  });

  app.put('/api/capture/inbox/:id', async (req, res, next) => {
    captureHeaders(res);
    const { id } = req.params;
    const secret = req.get('x-capture-secret') || '';
    if (!captureIdPattern.test(id) || !captureSecretPattern.test(secret)) {
      res.status(401).json({ error: 'Código de captura inválido.' }); return;
    }
    if (!req.is('application/pdf')) { res.status(415).json({ error: 'Envie um PDF.' }); return; }
    try {
      const snap = await captureRef(id).get();
      const data = snap.data();
      if (!data || typeof data.secretHash !== 'string' || !captureSecretPattern.test(data.secretHash) ||
          !timingSafeEqual(Buffer.from(data.secretHash, 'hex'), Buffer.from(captureHash(secret), 'hex')) ||
          data.expiresAt <= Date.now() || data.status !== 'waiting') {
        res.status(403).json({ error: 'Código expirado, inválido ou já utilizado.' }); return;
      }
      const deviceSecret = req.get('x-embedded-secret') || '';
      const deviceId = req.get('x-embedded-device') || '';
      if (data.embeddedDeviceId) {
        if (deviceId !== data.embeddedDeviceId || !captureIdPattern.test(deviceId) || !captureSecretPattern.test(deviceSecret) ||
            !matchesDevice((await embeddedRef(deviceId).get()).data(), data.workspaceId, deviceSecret)) {
          res.status(403).json({ error: 'Equipamento não autorizado.' }); return;
        }
      } else if (deviceId || deviceSecret) {
        res.status(403).json({ error: 'Sessão não vinculada ao equipamento.' }); return;
      }
      res.locals.capture = data;
      next();
    } catch { res.status(503).json({ error: 'Captura indisponível.' }); }
  }, express.raw({ type: 'application/pdf', limit: 3 * 1024 * 1024, inflate: false }), async (req, res) => {
    const { id } = req.params;
    const data = res.locals.capture;
    const buffer = req.body;
    if (!Buffer.isBuffer(buffer) || buffer.length < 5 || buffer.subarray(0, 5).toString() !== '%PDF-') {
      res.status(400).json({ error: 'PDF inválido.' }); return;
    }
    try {
      const db = getWorkspaceDb();
      const ref = captureRef(id);
      const claimed = await db.runTransaction(async tx => {
        const current = await tx.get(ref);
        const [workspace, member] = await Promise.all([
          tx.get(db.doc(`workspaces/${data.workspaceId}`)),
          tx.get(db.doc(`workspaces/${data.workspaceId}/members/${data.uid}`)),
        ]);
        const allowed = workspace.exists && member.exists && member.get('status') === 'ativo' && captureWriter(member.get('role'));
        if (!allowed || current.get('status') !== 'waiting' || current.get('expiresAt') <= Date.now()) return false;
        if (data.embeddedDeviceId) {
          const device = await tx.get(embeddedRef(data.embeddedDeviceId));
          if (!matchesDevice(device.data(), data.workspaceId, req.get('x-embedded-secret') || '')) return false;
        }
        tx.update(ref, { status: 'uploading' });
        return true;
      });
      if (!claimed) { res.status(409).json({ error: 'Captura não autorizada ou já utilizada.' }); return; }
      await getStorageBucket().file(capturePath(id)).save(buffer, {
        resumable: false, preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: 'application/pdf' },
      });
      await ref.update({ status: 'ready', size: buffer.length });
      res.status(201).json({ received: true });
    } catch { res.status(503).json({ error: 'Falha ao receber PDF. Gere um novo código.' }); }
  });

  app.get('/api/capture/sessions/:workspaceId/:id', async (req, res) => {
    captureHeaders(res);
    const { workspaceId, id } = req.params;
    if (!SAFE_ID.test(workspaceId) || !captureIdPattern.test(id)) { res.status(400).json({ error: 'Captura inválida.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (!captureWriter(actor.role)) { res.status(403).json({ error: 'Perfil sem permissão de captura.' }); return; }
    try {
      const data = (await captureRef(id).get()).data();
      if (!data || data.uid !== actor.uid || data.workspaceId !== workspaceId || data.expiresAt <= Date.now()) {
        res.status(404).json({ error: 'Captura inexistente ou expirada.' }); return;
      }
      if (data.status !== 'ready') { res.status(202).json({ status: data.status }); return; }
      const [pdf] = await getStorageBucket().file(capturePath(id)).download();
      res.type('application/pdf').set('Content-Disposition', 'attachment; filename="captura.pdf"').send(pdf);
    } catch { res.status(503).json({ error: 'Não foi possível recuperar o PDF.' }); }
  });

  app.post(
    '/api/files/:workspaceId/:docId/:versionNumber',
    async (req, res, next) => {
      const { workspaceId, docId } = req.params;
      const versionNumber = Number(req.params.versionNumber);
      if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(docId) ||
          !Number.isSafeInteger(versionNumber) || versionNumber < 1 || versionNumber > 999) {
        res.status(400).json({ error: 'Identificadores ou número da versão inválidos.' });
        return;
      }
      const actor = await authorizeWorkspace(req, res, workspaceId);
      if (!actor) return;
      if (!['admin', 'gestor', 'operador'].includes(actor.role)) {
        res.status(403).json({ error: 'Seu perfil não pode enviar arquivos ao workspace.' });
        return;
      }
      try {
        const record = await getWorkspaceDb().doc(`workspaces/${workspaceId}/documents/${docId}`).get();
        const targetFolder = req.get('x-folder-id') || '';
        if (!await canAccessFolder(workspaceId, targetFolder, actor.role) ||
            (record.exists && (record.get('workspaceId') !== workspaceId || record.get('folderId') !== targetFolder ||
              versionNumber !== Number(record.get('version')) + 1 ||
              (record.get('checkedOutBy') && record.get('checkedOutBy') !== actor.uid && actor.role !== 'admin'))) ||
            (!record.exists && versionNumber !== 1)) {
          res.status(403).json({ error: 'Destino ou versão não autorizada.' }); return;
        }
      } catch { res.status(503).json({ error: 'Não foi possível validar destino do arquivo.' }); return; }
      res.locals.actor = actor;
      next();
    },
    fileUpload.single('file'),
    async (req, res) => {
      const { workspaceId, docId } = req.params;
      const versionNumber = Number(req.params.versionNumber);
      const actor = res.locals.actor as { uid: string; role: string };
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo foi enviado.' });
        return;
      }

      const storagePath = `workspaces/${workspaceId}/documents/${docId}/versions/${versionNumber}/${randomUUID()}_${safeFileName(req.file.originalname)}`;
      try {
        await getStorageBucket().file(storagePath).save(req.file.buffer, {
          resumable: false,
          metadata: {
            contentType: req.file.mimetype || 'application/octet-stream',
            metadata: {
              workspaceId,
              docId,
              versionNumber: String(versionNumber),
              createdBy: actor.uid,
            },
          },
        });
        res.status(201).json({ storagePath });
      } catch (error) {
        console.error('Central file upload failed:', error);
        res.status(500).json({ error: 'Não foi possível armazenar o arquivo centralmente.' });
      }
    }
  );

  // Explicit acknowledgements, not proof of comprehension or a digital signature.

  app.get('/api/ged/:workspaceId/preflight', async (req, res) => {
    const { workspaceId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (actor.role !== 'admin') { res.status(403).json({ error: 'Apenas administradores podem verificar a implantação.' }); return; }
    try {
      const report = await inspectGedAcl(getWorkspaceDb(), workspaceId);
      res.json(report);
    } catch { res.status(503).json({ error: 'Não foi possível concluir a pré-validação.' }); }
  });

  app.patch('/api/ged/:workspaceId/folders/:folderId/access', async (req, res, next) => {
    const { workspaceId, folderId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(folderId)) {
      res.status(400).json({ error: 'Pasta inválida.' }); return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (actor.role !== 'admin') { res.status(403).json({ error: 'Somente administradores podem alterar permissões.' }); return; }
    res.locals.aclActor = actor;
    next();
  }, express.json({ limit: '2kb' }), async (req, res) => {
    const { workspaceId, folderId } = req.params;
    const actor = res.locals.aclActor as { uid: string; role: string };
    const validRoles = ['admin', 'gestor', 'operador', 'auditor'];
    const valid = (value: unknown): value is string[] => Array.isArray(value) && value.length >= 1 &&
      value.length <= 4 && value.every(role => typeof role === 'string' && validRoles.includes(role)) &&
      new Set(value).size === value.length;
    const { accessRoles, expectedRoles } = req.body || {};
    if (!valid(accessRoles) || !accessRoles.includes('admin') || !valid(expectedRoles)) {
      res.status(400).json({ error: 'Permissões inválidas; o acesso administrativo deve permanecer.' }); return;
    }
    try {
      const db = getWorkspaceDb();
      const root = db.collection('workspaces').doc(workspaceId);
      const result = await db.runTransaction(async tx => {
        const ref = root.collection('folders').doc(folderId);
        const [folder, member, workspace] = await Promise.all([tx.get(ref), tx.get(root.collection('members').doc(actor.uid)), tx.get(root)]);
        if (!workspace.exists || !member.exists || member.get('status') !== 'ativo' || member.get('role') !== 'admin') return 403;
        if (!folder.exists || folder.get('workspaceId') !== workspaceId) return 404;
        const previous = folder.get('accessRoles');
        if (!Array.isArray(previous) || JSON.stringify([...previous].sort()) !== JSON.stringify([...expectedRoles].sort())) return 409;
        const nextRoles = validRoles.filter(role => accessRoles.includes(role));
        if (JSON.stringify([...previous].sort()) === JSON.stringify([...nextRoles].sort())) return 200;
        tx.update(ref, { accessRoles: nextRoles, updatedAt: FieldValue.serverTimestamp() });
        tx.create(root.collection('auditLogs').doc(), {
          workspaceId, entityType: 'pasta', entityId: folderId, entityTitle: String(folder.get('name') || folderId).slice(0,120),
          action: 'PERMISSOES_PASTA_ALTERADAS', details: previous.join(', ') + ' -> ' + nextRoles.join(', '),
          actorId: actor.uid, actorName: String(member.get('displayName') || actor.uid).slice(0,120), createdAt: FieldValue.serverTimestamp(),
        });
        return 200;
      });
      if (result !== 200) { res.status(result).json({ error: result === 409 ? 'Permissões alteradas por outro administrador. Atualize a lista.' : 'Pasta indisponível ou acesso negado.' }); return; }
      res.json({ updated: true });
    } catch { res.status(503).json({ error: 'Não foi possível alterar permissões.' }); }
  });

  app.get('/api/ged/:workspaceId/library', async (req, res) => {
    const { workspaceId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    try {
      const folders = await listAccessibleFolders(workspaceId, actor.role);
      const ids = folders.map(folder => folder.id);
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
      const documents = getWorkspaceDb().collection(`workspaces/${workspaceId}/documents`);
      const pages = await Promise.all(chunks.map(chunk => documents.where('folderId', 'in', chunk).limit(150).get()));
      const allowed = new Set(ids);
      const rows = pages.flatMap(page => page.docs).filter(doc => doc.get('workspaceId') === workspaceId && allowed.has(doc.get('folderId')));
      const time = (value: unknown): number => value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function' ? value.toMillis() : 0;
      rows.sort((a, b) => time(b.get('updatedAt')) - time(a.get('updatedAt')));
      res.json({
        folders: folders.map(doc => ({ ...doc.data(), id: doc.id })),
        documents: rows.slice(0, 150).map(doc => ({ ...doc.data(), id: doc.id,
          updatedAt: doc.get('updatedAt')?.toDate?.().toISOString() || null,
          createdAt: doc.get('createdAt')?.toDate?.().toISOString() || null })),
      });
    } catch { res.status(503).json({ error: 'Não foi possível consultar o repositório autorizado.' }); }
  });

  // Filter related modules at the server; never let hidden document metadata escape via another screen.
  app.get('/api/ged/:workspaceId/related', async (req, res) => {
    const { workspaceId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId)) { res.status(400).json({ error: 'Workspace inválido.' }); return; }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    try {
      const db = getWorkspaceDb();
      const root = db.collection('workspaces').doc(workspaceId);
      const folders = new Set((await listAccessibleFolders(workspaceId, actor.role)).map(d => d.id));
      const [processes, signatures, notifications, audit] = await Promise.all([
        root.collection('workflowInstances').where('workspaceId', '==', workspaceId).limit(100).get(),
        root.collection('signatureRequests').where('workspaceId', '==', workspaceId).limit(100).get(),
        root.collection('notifications').where('recipientId', '==', actor.uid).limit(100).get(),
        actor.role === 'admin' ? root.collection('auditLogs').where('workspaceId', '==', workspaceId).limit(120).get() : Promise.resolve(null),
      ]);
      const valid = (id: unknown): id is string => typeof id === 'string' && SAFE_ID.test(id);
      const noticeInstances = [...new Set(notifications.docs.filter(d => ['task_assigned','sla_overdue'].includes(d.get('kind'))).map(d => d.get('entityId')).filter(valid))];
      const instances = noticeInstances.length ? await db.getAll(...noticeInstances.map(id => root.collection('workflowInstances').doc(id))) : [];
      const byInstance = new Map([...processes.docs, ...instances].filter(d => d.exists && d.get('workspaceId') === workspaceId).map(d => [d.id, d.get('docId')]));
      const docIds = [...new Set([...processes.docs.map(d => d.get('docId')), ...signatures.docs.map(d => d.get('docId')),
        ...byInstance.values(), ...notifications.docs.filter(d => d.get('kind') === 'retention_due').map(d => d.get('entityId'))].filter(valid))];
      const documents = docIds.length ? await db.getAll(...docIds.map(id => root.collection('documents').doc(id))) : [];
      const allowed = new Set(documents.filter(d => d.exists && d.get('workspaceId') === workspaceId && folders.has(d.get('folderId'))).map(d => d.id));
      const row = (d: FirebaseFirestore.DocumentSnapshot) => {
        const data = d.data() || {};
        return { ...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, value?.toDate instanceof Function ? value.toDate().toISOString() : value])), id: d.id };
      };
      res.json({
        workflowInstances: processes.docs.filter(d => allowed.has(d.get('docId'))).map(row),
        signatureRequests: signatures.docs.filter(d => allowed.has(d.get('docId'))).map(row),
        notifications: notifications.docs.filter(d => d.get('workspaceId') === workspaceId &&
          (d.get('kind') === 'retention_due' ? allowed.has(d.get('entityId')) :
            ['task_assigned','sla_overdue'].includes(d.get('kind')) && allowed.has(byInstance.get(d.get('entityId'))))).map(row),
        auditLogs: audit?.docs.map(row) || [],
      });
    } catch { res.status(503).json({ error: 'Não foi possível consultar módulos vinculados.' }); }
  });

  app.get('/api/ged/:workspaceId/documents/:docId/reading-receipts', async (req, res) => {
    const { workspaceId, docId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(docId)) {
      res.status(400).json({ error: 'Documento inválido.' }); return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    try {
      const db = getWorkspaceDb();
      const ref = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
      const document = await ref.get();
      if (!document.exists || document.get('workspaceId') !== workspaceId) {
        res.status(404).json({ error: 'Documento não encontrado.' }); return;
      }
      if (!await canAccessFolder(workspaceId, document.get('folderId'), actor.role)) {
        res.status(404).json({ error: 'Documento não encontrado.' }); return;
      }
      const version = Number(document.get('version'));
      const sha256 = document.get('sha256');
      if (!Number.isSafeInteger(version) || version < 1 || version > 999 || typeof sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
        res.status(409).json({ error: 'Versão sem hash de integridade válido.' }); return;
      }
      const receipts = ref.collection('readingReceipts');
      const key = createHash('sha256').update(JSON.stringify([actor.uid, version, sha256.toLowerCase()])).digest('hex');
      const own = await receipts.doc(key).get();
      const canReport = ['admin', 'gestor'].includes(actor.role);
      const report = canReport ? await receipts.where('versionKey', '==', version + ':' + sha256.toLowerCase()).limit(101).get() : null;
      const serialize = (data: FirebaseFirestore.DocumentData) => ({
        uid: data.uid, name: data.name, version: data.version, sha256: data.sha256,
        acknowledgedAt: data.acknowledgedAt?.toDate?.().toISOString() || null,
      });
      res.json({ version, sha256, own: own.exists ? serialize(own.data()!) : null,
        canReport, receipts: report ? report.docs.slice(0, 100).map(d => serialize(d.data())) : [],
        truncated: (report?.size || 0) > 100 });
    } catch { res.status(503).json({ error: 'Não foi possível consultar confirmações de leitura.' }); }
  });

  app.post('/api/ged/:workspaceId/documents/:docId/reading-receipts', async (req, res, next) => {
    const { workspaceId, docId } = req.params;
    res.set('Cache-Control', 'no-store');
    if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(docId)) {
      res.status(400).json({ error: 'Documento inválido.' }); return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    res.locals.reader = actor;
    next();
  }, express.json({ limit: '2kb' }), async (req, res) => {
    const { workspaceId, docId } = req.params;
    const { version, sha256, confirmed } = req.body || {};
    const actor = res.locals.reader as { uid: string; role: string };
    if (confirmed !== true || !Number.isSafeInteger(version) || version < 1 || version > 999 ||
        typeof sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
      res.status(400).json({ error: 'Confirmação explícita e versão válida são obrigatórias.' }); return;
    }
    try {
      const db = getWorkspaceDb();
      const ref = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
      const normalized = sha256.toLowerCase();
      const receipt = ref.collection('readingReceipts').doc(createHash('sha256').update(JSON.stringify([actor.uid, version, normalized])).digest('hex'));
      const result = await db.runTransaction(async tx => {
        const [document, member, workspace, existing] = await Promise.all([
          tx.get(ref), tx.get(db.doc(`workspaces/${workspaceId}/members/${actor.uid}`)),
          tx.get(db.doc(`workspaces/${workspaceId}`)), tx.get(receipt),
        ]);
        if (!workspace.exists || !member.exists || member.get('status') !== 'ativo' || !['admin', 'gestor', 'operador', 'auditor'].includes(member.get('role'))) return 403;
        if (!document.exists || document.get('workspaceId') !== workspaceId) return 404;
        const folderId = document.get('folderId');
        if (typeof folderId !== 'string' || !SAFE_ID.test(folderId)) return 404;
        const effectiveRole = String(member.get('role'));
        if (!await canAccessFolder(workspaceId, folderId, effectiveRole,
          id => tx.get(db.doc(`workspaces/${workspaceId}/folders/${id}`)))) return 404;
        if (Number(document.get('version')) !== version || String(document.get('sha256')).toLowerCase() !== normalized ||
            ['expurgo', 'expurgo_pendente'].includes(document.get('status'))) return 409;
        if (existing.exists) return 200;
        tx.create(receipt, {
          uid: actor.uid, name: String(member.get('displayName') || actor.uid).slice(0, 120),
          version, sha256: normalized, versionKey: version + ':' + normalized,
          acknowledgedAt: FieldValue.serverTimestamp(),
        });
        return 201;
      });
      if (result === 403 || result === 404 || result === 409) {
        res.status(result).json({ error: 'Documento indisponível ou versão alterada; atualize a visualização.' }); return;
      }
      res.status(result).json({ acknowledged: true });
    } catch { res.status(503).json({ error: 'Não foi possível registrar confirmação.' }); }
  });

  app.get('/api/files/:workspaceId/:docId/:versionNumber', async (req, res) => {
    const { workspaceId, docId } = req.params;
    const versionNumber = Number(req.params.versionNumber);
    if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(docId) ||
        !Number.isSafeInteger(versionNumber) || versionNumber < 1 || versionNumber > 999) {
      res.status(400).json({ error: 'Identificadores ou número da versão inválidos.' });
      return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;

    try {
      const db = getWorkspaceDb();
      const documentRef = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
      const document = await documentRef.get();
      if (!document.exists || document.get('workspaceId') !== workspaceId) {
        res.status(404).json({ error: 'Documento não encontrado.' });
        return;
      }
      if (!await canAccessFolder(workspaceId, document.get('folderId'), actor.role)) {
        res.status(404).json({ error: 'Documento não encontrado.' }); return;
      }
      res.set('Cache-Control', 'no-store');
      let storagePath = document.get('storagePath') as string | undefined;
      let sha256: unknown = document.get('sha256');
      if (versionNumber > Number(document.get('version'))) {
        res.status(404).json({ error: 'Revisão indisponível.' }); return;
      }
      if (versionNumber !== Number(document.get('version'))) {
        const versions = await documentRef.collection('versions')
          .where('versionNumber', '==', versionNumber)
          .limit(2)
          .get();
        const revision = versions.docs[0];
        if (versions.size !== 1 || revision.get('workspaceId') !== workspaceId || revision.get('docId') !== docId) {
          res.status(404).json({ error: 'Revisão indisponível.' }); return;
        }
        storagePath = revision.get('storagePath') as string | undefined;
        sha256 = revision.get('sha256');
      }
      const originVersion = storageVersion(workspaceId, docId, versionNumber, storagePath);
      if (!storagePath || originVersion === null) {
        res.status(404).json({ error: 'Arquivo central desta versão não está disponível.' });
        return;
      }
      if (originVersion !== versionNumber) {
        const origins = await documentRef.collection('versions').where('versionNumber','==',originVersion).limit(2).get();
        if (origins.size !== 1 || !isSharedRevisionOrigin({workspaceId,docId,originVersion,storagePath,sha256,origin:origins.docs[0].data()})) {
          res.status(404).json({error:'O vínculo com o arquivo da revisão original não pôde ser confirmado.'}); return;
        }
      }
      res.set('Cache-Control','no-store');

      const [url] = await getStorageBucket().file(storagePath).getSignedUrl({
        action: 'read',
        expires: Date.now() + 5 * 60 * 1000,
      });
      res.json({ url });
    } catch (error) {
      console.error('Central file URL generation failed:', error);
      res.status(500).json({ error: 'Não foi possível gerar acesso temporário ao arquivo.' });
    }
  });

  app.delete('/api/files/unreferenced', express.json({ limit: '16kb' }), async (req, res) => {
    const storagePath = req.body?.storagePath;
    const match = typeof storagePath === 'string'
      ? /^workspaces\/([a-zA-Z0-9_-]{1,128})\/documents\/([a-zA-Z0-9_-]{1,128})\/versions\/([1-9]\d{0,2})\/[^/]+$/.exec(storagePath)
      : null;
    if (!match) {
      res.status(400).json({ error: 'Caminho de arquivo inválido.' });
      return;
    }
    const [, workspaceId, docId] = match;
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;

    try {
      const db = getWorkspaceDb();
      const documentRef = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
      const [document, versions] = await Promise.all([
        documentRef.get(),
        documentRef.collection('versions').where('storagePath', '==', storagePath).limit(1).get(),
      ]);
      if (
        (document.exists && document.get('storagePath') === storagePath) ||
        !versions.empty
      ) {
        res.status(409).json({ error: 'O arquivo já está vinculado a um documento ou versão.' });
        return;
      }

      const file = getStorageBucket().file(storagePath);
      const [exists] = await file.exists();
      if (!exists) {
        res.json({ deleted: true });
        return;
      }
      const [metadata] = await file.getMetadata();
      if (metadata.metadata?.createdBy !== actor.uid) {
        res.status(403).json({ error: 'Somente quem enviou o arquivo pode remover o upload órfão.' });
        return;
      }
      await file.delete({ ignoreNotFound: true });
      res.json({ deleted: true });
    } catch (error) {
      console.error('Temporary upload cleanup failed:', error);
      res.status(500).json({ error: 'Não foi possível remover o upload não referenciado.' });
    }
  });

  app.get('/api/search/:workspaceId', async (req, res) => {
    const { workspaceId } = req.params;
    if (!SAFE_ID.test(workspaceId)) {
      res.status(400).json({ error: 'Workspace inválido.' });
      return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    res.set('Cache-Control', 'no-store');

    const q = String(req.query.q || '*').trim().slice(0, 200) || '*';
    const page = Math.max(1, Math.min(10000, Math.trunc(Number(req.query.page)) || 1));
    const perPage = Math.max(1, Math.min(50, Math.trunc(Number(req.query.perPage)) || 20));
    const status = String(req.query.status || '');
    const docTypeId = String(req.query.docTypeId || '');
    const folderId = String(req.query.folderId || '');
    const onlyCheckedOut = req.query.onlyCheckedOut === 'true';
    if (status && !['rascunho', 'indexado', 'em_fluxo', 'aprovado', 'assinado', 'arquivado', 'expurgo_pendente', 'expurgo'].includes(status)) {
      res.status(400).json({ error: 'Filtro de status inválido.' });
      return;
    }
    if (docTypeId && !SAFE_ID.test(docTypeId)) {
      res.status(400).json({ error: 'Filtro de tipo documental inválido.' });
      return;
    }
    if (folderId && !SAFE_ID.test(folderId)) {
      res.status(400).json({ error: 'Filtro de pasta inválido.' });
      return;
    }

    try {
      const folders = await listAccessibleFolders(workspaceId, actor.role);
      const allowed = new Set(folders.map(folder => folder.id));
      if (!allowed.size || (folderId && !allowed.has(folderId))) {
        res.json({ found: 0, page, perPage, documents: [] }); return;
      }
      const { host, apiKey } = typesenseConfig();
      const filterParts = [`workspaceId:=${workspaceId}`, `folderId:=[${[...allowed].filter(id => SAFE_ID.test(id)).join(',')}]`];
      if (status) filterParts.push(`status:=${status}`);
      if (docTypeId) filterParts.push(`docTypeId:=${docTypeId}`);
      if (folderId) filterParts.push(`folderId:=${folderId}`);
      if (onlyCheckedOut) filterParts.push('isCheckedOut:=true');
      // Verify a bounded candidate window against live records. Never expose the index's raw total.
      const candidates = new Map<string, number>();
      const candidateLimit = 250;
      const batchSize = 50;
      for (let candidatePage = 1; candidatePage <= candidateLimit / batchSize; candidatePage++) {
        const queryParams = new URLSearchParams({
          q,
          query_by: 'title,code,fileName,docTypeName,ocrText,tagsText,metadataText',
          filter_by: filterParts.join(' && '),
          page: String(candidatePage),
          per_page: String(batchSize),
          sort_by: 'updatedAt:desc',
          include_fields: 'docId,updatedAt',
        });
        const response = await fetch(`${host}/collections/santa_scan_documents/documents/search?${queryParams}`, {
          headers: { 'X-TYPESENSE-API-KEY': apiKey }, signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error('Índice de busca indisponível.');
        const result = await response.json() as { hits?: Array<{ document: Record<string, unknown> }> };
        if (!Array.isArray(result.hits)) throw new Error('Resposta de busca inválida.');
        for (const hit of result.hits.slice(0, batchSize)) {
          const id = hit.document?.docId;
          const indexedAt = hit.document?.updatedAt;
          if (typeof id === 'string' && SAFE_ID.test(id) && typeof indexedAt === 'number' && Number.isFinite(indexedAt)) {
            candidates.set(id, indexedAt);
          }
        }
        if (result.hits.length < batchSize) break;
      }
      const db = getWorkspaceDb();
      const refs = [...candidates.keys()].map(id => db.doc(`workspaces/${workspaceId}/documents/${id}`));
      const live = refs.length ? await db.getAll(...refs) : [];
      // Re-read ACLs after search, and exclude stale index hits rather than disclose old content.
      const currentAllowed = new Set((await listAccessibleFolders(workspaceId, actor.role)).map(folder => folder.id));
      const verified = live.filter(doc => doc.exists && doc.get('workspaceId') === workspaceId &&
        currentAllowed.has(doc.get('folderId')) && (!folderId || doc.get('folderId') === folderId) &&
        (!status || doc.get('status') === status) && (!docTypeId || doc.get('docTypeId') === docTypeId) &&
        (!onlyCheckedOut || Boolean(doc.get('checkedOutBy'))) &&
        typeof doc.get('updatedAt')?.toMillis === 'function' && doc.get('updatedAt').toMillis() === candidates.get(doc.id));
      const documents = verified.slice((page - 1) * perPage, page * perPage)
        .map(doc => ({ ...doc.data(), id: doc.id,
          updatedAt: doc.get('updatedAt')?.toDate?.().toISOString() || null,
          createdAt: doc.get('createdAt')?.toDate?.().toISOString() || null }));
      res.json({ found: verified.length, page, perPage, documents });
    } catch (error) {
      console.error('Typesense search failed:', error);
      res.status(503).json({
        error: 'Busca central indisponível.',
      });
    }
  });

  app.post('/api/ocr/extract', async (req, res, next) => {
    const workspaceId = req.get('x-workspace-id') || '';
    if (!SAFE_ID.test(workspaceId)) {
      res.status(400).json({ error: 'Workspace inválido.' });
      return;
    }
    const actor = await authorizeWorkspace(req, res, workspaceId);
    if (!actor) return;
    if (!['admin', 'gestor', 'operador'].includes(actor.role)) {
      res.status(403).json({ error: 'Seu perfil não pode processar OCR.' });
      return;
    }
    next();
  }, express.json({ limit: '15mb' }), async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(500).json({
          error: 'GEMINI_API_KEY não configurada no ambiente do servidor.',
        });
        return;
      }

      const body = (req.body || {}) as OcrRequestBody;
      if (
        (body.fileName !== undefined && (typeof body.fileName !== 'string' || body.fileName.length > 255)) ||
        (body.mimeType !== undefined && typeof body.mimeType !== 'string') ||
        (body.textContent !== undefined && typeof body.textContent !== 'string') ||
        (body.base64Data !== undefined && typeof body.base64Data !== 'string') ||
        (!body.textContent?.trim() && !body.base64Data) ||
        (body.base64Data && !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(body.mimeType || '')) ||
        (body.availableDocTypes !== undefined && (!Array.isArray(body.availableDocTypes) || body.availableDocTypes.length > 100 ||
          !body.availableDocTypes.every(dt => dt && typeof dt.id === 'string' && typeof dt.code === 'string' &&
            typeof dt.name === 'string' && Array.isArray(dt.fields) && dt.fields.length <= 15 &&
            dt.fields.every(f => f && typeof f.key === 'string' && typeof f.label === 'string' && typeof f.type === 'string'))))
      ) {
        res.status(400).json({ error: 'Conteúdo ou parâmetros de OCR inválidos.' });
        return;
      }
      const fileName = body.fileName || 'documento.pdf';
      const mimeType = body.mimeType || 'text/plain';
      const availableDocTypes = Array.isArray(body.availableDocTypes)
        ? body.availableDocTypes
        : [];

      const docTypeSummary = availableDocTypes
        .map(
          (dt) =>
            `- ID: "${dt.id}" | Código: "${dt.code}" | Nome: "${dt.name}" | Campos: ${dt.fields
              .map((f) => `${f.key} (${f.label})`)
              .join(', ')}`
        )
        .join('\n');

      const prompt = `Você é o motor de Captura Inteligente e OCR do sistema corporativo Santa Scan (ECM/GED).
Analise o documento enviado (nome do arquivo: "${fileName}", MIME: "${mimeType}") e realize:
1. Transcrição OCR fiel e completa do texto visível ou textual do documento (em português ou idioma original, até 15.000 caracteres).
2. Classificação automática escolhendo o tipo documental mais adequado da lista abaixo (ou sugerindo o melhor título se nenhum corresponder exatamente):
${docTypeSummary || '- NF-e (Nota Fiscal Eletrônica)\n- CTR (Contrato Corporativo)\n- HOL (Folha / Holerite)\n- COMP (Comprovante Financeiro)'}
3. Extração estruturada de índices/metadados relevantes encontrados no documento (ex: cnpj_cpf, razao_social, numero_documento, data_emissao, data_vencimento, valor_total, centro_custo, competencia, departamento).
4. Resumo executivo objetivo em 1-2 frases em português (BR) e até 5 tags curtas de classificação.

Responda estritamente no esquema JSON especificado.`;

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

      if (body.base64Data && (mimeType.startsWith('image/') || mimeType === 'application/pdf')) {
        parts.push({
          inlineData: {
            mimeType,
            data: body.base64Data,
          },
        });
      }

      if (body.textContent) {
        parts.push({
          text: `Conteúdo textual do arquivo "${fileName}":\n\n${body.textContent.slice(0, 30000)}`,
        });
      }

      parts.push({ text: prompt });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: {
                type: Type.STRING,
                description: 'Título sugerido para catalogação no GED.',
              },
              suggestedDocTypeId: {
                type: Type.STRING,
                description: 'ID do tipo documental correspondente da lista fornecida, ou string vazia.',
              },
              suggestedDocTypeName: {
                type: Type.STRING,
                description: 'Nome do tipo documental identificado.',
              },
              ocrText: {
                type: Type.STRING,
                description: 'Texto integral extraído via OCR para indexação full-text.',
              },
              summary: {
                type: Type.STRING,
                description: 'Resumo executivo do documento em português.',
              },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Até 5 tags de indexação.',
              },
              extractedFields: {
                type: Type.ARRAY,
                description: 'Pares chave/valor de metadados extraídos.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    label: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['key', 'label', 'value'],
                },
              },
            },
            required: [
              'suggestedTitle',
              'suggestedDocTypeId',
              'suggestedDocTypeName',
              'ocrText',
              'summary',
              'tags',
              'extractedFields',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (error) {
      console.error('OCR extraction error:', error);
      res.status(500).json({ error: 'Não foi possível processar o OCR.' });
    }
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: `O arquivo excede o limite de ${MAX_FILE_SIZE / 1024 / 1024} MB.` });
      return;
    }
    if (error instanceof multer.MulterError) {
      res.status(400).json({ error: 'Upload multipart inválido.' });
      return;
    }
    const parserError = error as { type?: string } | null;
    if (parserError?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Corpo da requisição excede o limite permitido.' });
      return;
    }
    if (parserError?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON inválido.' });
      return;
    }
    console.error('Unhandled API request error:', error);
    res.status(500).json({ error: 'Falha inesperada ao processar a requisição.' });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Santa Scan server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('Failed to start Santa Scan server:', err);
    process.exit(1);
  });
}
