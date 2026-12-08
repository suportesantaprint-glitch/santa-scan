import { getApps, initializeApp } from 'firebase-admin/app';
import {
  DocumentData,
  FieldPath,
  QueryDocumentSnapshot,
  FieldValue,
  Timestamp,
  getFirestore,
} from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';

const REGION = 'us-central1';
const DATABASE_ID = 'ai-studio-f1fb0f12-d9dc-4404-b301-c064093c50ee';
const TYPESENSE_COLLECTION = 'santa_scan_documents';
const typesenseHost = defineString('TYPESENSE_HOST');
const typesenseApiKey = defineSecret('TYPESENSE_API_KEY');
const storageBucketName = defineString('FIREBASE_STORAGE_BUCKET');
const safeId = /^[a-zA-Z0-9_-]{1,128}$/;

const app = getApps()[0] || initializeApp();
const db = getFirestore(app, DATABASE_ID);

function getTypesenseBaseUrl(): string {
  const host = typesenseHost.value().replace(/\/+$/, '');
  if (!host) throw new Error('TYPESENSE_HOST não foi configurado.');
  return host;
}

function getTypesenseHeaders(): HeadersInit {
  const apiKey = typesenseApiKey.value();
  if (!apiKey) throw new Error('TYPESENSE_API_KEY não foi configurada.');
  return { 'X-TYPESENSE-API-KEY': apiKey, 'Content-Type': 'application/json' };
}

async function ensureTypesenseCollection(): Promise<void> {
  const baseUrl = getTypesenseBaseUrl();
  const headers = getTypesenseHeaders();
  const existing = await fetch(`${baseUrl}/collections/${TYPESENSE_COLLECTION}`, { headers });
  if (existing.ok) return;
  if (existing.status !== 404) {
    throw new Error(`Typesense não aceitou a consulta de coleção (${existing.status}).`);
  }

  const created = await fetch(`${baseUrl}/collections`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: TYPESENSE_COLLECTION,
      fields: [
        { name: 'workspaceId', type: 'string', facet: true },
        { name: 'docId', type: 'string', facet: true },
        { name: 'folderId', type: 'string', facet: true },
        { name: 'docTypeId', type: 'string', facet: true },
        { name: 'status', type: 'string', facet: true },
        { name: 'isCheckedOut', type: 'bool', facet: true },
        { name: 'updatedAt', type: 'int64', sort: true },
        { name: 'title', type: 'string' },
        { name: 'code', type: 'string' },
        { name: 'fileName', type: 'string' },
        { name: 'docTypeName', type: 'string' },
        { name: 'ocrText', type: 'string' },
        { name: 'tagsText', type: 'string' },
        { name: 'metadataText', type: 'string' },
        { name: 'documentJson', type: 'string' },
      ],
      default_sorting_field: 'updatedAt',
    }),
  });
  if (!created.ok && created.status !== 409) {
    throw new Error(`Não foi possível criar a coleção Typesense (${created.status}).`);
  }
}

function timestampMillis(value: unknown): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  return typeof value === 'string' ? Date.parse(value) || 0 : 0;
}

function timestampIso(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  return typeof value === 'string' ? value : null;
}

async function upsertSearchDocument(workspaceId: string, id: string, data: DocumentData) {
  await ensureTypesenseCollection();
  const record = {
    ...data,
    id,
    workspaceId,
    createdAt: timestampIso(data.createdAt),
    updatedAt: timestampIso(data.updatedAt),
  };
  const document = {
    id: `${workspaceId}__${id}`,
    docId: id,
    workspaceId,
    folderId: String(data.folderId || ''),
    docTypeId: String(data.docTypeId || ''),
    status: String(data.status || 'indexado'),
    title: String(data.title || ''),
    code: String(data.code || ''),
    fileName: String(data.fileName || ''),
    docTypeName: String(data.docTypeName || ''),
    ocrText: String(data.ocrText || ''),
    updatedAt: timestampMillis(data.updatedAt),
    isCheckedOut: Boolean(data.checkedOutBy),
    tagsText: Array.isArray(data.tags) ? data.tags.join(' ') : '',
    metadataText: Object.values(data.metadata || {}).join(' '),
    documentJson: JSON.stringify(record),
  };
  const response = await fetch(
    `${getTypesenseBaseUrl()}/collections/${TYPESENSE_COLLECTION}/documents?action=upsert`,
    {
      method: 'POST',
      headers: getTypesenseHeaders(),
      body: JSON.stringify(document),
    }
  );
  if (!response.ok) {
    throw new Error(`Falha ao indexar documento ${id} no Typesense (${response.status}).`);
  }
}

