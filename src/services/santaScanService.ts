import { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  db,
  functions,
  handleFirestoreError,
} from '../firebase';
import {
  AuditEntityType,
  AuditLog,
  DocumentComment,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  DocumentVersion,
  Folder,
  PriorityLevel,
  RetentionPolicy,
  SCHEMA_LIMITS,
  SignatureRequest,
  SignatureType,
  SignerEntry,
  UserProfile,
  UserRole,
  WorkflowDefinition,
  WorkflowHistoryEntry,
  WorkflowInstance,
  WorkflowStatus,
  WorkflowStep,
  Workspace,
  WorkspaceMember,
  WorkspaceNotification,
} from '../types/santaScan';
import { computeStringSha256 } from '../utils/blobStore';
import { deleteUnreferencedUpload, uploadDocumentFile } from './fileService';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const ts = Date.now().toString(36);
  const raw = `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '_');
  return raw.slice(0, SCHEMA_LIMITS.MAX_ID_LEN);
}

function clampStr(val: string | undefined | null, max: number, fallback = ''): string {
  const s = (val ?? fallback).trim();
  return s.slice(0, max);
}

export async function logAudit(params: {
  workspaceId: string;
  entityType: AuditEntityType;
  entityId: string;
  entityTitle: string;
  action: string;
  details: string;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const logId = makeSafeId('aud');
  const path = `workspaces/${params.workspaceId}/auditLogs`;
  try {
    await setDoc(doc(db, path, logId), {
      workspaceId: params.workspaceId,
      entityType: params.entityType,
      entityId: clampStr(params.entityId, SCHEMA_LIMITS.MAX_ID_LEN, 'n_a'),
      entityTitle: clampStr(params.entityTitle, SCHEMA_LIMITS.MAX_TITLE_LEN, 'Registro'),
      action: clampStr(params.action, 80, 'AÇÃO'),
      details: clampStr(params.details, SCHEMA_LIMITS.MAX_DETAILS_LEN, ''),
      actorId: params.actorId,
      actorName: clampStr(params.actorName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Usuário'),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${logId}`);
  }
}

