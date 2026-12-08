import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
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
    const isMember = member.exists && member.get('status') === 'ativo';
    const isOwner = workspace.exists && workspace.get('ownerId') === decoded.uid;
    if (!isMember && !isOwner) {
      res.status(403).json({ error: 'Você não tem acesso a este workspace.' });
      return null;
    }

    return {
      uid: decoded.uid,
      role: isOwner ? 'admin' : String(member.get('role') || ''),
    };
  } catch (error) {
    console.error('Workspace authorization failed:', error);
    res.status(401).json({ error: 'Token inválido ou serviço de autenticação indisponível.' });
    return null;
  }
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

  app.get('/api/files/:workspaceId/:docId/:versionNumber', async (req, res) => {
    const { workspaceId, docId } = req.params;
    const versionNumber = Number(req.params.versionNumber);
    if (!SAFE_ID.test(workspaceId) || !SAFE_ID.test(docId) ||
        !Number.isSafeInteger(versionNumber) || versionNumber < 1 || versionNumber > 999) {
      res.status(400).json({ error: 'Identificadores ou número da versão inválidos.' });
      return;
    }
    if (!await authorizeWorkspace(req, res, workspaceId)) return;

    try {
      const db = getWorkspaceDb();
      const documentRef = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
      const document = await documentRef.get();
      if (!document.exists || document.get('workspaceId') !== workspaceId) {
        res.status(404).json({ error: 'Documento não encontrado.' });
        return;
      }
      let storagePath = document.get('storagePath') as string | undefined;
      if (versionNumber !== Number(document.get('version'))) {
        const versions = await documentRef.collection('versions')
          .where('versionNumber', '==', versionNumber)
          .limit(1)
          .get();
        storagePath = versions.docs[0]?.get('storagePath') as string | undefined;
      }
      if (!storagePath || !storagePath.startsWith(`workspaces/${workspaceId}/documents/${docId}/versions/${versionNumber}/`)) {
        res.status(404).json({ error: 'Arquivo central desta versão não está disponível.' });
        return;
      }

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
    if (!await authorizeWorkspace(req, res, workspaceId)) return;

    const q = String(req.query.q || '*').trim().slice(0, 200) || '*';
    const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
    const perPage = Math.max(1, Math.min(50, Number(req.query.perPage) || 20));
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
      const { host, apiKey } = typesenseConfig();
      const filterParts = [`workspaceId:=${workspaceId}`];
      if (status) filterParts.push(`status:=${status}`);
      if (docTypeId) filterParts.push(`docTypeId:=${docTypeId}`);
      if (folderId) filterParts.push(`folderId:=${folderId}`);
      if (onlyCheckedOut) filterParts.push('isCheckedOut:=true');
      const queryParams = new URLSearchParams({
        q,
        query_by: 'title,code,fileName,docTypeName,ocrText,tagsText,metadataText',
        filter_by: filterParts.join(' && '),
        page: String(page),
        per_page: String(perPage),
        sort_by: 'updatedAt:desc',
      });
      const response = await fetch(`${host}/collections/santa_scan_documents/documents/search?${queryParams}`, {
        headers: { 'X-TYPESENSE-API-KEY': apiKey },
      });
      const result = await response.json() as {
        found?: number;
        hits?: Array<{ document: Record<string, unknown> }>;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(result.message || `Typesense respondeu ${response.status}.`);
      }
      res.json({
        found: result.found || 0,
        page,
        perPage,
        documents: (result.hits || []).map((hit) => {
          const serialized = hit.document.documentJson;
          if (typeof serialized !== 'string') {
            throw new Error('O índice Typesense retornou um documento sem documentoJson.');
          }
          const document = JSON.parse(serialized) as Record<string, unknown>;
          if (typeof document.id !== 'string' || typeof document.workspaceId !== 'string') {
            throw new Error('O índice Typesense retornou metadados documentais inválidos.');
          }
          return document;
        }),
      });
    } catch (error) {
      console.error('Typesense search failed:', error);
      res.status(503).json({
        error: error instanceof Error ? error.message : 'Busca central indisponível.',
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