async function removeSearchDocument(workspaceId: string, id: string): Promise<void> {
  await ensureTypesenseCollection();
  const response = await fetch(
    `${getTypesenseBaseUrl()}/collections/${TYPESENSE_COLLECTION}/documents/${encodeURIComponent(`${workspaceId}__${id}`)}`,
    { method: 'DELETE', headers: getTypesenseHeaders() }
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Falha ao remover documento ${id} do Typesense (${response.status}).`);
  }
}

function notificationRef(workspaceId: string) {
  return db.collection(`workspaces/${workspaceId}/notifications`).doc();
}

function writeNotification(
  workspaceId: string,
  recipientId: string,
  kind: 'task_assigned' | 'sla_overdue' | 'retention_due',
  title: string,
  message: string,
  entityId: string
) {
  const ref = notificationRef(workspaceId);
  return {
    ref,
    data: {
      workspaceId,
      recipientId,
      kind,
      title,
      message,
      entityId,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    },
  };
}

async function requireWorkspaceAdmin(uid: string, workspaceId: string): Promise<void> {
  const [workspace, member] = await Promise.all([
    db.doc(`workspaces/${workspaceId}`).get(),
    db.doc(`workspaces/${workspaceId}/members/${uid}`).get(),
  ]);
  if (
    !workspace.exists ||
    (workspace.get('ownerId') !== uid &&
      (!member.exists || member.get('status') !== 'ativo' || member.get('role') !== 'admin'))
  ) {
    throw new HttpsError('permission-denied', 'Apenas um administrador do workspace pode aprovar o expurgo.');
  }
}

export const indexDocumentForSearch = onDocumentWritten(
  {
    document: 'workspaces/{workspaceId}/documents/{docId}',
    database: DATABASE_ID,
    region: REGION,
    secrets: [typesenseApiKey],
  },
  async (event) => {
    const workspaceId = event.params.workspaceId;
    const docId = event.params.docId;
    const document = event.data?.after;
    if (!document?.exists) {
      await removeSearchDocument(workspaceId, docId);
      return;
    }
    const data = document.data();
    if (!data) throw new Error(`Documento ${docId} não possui dados para indexação.`);
    await upsertSearchDocument(workspaceId, docId, data);
  }
);

export const notifyWorkflowAssignment = onDocumentWritten(
  {
    document: 'workspaces/{workspaceId}/workflowInstances/{instanceId}',
    database: DATABASE_ID,
    region: REGION,
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || after.status !== 'em_andamento') return;

    const newlyAssigned = !before ||
      before.currentAssigneeId !== after.currentAssigneeId ||
      before.currentStepIndex !== after.currentStepIndex;
    const assigneeId = String(after.currentAssigneeId || '');
    if (!newlyAssigned) return;

    const members = await db.collection(`workspaces/${event.params.workspaceId}/members`).get();
    const recipients = assigneeId
      ? [assigneeId]
      : members.docs
          .filter((member) =>
            member.get('status') === 'ativo' &&
            member.get('role') === after.currentAssigneeRole
          )
          .map((member) => member.id);
    const batch = db.batch();
    for (const recipientId of new Set(recipients)) {
      if (!recipientId || recipientId === String(after.requesterId || '')) continue;
      const notification = writeNotification(
        event.params.workspaceId,
        recipientId,
        'task_assigned',
        'Nova tarefa BPM atribuída',
        `${after.protocol}: ${after.currentStepName} — ${after.docTitle}`,
        event.params.instanceId
      );
      batch.set(notification.ref, notification.data);
    }
    await batch.commit();
  }
);

export const checkWorkflowDeadlines = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'America/Sao_Paulo', region: REGION },
  async () => {
    const now = Timestamp.now();
    const workspaces = await db.collection('workspaces').get();
    for (const workspace of workspaces.docs) {
      const members = await workspace.ref.collection('members').get();
      const escalationAdmins = members.docs
        .filter((member) =>
          member.get('status') === 'ativo' &&
          ['admin', 'gestor'].includes(String(member.get('role')))
        )
        .map((member) => member.id);
      let cursor: QueryDocumentSnapshot | undefined;
      while (true) {
        let query = workspace.ref.collection('workflowInstances')
          .where('slaDueAt', '<=', now)
          .orderBy('slaDueAt')
          .limit(200);
        if (cursor) query = query.startAfter(cursor);
        const page = await query.get();
        if (page.empty) break;
        cursor = page.docs[page.docs.length - 1];

        for (const instance of page.docs) {
          const data = instance.data();
          if (data.status !== 'em_andamento' || data.slaEscalatedAt) continue;
          await db.runTransaction(async (transaction) => {
            const latest = await transaction.get(instance.ref);
            if (
              !latest.exists ||
              latest.get('status') !== 'em_andamento' ||
              latest.get('slaEscalatedAt')
            ) return;
            const recipients = new Set<string>([
              String(latest.get('requesterId') || ''),
              String(latest.get('currentAssigneeId') || ''),
              ...escalationAdmins,
            ]);
            recipients.delete('');
            for (const recipientId of recipients) {
              const notification = writeNotification(
                workspace.id,
                recipientId,
                'sla_overdue',
                'Prazo BPM excedido',
                `${latest.get('protocol')}: ${latest.get('currentStepName')} está fora do SLA.`,
                instance.id
              );
              transaction.set(notification.ref, notification.data);
            }
            transaction.update(instance.ref, { slaEscalatedAt: FieldValue.serverTimestamp() });
          });
        }
        if (page.size < 200) break;
      }
    }
  }
);

export const processRetentionDeadlines = onSchedule(
  { schedule: 'every day 02:00', timeZone: 'America/Sao_Paulo', region: REGION },
  async () => {
    const today = new Date().toISOString().slice(0, 10);
    const workspaces = await db.collection('workspaces').get();
    for (const workspace of workspaces.docs) {
      let cursor: QueryDocumentSnapshot | undefined;
      while (true) {
        let query = workspace.ref.collection('documents')
          .where('retentionUntil', '<=', today)
          .orderBy('retentionUntil')
          .limit(200);
        if (cursor) query = query.startAfter(cursor);
        const page = await query.get();
        if (page.empty) break;
        cursor = page.docs[page.docs.length - 1];

        for (const document of page.docs) {
          const data = document.data();
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(String(data.retentionUntil || '')) ||
            ['arquivado', 'expurgo_pendente', 'expurgo'].includes(String(data.status))
          ) continue;
          const docType = await workspace.ref.collection('docTypes').doc(String(data.docTypeId)).get();
          const policyId = String(docType.get('retentionPolicyId') || '');
          if (!policyId) continue;
          const policy = await workspace.ref.collection('retentionPolicies').doc(policyId).get();
          if (!policy.exists) continue;

          const nextStatus = policy.get('finalDestination') === 'guarda_permanente'
            ? 'arquivado'
            : 'expurgo_pendente';
          await db.runTransaction(async (transaction) => {
            const latest = await transaction.get(document.ref);
            if (!latest.exists || latest.get('status') !== data.status) return;
            transaction.update(document.ref, {
              status: nextStatus,
              updatedAt: FieldValue.serverTimestamp(),
            });
            const auditRef = workspace.ref.collection('auditLogs').doc();
            transaction.set(auditRef, {
              workspaceId: workspace.id,
              entityType: 'temporalidade',
              entityId: document.id,
              entityTitle: String(data.title || document.id),
              action: nextStatus === 'arquivado' ? 'ARQUIVAMENTO_AUTOMATICO' : 'EXPURGO_PENDENTE_APROVACAO',
              details: `Prazo de retenção ${data.retentionUntil}; destinação ${policy.get('finalDestination')}.`,
              actorId: 'santa_scan_scheduler',
              actorName: 'Santa Scan · Temporalidade',
              createdAt: FieldValue.serverTimestamp(),
            });
          });
        }
        if (page.size < 200) break;
      }
    }
  }
);

export const notifyRetentionReview = onDocumentWritten(
  {
    document: 'workspaces/{workspaceId}/documents/{docId}',
    database: DATABASE_ID,
    region: REGION,
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || after.status !== 'expurgo_pendente' || before?.status === 'expurgo_pendente') {
      return;
    }

    const workspaceId = event.params.workspaceId;
    const members = await db.collection(`workspaces/${workspaceId}/members`).get();
    const admins = members.docs.filter((member) =>
      member.get('status') === 'ativo' && member.get('role') === 'admin'
    );
    const batch = db.batch();
    for (const admin of admins) {
      const notification = writeNotification(
        workspaceId,
        admin.id,
        'retention_due',
        'Documento aguarda aprovação de expurgo',
        String(after.title || event.params.docId),
        event.params.docId
      );
      batch.set(notification.ref, notification.data);
    }
    if (admins.length) await batch.commit();
  }
);

export const approveRetentionExpunge = onCall(
  { region: REGION, secrets: [typesenseApiKey], memory: '512MiB', timeoutSeconds: 300 },
  async (request) => {
    const uid = request.auth?.uid;
    const { workspaceId, docId } = request.data as { workspaceId?: unknown; docId?: unknown };
    if (!uid) throw new HttpsError('unauthenticated', 'Faça login para aprovar o expurgo.');
    if (typeof workspaceId !== 'string' || !safeId.test(workspaceId) ||
        typeof docId !== 'string' || !safeId.test(docId)) {
      throw new HttpsError('invalid-argument', 'Workspace ou documento inválido.');
    }
    await requireWorkspaceAdmin(uid, workspaceId);

    const documentRef = db.doc(`workspaces/${workspaceId}/documents/${docId}`);
    const document = await documentRef.get();
    if (!document.exists || document.get('status') !== 'expurgo_pendente') {
      throw new HttpsError('failed-precondition', 'O documento não está aguardando aprovação de expurgo.');
    }

    const [versions, comments] = await Promise.all([
      documentRef.collection('versions').get(),
      documentRef.collection('comments').get(),
    ]);
    const paths = new Set<string>();
    const currentPath = document.get('storagePath');
    if (typeof currentPath === 'string') paths.add(currentPath);
    for (const version of versions.docs) {
      const storagePath = version.get('storagePath');
      if (typeof storagePath === 'string') paths.add(storagePath);
    }

    const bucket = getStorage(app).bucket(storageBucketName.value());
    const expectedPrefix = `workspaces/${workspaceId}/documents/${docId}/versions/`;
    for (const storagePath of paths) {
      if (!storagePath.startsWith(expectedPrefix)) {
        throw new HttpsError('failed-precondition', 'O arquivo associado está fora do caminho esperado.');
      }
      await bucket.file(storagePath).delete({ ignoreNotFound: true });
    }

    await removeSearchDocument(workspaceId, docId);
    // Reading receipts are server-owned and must also be erased during approved expunge.
    await db.recursiveDelete(documentRef.collection('readingReceipts'));
    const batch = db.batch();
    for (const version of versions.docs) batch.delete(version.ref);
    for (const comment of comments.docs) batch.delete(comment.ref);
    batch.delete(documentRef);
    batch.set(db.collection(`workspaces/${workspaceId}/auditLogs`).doc(), {
      workspaceId,
      entityType: 'temporalidade',
      entityId: docId,
      entityTitle: String(document.get('title') || docId),
      action: 'EXPURGO_APROVADO_E_EXECUTADO',
      details: 'Arquivos e metadados removidos após aprovação administrativa.',
      actorId: uid,
      actorName: String(request.auth?.token.name || request.auth?.token.email || uid),
      createdAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { deleted: true };
  }
);

export const reindexWorkspaceDocuments = onCall(
  { region: REGION, secrets: [typesenseApiKey], memory: '1GiB', timeoutSeconds: 540 },
  async (request) => {
    const uid = request.auth?.uid;
    const workspaceId = request.data?.workspaceId;
    if (!uid) throw new HttpsError('unauthenticated', 'Faça login para reindexar documentos.');
    if (typeof workspaceId !== 'string' || !safeId.test(workspaceId)) {
      throw new HttpsError('invalid-argument', 'Workspace inválido.');
    }
    await requireWorkspaceAdmin(uid, workspaceId);
    await ensureTypesenseCollection();

    const docs = db.collection(`workspaces/${workspaceId}/documents`);
    let indexed = 0;
    let cursor: QueryDocumentSnapshot | undefined;
    while (true) {
      let query = docs.orderBy(FieldPath.documentId()).limit(100);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;
      for (let offset = 0; offset < page.docs.length; offset += 10) {
        const group = page.docs.slice(offset, offset + 10);
        await Promise.all(group.map((document) =>
          upsertSearchDocument(workspaceId, document.id, document.data())
        ));
        indexed += group.length;
      }
      cursor = page.docs[page.docs.length - 1];
      if (page.size < 100) break;
    }
    return { indexed };
  }
);

// Expired pairing files are temporary and must not become permanent GED storage.
export const cleanupCaptureInbox = onSchedule(
  { schedule: 'every 15 minutes', region: REGION },
  async () => {
    // Grace period prevents cleanup racing a request that was valid when it began.
    const expired = await db.collection('captureSessions').where('expiresAt', '<=', Date.now() - 15 * 60_000).limit(200).get();
    const bucket = getStorage(app).bucket(storageBucketName.value());
    for (const doc of expired.docs) {
      if (!/^[a-f0-9]{32}$/.test(doc.id)) continue;
      await bucket.file(`capture-inbox/${doc.id}.pdf`).delete({ ignoreNotFound: true });
      await doc.ref.delete();
    }
  }
);