export async function ensureUserAndWorkspaceBootstrap(user: User): Promise<{
  profile: UserProfile;
  workspace: Workspace;
}> {
  if (!user.emailVerified) throw new Error('Confirme seu e-mail antes de acessar o workspace.');
  const uid = user.uid;
  const displayName = clampStr(
    user.displayName || user.email?.split('@')[0] || 'Usuário Santa Scan',
    SCHEMA_LIMITS.MAX_NAME_LEN,
    'Usuário Santa Scan'
  );
  const isBootstrappedAdmin = user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified;

  // Ensure admin registry if bootstrapped admin
  if (isBootstrappedAdmin) {
    const adminPath = `admins/${uid}`;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (!adminSnap.exists()) {
        await setDoc(doc(db, 'admins', uid), {
          email: clampStr(user.email, 254, BOOTSTRAPPED_ADMIN_EMAIL),
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, adminPath);
    }
  }

  let profile: UserProfile | null = null;
  const userPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const d = userSnap.data();
      profile = {
        uid,
        displayName: String(d.displayName || displayName),
        role: (d.role as UserRole) || 'operador',
        department: String(d.department || 'Corporativo'),
        activeWorkspaceId: String(d.activeWorkspaceId || `ws_${uid.slice(0, 24)}`),
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const defaultWsId = profile?.activeWorkspaceId || `ws_${uid.slice(0, 24)}`.replace(/[^a-zA-Z0-9_\-]/g, '_');

  if (!profile) {
    const role: UserRole = isBootstrappedAdmin ? 'admin' : 'operador';
    try {
      await setDoc(doc(db, 'users', uid), {
        displayName,
        role,
        department: 'Corporativo',
        activeWorkspaceId: defaultWsId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      profile = {
        uid,
        displayName,
        role,
        department: 'Corporativo',
        activeWorkspaceId: defaultWsId,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  }

  // Ensure isolated PII doc
  const piiPath = `users/${uid}/private/info`;
  try {
    const piiSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    if (!piiSnap.exists()) {
      await setDoc(doc(db, 'users', uid, 'private', 'info'), {
        email: clampStr(user.email, 254, 'usuario@santascan.local'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, piiPath);
  }

  // Ensure workspace exists first, then member doc
  const wsPath = `workspaces/${defaultWsId}`;
  let workspace: Workspace | null = null;
  try {
    const wsSnap = await getDoc(doc(db, 'workspaces', defaultWsId));
    if (wsSnap.exists()) {
      const wd = wsSnap.data();
      workspace = {
        id: wsSnap.id,
        name: String(wd.name || 'Santa Scan Corporativo'),
        cnpj: String(wd.cnpj || ''),
        plan: (wd.plan as Workspace['plan']) || 'Enterprise',
        ownerId: String(wd.ownerId || uid),
        createdAt: wd.createdAt,
        updatedAt: wd.updatedAt,
      };
    } else {
      await setDoc(doc(db, 'workspaces', defaultWsId), {
        name: 'Santa Print · Matriz ECM',
        cnpj: '12.345.678/0001-90',
        plan: 'Enterprise',
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      workspace = {
        id: defaultWsId,
        name: 'Santa Print · Matriz ECM',
        cnpj: '12.345.678/0001-90',
        plan: 'Enterprise',
        ownerId: uid,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }

  const memberPath = `workspaces/${defaultWsId}/members/${uid}`;
  try {
    const memSnap = await getDoc(doc(db, 'workspaces', defaultWsId, 'members', uid));
    if (!memSnap.exists()) {
      await setDoc(doc(db, 'workspaces', defaultWsId, 'members', uid), {
        workspaceId: defaultWsId,
        userId: uid,
        displayName,
        role: 'admin',
        department: 'Administração & TI',
        status: 'ativo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }

  return { profile: profile!, workspace: workspace! };
}

export async function fetchWorkspaceData(workspaceId: string) {
  const toMillis = (ts: unknown): number => {
    if (!ts) return 0;
    if (typeof ts === 'string') return Date.parse(ts) || 0;
    if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    return 0;
  };

  const loadCol = async <T>(sub: string, maxItems = 100): Promise<T[]> => {
    const path = `workspaces/${workspaceId}/${sub}`;
    try {
      const q = query(
        collection(db, path),
        where('workspaceId', '==', workspaceId),
        limit(maxItems)
      );
      const snap = await getDocsFromServer(q);
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  };

  const user = auth.currentUser;
  if (!user) throw new Error('Sessão expirada.');
  const libraryRequest = fetch(`/api/ged/${encodeURIComponent(workspaceId)}/library`, {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: 'no-store',
  }).then(async response => {
    if (!response.ok) throw new Error('Não foi possível carregar o GED autorizado.');
    return await response.json() as { folders: Folder[]; documents: DocumentRecord[] };
  });
  const relatedRequest = fetch(`/api/ged/${encodeURIComponent(workspaceId)}/related`, {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: 'no-store',
  }).then(async response => {
    if (!response.ok) throw new Error('Não foi possível carregar os módulos autorizados.');
    return await response.json() as { workflowInstances: WorkflowInstance[]; signatureRequests: SignatureRequest[]; auditLogs: AuditLog[]; notifications: WorkspaceNotification[] };
  });
  const [
    members,
    folders,
    retentionPolicies,
    docTypes,
    documents,
    workflows,
    workflowInstances,
    signatureRequests,
    auditLogs,
    notifications,
  ] = await Promise.all([
    loadCol<WorkspaceMember>('members', 50),
    libraryRequest.then(result => result.folders),
    loadCol<RetentionPolicy>('retentionPolicies', 50),
    loadCol<DocumentType>('docTypes', 50),
    libraryRequest.then(result => result.documents),
    loadCol<WorkflowDefinition>('workflows', 50),
    relatedRequest.then(result => result.workflowInstances),
    relatedRequest.then(result => result.signatureRequests),
    relatedRequest.then(result => result.auditLogs),
    relatedRequest.then(result => result.notifications),
  ]);

  members.sort((a, b) => a.displayName.localeCompare(b.displayName));
  folders.sort((a, b) => a.name.localeCompare(b.name));
  retentionPolicies.sort((a, b) => a.code.localeCompare(b.code));
  docTypes.sort((a, b) => a.name.localeCompare(b.name));
  documents.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  workflows.sort((a, b) => a.name.localeCompare(b.name));
  workflowInstances.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  signatureRequests.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  auditLogs.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  notifications.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

  return {
    members,
    folders,
    retentionPolicies,
    docTypes,
    documents,
    workflows,
    workflowInstances,
    signatureRequests,
    auditLogs,
    notifications,
  };
}

export async function markWorkspaceNotificationRead(params: {
  workspaceId: string;
  notificationId: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/notifications/${params.notificationId}`;
  try {
    await updateDoc(doc(db, path), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reindexWorkspaceDocuments(workspaceId: string): Promise<number> {
  const call = httpsCallable<{ workspaceId: string }, { indexed: number }>(
    functions,
    'reindexWorkspaceDocuments'
  );
  const result = await call({ workspaceId });
  return result.data.indexed;
}

export async function updateWorkspaceSettings(params: {
  workspaceId: string;
  name: string;
  cnpj: string;
  plan: Workspace['plan'];
  actorId: string;
  actorName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId), {
      name: clampStr(params.name, SCHEMA_LIMITS.MAX_NAME_LEN, 'Santa Scan'),
      cnpj: clampStr(params.cnpj, 24, ''),
      plan: params.plan,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'workspace',
      entityId: params.workspaceId,
      entityTitle: params.name,
      action: 'CONFIGURACAO_ATUALIZADA',
      details: `Organização atualizada (${params.plan})`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createFolder(params: {
  workspaceId: string;
  name: string;
  parentId: string;
  department: string;
  retentionPolicyId: string;
  accessRoles: UserRole[];
  ownerId: string;
  ownerName: string;
}): Promise<string> {
  const id = makeSafeId('fld');
  const path = `workspaces/${params.workspaceId}/folders`;
  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      name: clampStr(params.name, SCHEMA_LIMITS.MAX_NAME_LEN, 'Nova Pasta'),
      parentId: clampStr(params.parentId, SCHEMA_LIMITS.MAX_ID_LEN, ''),
      department: clampStr(params.department, 80, 'Geral'),
      retentionPolicyId: clampStr(params.retentionPolicyId, SCHEMA_LIMITS.MAX_ID_LEN, ''),
      accessRoles: params.accessRoles.length > 0 ? params.accessRoles.slice(0, 4) : ['admin', 'gestor', 'operador'],
      ownerId: params.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'pasta',
      entityId: id,
      entityTitle: params.name,
      action: 'PASTA_CRIADA',
      details: `Departamento ${params.department}`,
      actorId: params.ownerId,
      actorName: params.ownerName,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function createRetentionPolicy(params: {
  workspaceId: string;
  code: string;
  name: string;
  currentYears: number;
  intermediateYears: number;
  finalDestination: 'eliminacao' | 'guarda_permanente';
  legalBasis: string;
  ownerId: string;
  ownerName: string;
}): Promise<string> {
  const id = makeSafeId('ret');
  const path = `workspaces/${params.workspaceId}/retentionPolicies`;
  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      code: clampStr(params.code, 32, 'TMP-01'),
      name: clampStr(params.name, SCHEMA_LIMITS.MAX_NAME_LEN, 'Política'),
      currentYears: Math.max(0, Math.min(100, Math.round(params.currentYears))),
      intermediateYears: Math.max(0, Math.min(100, Math.round(params.intermediateYears))),
      finalDestination: params.finalDestination,
      legalBasis: clampStr(params.legalBasis, 240, ''),
      ownerId: params.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'temporalidade',
      entityId: id,
      entityTitle: `${params.code} - ${params.name}`,
      action: 'TEMPORALIDADE_CRIADA',
      details: `Guarda ${params.currentYears}+${params.intermediateYears} anos (${params.finalDestination})`,
      actorId: params.ownerId,
      actorName: params.ownerName,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function createDocumentType(params: {
  workspaceId: string;
  code: string;
  name: string;
  description: string;
  retentionPolicyId: string;
  fields: DocumentType['fields'];
  ownerId: string;
  ownerName: string;
}): Promise<string> {
  const id = makeSafeId('dtp');
  const path = `workspaces/${params.workspaceId}/docTypes`;
  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      code: clampStr(params.code, 32, 'DOC'),
      name: clampStr(params.name, SCHEMA_LIMITS.MAX_NAME_LEN, 'Tipo Documental'),
      description: clampStr(params.description, 300, ''),
      retentionPolicyId: clampStr(params.retentionPolicyId, SCHEMA_LIMITS.MAX_ID_LEN, ''),
      fields: params.fields.slice(0, SCHEMA_LIMITS.MAX_DOC_TYPE_FIELDS),
      ownerId: params.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'documento',
      entityId: id,
      entityTitle: `${params.code} - ${params.name}`,
      action: 'TIPO_DOCUMENTAL_CRIADO',
      details: `${params.fields.length} campos de indexação configurados`,
      actorId: params.ownerId,
      actorName: params.ownerName,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function createDocumentRecord(params: {
  workspaceId: string;
  folderId: string;
  docTypeId: string;
  docTypeName: string;
  code: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  ocrText: string;
  summary: string;
  metadata: Record<string, string>;
  tags: string[];
  status?: DocumentStatus;
  retentionUntil: string;
  sha256: string;
  file?: Blob;
  ownerId: string;
  ownerName: string;
}): Promise<string> {
  const docId = makeSafeId('doc');
  const path = `workspaces/${params.workspaceId}/documents`;
  const cleanTags = params.tags
    .map((t) => clampStr(t, 40))
    .filter(Boolean)
    .slice(0, SCHEMA_LIMITS.MAX_TAGS);

  let storagePath: string | undefined;
  const verId = makeSafeId('ver');
  try {
    if (params.file) {
      storagePath = await uploadDocumentFile({
        workspaceId: params.workspaceId,
        docId,
        versionNumber: 1,
        folderId: params.folderId,
        file: params.file,
        fileName: params.fileName,
      });
    }

    const batch = writeBatch(db);
    batch.set(doc(db, path, docId), {
      workspaceId: params.workspaceId,
      folderId: params.folderId,
      docTypeId: params.docTypeId,
      docTypeName: clampStr(params.docTypeName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Documento'),
      code: clampStr(params.code, SCHEMA_LIMITS.MAX_CODE_LEN, `GED-${Date.now().toString().slice(-6)}`),
      title: clampStr(params.title, SCHEMA_LIMITS.MAX_TITLE_LEN, 'Documento'),
      fileName: clampStr(params.fileName, SCHEMA_LIMITS.MAX_TITLE_LEN, 'arquivo.pdf'),
      mimeType: clampStr(params.mimeType, 100, 'application/pdf'),
      fileSize: Math.max(0, Math.round(params.fileSize)),
      ocrText: clampStr(params.ocrText, SCHEMA_LIMITS.MAX_OCR_LEN, ''),
      summary: clampStr(params.summary, SCHEMA_LIMITS.MAX_SUMMARY_LEN, ''),
      metadata: params.metadata || {},
      tags: cleanTags,
      version: 1,
      status: params.status || 'indexado',
      checkedOutBy: '',
      checkedOutByName: '',
      retentionUntil: clampStr(params.retentionUntil, 40, ''),
      signatureStatus: 'nao_requerida',
      sha256: clampStr(params.sha256, 128, '00000000'),
      ...(storagePath ? { storagePath } : {}),
      ownerId: params.ownerId,
      ownerName: clampStr(params.ownerName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Operador'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `${path}/${docId}/versions`, verId), {
      workspaceId: params.workspaceId,
      docId,
      versionNumber: 1,
      notes: 'Publicação inicial via Captura / GED Santa Scan',
      fileName: clampStr(params.fileName, SCHEMA_LIMITS.MAX_TITLE_LEN, 'arquivo.pdf'),
      fileSize: Math.max(0, Math.round(params.fileSize)),
      sha256: clampStr(params.sha256, 128, '00000000'),
      ...(storagePath ? { storagePath } : {}),
      authorId: params.ownerId,
      authorName: clampStr(params.ownerName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Operador'),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    if (storagePath) {
      try {
        await deleteUnreferencedUpload(storagePath);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `Falha ao publicar o documento e remover o upload temporário em ${storagePath}.`
        );
      }
    }
    handleFirestoreError(error, OperationType.CREATE, `${path}/${docId}`);
  }

  await logAudit({
    workspaceId: params.workspaceId,
    entityType: 'documento',
    entityId: docId,
    entityTitle: params.title,
    action: 'DOCUMENTO_PUBLICADO',
    details: `Versão 1 indexada (${params.docTypeName})`,
    actorId: params.ownerId,
    actorName: params.ownerName,
  });
  return docId;
}

export async function checkoutDocument(params: {
  workspaceId: string;
  docId: string;
  docTitle: string;
  userId: string;
  userName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/documents/${params.docId}`;
  try {
    await updateDoc(doc(db, path), {
      checkedOutBy: params.userId,
      checkedOutByName: clampStr(params.userName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Operador'),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'documento',
      entityId: params.docId,
      entityTitle: params.docTitle,
      action: 'CHECKOUT_BLOQUEIO',
      details: `Documento reservado para edição exclusiva por ${params.userName}`,
      actorId: params.userId,
      actorName: params.userName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function checkinDocumentVersion(params: {
  workspaceId: string;
  docRecord: DocumentRecord;
  newTitle: string;
  newFileName: string;
  newFileSize: number;
  newMimeType: string;
  newOcrText: string;
  newSummary: string;
  newMetadata: Record<string, string>;
  newTags: string[];
  newSha256: string;
  newFile?: Blob;
  revisionNotes: string;
  incrementVersion: boolean;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/documents/${params.docRecord.id}`;
  const nextVersion = params.incrementVersion ? params.docRecord.version + 1 : params.docRecord.version;
  const cleanTags = params.newTags.map((t) => clampStr(t, 40)).filter(Boolean).slice(0, SCHEMA_LIMITS.MAX_TAGS);
  if (params.newFile && !params.incrementVersion) {
    throw new Error('Um novo arquivo só pode ser enviado ao publicar uma nova versão.');
  }

  let uploadedPath: string | undefined;
  try {
    const storagePath = params.newFile
      ? (uploadedPath = await uploadDocumentFile({
          workspaceId: params.workspaceId,
          docId: params.docRecord.id,
          versionNumber: nextVersion,
          folderId: params.docRecord.folderId,
          file: params.newFile,
          fileName: params.newFileName,
        }))
      : params.docRecord.storagePath || '';

    const batch = writeBatch(db);
    batch.update(doc(db, path), {
      title: clampStr(params.newTitle, SCHEMA_LIMITS.MAX_TITLE_LEN, params.docRecord.title),
      fileName: clampStr(params.newFileName, SCHEMA_LIMITS.MAX_TITLE_LEN, params.docRecord.fileName),
      mimeType: clampStr(params.newMimeType, 100, params.docRecord.mimeType),
      fileSize: Math.max(0, Math.round(params.newFileSize)),
      ocrText: clampStr(params.newOcrText, SCHEMA_LIMITS.MAX_OCR_LEN, ''),
      summary: clampStr(params.newSummary, SCHEMA_LIMITS.MAX_SUMMARY_LEN, ''),
      metadata: params.newMetadata || {},
      tags: cleanTags,
      version: nextVersion,
      sha256: clampStr(params.newSha256, 128, params.docRecord.sha256),
      storagePath,
      checkedOutBy: '',
      checkedOutByName: '',
      updatedAt: serverTimestamp(),
    });

    if (params.incrementVersion) {
      const verId = makeSafeId('ver');
      batch.set(doc(db, `${path}/versions`, verId), {
        workspaceId: params.workspaceId,
        docId: params.docRecord.id,
        versionNumber: nextVersion,
        notes: clampStr(params.revisionNotes, SCHEMA_LIMITS.MAX_NOTES_LEN, `Revisão v${nextVersion}`),
        fileName: clampStr(params.newFileName, SCHEMA_LIMITS.MAX_TITLE_LEN, params.docRecord.fileName),
        fileSize: Math.max(0, Math.round(params.newFileSize)),
        sha256: clampStr(params.newSha256, 128, params.docRecord.sha256),
        storagePath,
        authorId: params.actorId,
        authorName: clampStr(params.actorName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Operador'),
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    if (uploadedPath) {
      try {
        await deleteUnreferencedUpload(uploadedPath);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `Falha ao publicar a nova versão e remover o upload temporário em ${uploadedPath}.`
        );
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await logAudit({
    workspaceId: params.workspaceId,
    entityType: 'documento',
    entityId: params.docRecord.id,
    entityTitle: params.newTitle,
    action: params.incrementVersion ? 'CHECKIN_NOVA_VERSAO' : 'METADADOS_ATUALIZADOS',
    details: params.incrementVersion
      ? `Check-in realizado · Versão v${nextVersion}: ${params.revisionNotes}`
      : 'Índices e metadados atualizados no GED',
    actorId: params.actorId,
    actorName: params.actorName,
  });
}

export async function updateDocumentStatus(params: {
  workspaceId: string;
  docId: string;
  docTitle: string;
  status: DocumentStatus;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/documents/${params.docId}`;
  try {
    await updateDoc(doc(db, path), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'documento',
      entityId: params.docId,
      entityTitle: params.docTitle,
      action: 'STATUS_DOCUMENTO_ALTERADO',
      details: `Novo status: ${params.status}`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDocumentRecord(params: {
  workspaceId: string;
  docId: string;
  docTitle: string;
  actorId: string;
  actorName: string;
}): Promise<void> {
  try {
    const approve = httpsCallable(functions, 'approveRetentionExpunge');
    await approve({ workspaceId: params.workspaceId, docId: params.docId });
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? error.message
        : 'Não foi possível aprovar e executar o expurgo do documento.'
    );
  }
}

export async function fetchDocumentDetails(workspaceId: string, docId: string): Promise<{
  versions: DocumentVersion[];
  comments: DocumentComment[];
}> {
  const verPath = `workspaces/${workspaceId}/documents/${docId}/versions`;
  const comPath = `workspaces/${workspaceId}/documents/${docId}/comments`;
  const toMillis = (ts: unknown): number => {
    if (!ts) return 0;
    if (typeof ts === 'string') return Date.parse(ts) || 0;
    if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    return 0;
  };
  try {
    const [verSnap, comSnap] = await Promise.all([
      getDocsFromServer(
        query(
          collection(db, verPath),
          where('workspaceId', '==', workspaceId),
          where('docId', '==', docId),
          limit(30)
        )
      ),
      getDocsFromServer(
        query(
          collection(db, comPath),
          where('workspaceId', '==', workspaceId),
          where('docId', '==', docId),
          limit(50)
        )
      ),
    ]);
    const versions = verSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DocumentVersion);
    const comments = comSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DocumentComment);
    versions.sort((a, b) => b.versionNumber - a.versionNumber);
    comments.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    return { versions, comments };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, verPath);
  }
}

export async function addDocumentComment(params: {
  workspaceId: string;
  docId: string;
  docTitle: string;
  content: string;
  authorId: string;
  authorName: string;
}): Promise<void> {
  const id = makeSafeId('cmt');
  const path = `workspaces/${params.workspaceId}/documents/${params.docId}/comments`;
  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      docId: params.docId,
      authorId: params.authorId,
      authorName: clampStr(params.authorName, SCHEMA_LIMITS.MAX_NAME_LEN, 'Operador'),
      content: clampStr(params.content, SCHEMA_LIMITS.MAX_COMMENT_LEN, ''),
      createdAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'documento',
      entityId: params.docId,
      entityTitle: params.docTitle,
      action: 'ANOTACAO_ADICIONADA',
      details: clampStr(params.content, 120),
      actorId: params.authorId,
      actorName: params.authorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function createWorkflowDefinition(params: {
  workspaceId: string;
  code: string;
  name: string;
  description: string;
  docTypeId: string;
  steps: WorkflowStep[];
  ownerId: string;
  ownerName: string;
}): Promise<string> {
  const id = makeSafeId('wfd');
  const path = `workspaces/${params.workspaceId}/workflows`;
  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      code: clampStr(params.code, 32, 'BPM-01'),
      name: clampStr(params.name, SCHEMA_LIMITS.MAX_NAME_LEN, 'Novo Fluxo'),
      description: clampStr(params.description, 400, ''),
      docTypeId: clampStr(params.docTypeId, SCHEMA_LIMITS.MAX_ID_LEN, ''),
      active: true,
      steps: params.steps.slice(0, SCHEMA_LIMITS.MAX_WORKFLOW_STEPS),
      ownerId: params.ownerId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'fluxo',
      entityId: id,
      entityTitle: params.name,
      action: 'FLUXO_BPM_MODELADO',
      details: `${params.steps.length} etapas configuradas`,
      actorId: params.ownerId,
      actorName: params.ownerName,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function startWorkflowInstance(params: {
  workspaceId: string;
  workflow: WorkflowDefinition;
  docRecord: DocumentRecord;
  priority: PriorityLevel;
  initialComment: string;
  requesterId: string;
  requesterName: string;
}): Promise<string> {
  const id = makeSafeId('wfi');
  const path = `workspaces/${params.workspaceId}/workflowInstances`;
  const firstStep = params.workflow.steps[0] || {
    order: 1,
    name: 'Análise Inicial',
    assigneeRole: 'gestor' as UserRole,
    slaHours: 24,
    requireComment: false,
  };
  const protocol = `PROT-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 89999)}`;
  const history: WorkflowHistoryEntry[] = [
    {
      stepName: 'Abertura de Protocolo',
      actorId: params.requesterId,
      actorName: params.requesterName,
      decision: 'iniciado',
      comment: params.initialComment || 'Processo iniciado no Santa Scan BPM.',
      timestamp: new Date().toISOString(),
    },
  ];
  const startedAt = new Date();
  const slaHours = Math.max(1, Math.min(720, firstStep.slaHours || 24));

  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      workflowId: params.workflow.id,
      workflowName: clampStr(params.workflow.name, SCHEMA_LIMITS.MAX_NAME_LEN),
      docId: params.docRecord.id,
      docTitle: clampStr(params.docRecord.title, SCHEMA_LIMITS.MAX_TITLE_LEN),
      docCode: clampStr(params.docRecord.code, SCHEMA_LIMITS.MAX_CODE_LEN),
      protocol,
      currentStepIndex: 0,
      currentStepName: clampStr(firstStep.name, SCHEMA_LIMITS.MAX_NAME_LEN),
      currentAssigneeRole: firstStep.assigneeRole,
      currentAssigneeId: firstStep.assigneeId || '',
      stepStartedAt: Timestamp.fromDate(startedAt),
      slaDueAt: Timestamp.fromDate(new Date(startedAt.getTime() + slaHours * 60 * 60 * 1000)),
      slaEscalatedAt: null,
      status: 'em_andamento',
      priority: params.priority,
      slaHours,
      history,
      requesterId: params.requesterId,
      requesterName: clampStr(params.requesterName, SCHEMA_LIMITS.MAX_NAME_LEN),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, `workspaces/${params.workspaceId}/documents`, params.docRecord.id), {
      status: 'em_fluxo',
      updatedAt: serverTimestamp(),
    });

    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'fluxo',
      entityId: id,
      entityTitle: `${protocol} · ${params.workflow.name}`,
      action: 'PROCESSO_INICIADO',
      details: `Documento: ${params.docRecord.title} · Etapa 1: ${firstStep.name}`,
      actorId: params.requesterId,
      actorName: params.requesterName,
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function advanceWorkflowInstance(params: {
  workspaceId: string;
  instance: WorkflowInstance;
  workflow: WorkflowDefinition | undefined;
  decision: 'aprovado' | 'reprovado' | 'devolvido';
  comment: string;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/workflowInstances/${params.instance.id}`;
  const steps = params.workflow?.steps || [];
  const nextIndex = params.instance.currentStepIndex + 1;

  let nextStatus: WorkflowStatus = 'em_andamento';
  let nextStepIndex = params.instance.currentStepIndex;
  let nextStepName = params.instance.currentStepName;
  let nextAssigneeRole = params.instance.currentAssigneeRole;
  let nextAssigneeId = params.instance.currentAssigneeId || '';
  let nextSlaHours = params.instance.slaHours;

  if (params.decision === 'reprovado') {
    nextStatus = 'reprovado';
  } else if (params.decision === 'devolvido') {
    nextStatus = 'devolvido';
    nextStepIndex = 0;
    if (steps[0]) {
      nextStepName = steps[0].name;
      nextAssigneeRole = steps[0].assigneeRole;
      nextAssigneeId = steps[0].assigneeId || '';
      nextSlaHours = Math.max(1, Math.min(720, steps[0].slaHours || 24));
    }
  } else if (params.decision === 'aprovado') {
    if (nextIndex < steps.length) {
      nextStepIndex = nextIndex;
      nextStepName = steps[nextIndex].name;
      nextAssigneeRole = steps[nextIndex].assigneeRole;
      nextAssigneeId = steps[nextIndex].assigneeId || '';
      nextSlaHours = Math.max(1, Math.min(720, steps[nextIndex].slaHours || 24));
      nextStatus = 'em_andamento';
    } else {
      nextStatus = 'aprovado';
    }
  }

  const newEntry: WorkflowHistoryEntry = {
    stepName: params.instance.currentStepName,
    actorId: params.actorId,
    actorName: params.actorName,
    decision: params.decision,
    comment: clampStr(params.comment, 300, 'Decisão registrada.'),
    timestamp: new Date().toISOString(),
  };
  const updatedHistory = [...params.instance.history, newEntry].slice(-SCHEMA_LIMITS.MAX_WORKFLOW_HISTORY);
  const stepStartedAt = new Date();
  const slaDueAt = nextStatus === 'em_andamento'
    ? Timestamp.fromDate(new Date(stepStartedAt.getTime() + nextSlaHours * 60 * 60 * 1000))
    : null;

  try {
    await updateDoc(doc(db, path), {
      currentStepIndex: nextStepIndex,
      currentStepName: clampStr(nextStepName, SCHEMA_LIMITS.MAX_NAME_LEN),
      currentAssigneeRole: nextAssigneeRole,
      currentAssigneeId: nextAssigneeId,
      stepStartedAt: Timestamp.fromDate(stepStartedAt),
      slaDueAt,
      slaEscalatedAt: null,
      slaHours: nextSlaHours,
      status: nextStatus,
      history: updatedHistory,
      updatedAt: serverTimestamp(),
    });

    if (nextStatus === 'aprovado' || nextStatus === 'reprovado') {
      await updateDoc(doc(db, `workspaces/${params.workspaceId}/documents`, params.instance.docId), {
        status: nextStatus === 'aprovado' ? 'aprovado' : 'indexado',
        updatedAt: serverTimestamp(),
      });
    }

    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'fluxo',
      entityId: params.instance.id,
      entityTitle: `${params.instance.protocol} · ${params.instance.workflowName}`,
      action: `TRAMITACAO_${params.decision.toUpperCase()}`,
      details: `${params.instance.currentStepName} -> ${nextStatus === 'em_andamento' ? nextStepName : nextStatus} (${params.comment})`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createSignatureRequest(params: {
  workspaceId: string;
  docRecord: DocumentRecord;
  signatureType: SignatureType;
  signers: SignerEntry[];
  requesterId: string;
  requesterName: string;
}): Promise<string> {
  const id = makeSafeId('sig');
  const path = `workspaces/${params.workspaceId}/signatureRequests`;

  try {
    await setDoc(doc(db, path, id), {
      workspaceId: params.workspaceId,
      docId: params.docRecord.id,
      docTitle: clampStr(params.docRecord.title, SCHEMA_LIMITS.MAX_TITLE_LEN),
      docCode: clampStr(params.docRecord.code, SCHEMA_LIMITS.MAX_CODE_LEN),
      docSha256: params.docRecord.sha256,
      signatureType: params.signatureType,
      status: 'pendente',
      signers: params.signers.slice(0, SCHEMA_LIMITS.MAX_SIGNERS),
      certificateSubject: '',
      signedHash: '',
      requesterId: params.requesterId,
      requesterName: clampStr(params.requesterName, SCHEMA_LIMITS.MAX_NAME_LEN),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, `workspaces/${params.workspaceId}/documents`, params.docRecord.id), {
      signatureStatus: 'pendente',
      updatedAt: serverTimestamp(),
    });

    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'assinatura',
      entityId: id,
      entityTitle: params.docRecord.title,
      action: 'ENVELOPE_ASSINATURA_CRIADO',
      details: `${params.signatureType} · ${params.signers.length} signatário(s)`,
      actorId: params.requesterId,
      actorName: params.requesterName,
    });

    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function signEnvelope(params: {
  workspaceId: string;
  request: SignatureRequest;
  signerIndex: number;
  certificateSubject: string;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/signatureRequests/${params.request.id}`;
  const nowIso = new Date().toISOString();
  const payload = `${params.request.docSha256}:${params.actorId}:${params.certificateSubject}:${nowIso}`;
  const sigHash = await computeStringSha256(payload);

  const updatedSigners = params.request.signers.map((s, idx) =>
    idx === params.signerIndex
      ? { ...s, signed: true, signedAt: nowIso, signatureHash: sigHash }
      : s
  );
  const allSigned = updatedSigners.every((s) => s.signed);
  const envelopeHash = allSigned ? await computeStringSha256(updatedSigners.map((s) => s.signatureHash).join('|')) : '';

  try {
    await updateDoc(doc(db, path), {
      status: allSigned ? 'assinado' : 'pendente',
      signers: updatedSigners,
      certificateSubject: clampStr(params.certificateSubject, 200),
      signedHash: envelopeHash,
      updatedAt: serverTimestamp(),
    });

    if (allSigned) {
      await updateDoc(doc(db, `workspaces/${params.workspaceId}/documents`, params.request.docId), {
        signatureStatus: 'assinado',
        status: 'assinado',
        updatedAt: serverTimestamp(),
      });
    }

    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'assinatura',
      entityId: params.request.id,
      entityTitle: params.request.docTitle,
      action: allSigned ? 'DOCUMENTO_ASSINADO_COMPLETO' : 'ASSINATURA_PARCIAL_REGISTRADA',
      details: `Assinado por ${params.actorName} (${params.certificateSubject}) · Hash ${sigHash.slice(0, 16)}...`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertWorkspaceMember(params: {
  workspaceId: string;
  memberId: string;
  displayName: string;
  role: UserRole;
  department: string;
  status: 'ativo' | 'suspenso';
  isNew: boolean;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const safeId = params.memberId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, SCHEMA_LIMITS.MAX_ID_LEN);
  const path = `workspaces/${params.workspaceId}/members/${safeId}`;
  try {
    if (params.isNew) {
      await setDoc(doc(db, path), {
        workspaceId: params.workspaceId,
        userId: safeId,
        displayName: clampStr(params.displayName, SCHEMA_LIMITS.MAX_NAME_LEN),
        role: params.role,
        department: clampStr(params.department, 80),
        status: params.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, path), {
        displayName: clampStr(params.displayName, SCHEMA_LIMITS.MAX_NAME_LEN),
        role: params.role,
        department: clampStr(params.department, 80),
        status: params.status,
        updatedAt: serverTimestamp(),
      });
    }
    await logAudit({
      workspaceId: params.workspaceId,
      entityType: 'membro',
      entityId: safeId,
      entityTitle: params.displayName,
      action: params.isNew ? 'MEMBRO_ADICIONADO' : 'PERMISSAO_RBAC_ALTERADA',
      details: `Perfil: ${params.role} · Setor: ${params.department} · Status: ${params.status}`,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, params.isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}
