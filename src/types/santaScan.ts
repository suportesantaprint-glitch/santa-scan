export type UserRole = 'admin' | 'gestor' | 'operador' | 'auditor';

export type DocumentStatus =
  | 'rascunho'
  | 'indexado'
  | 'em_fluxo'
  | 'aprovado'
  | 'assinado'
  | 'arquivado'
  | 'expurgo_pendente'
  | 'expurgo';

export type SignatureStatus = 'nao_requerida' | 'pendente' | 'assinado';

export type WorkflowStatus =
  | 'em_andamento'
  | 'aprovado'
  | 'reprovado'
  | 'devolvido'
  | 'cancelado';

export type PriorityLevel = 'baixa' | 'normal' | 'alta' | 'urgente';

export type SignatureType = 'eletronica_avancada' | 'icp_brasil_a1' | 'icp_brasil_a3';

export type AuditEntityType =
  | 'documento'
  | 'pasta'
  | 'fluxo'
  | 'assinatura'
  | 'temporalidade'
  | 'membro'
  | 'workspace';

// Validation constants synchronized verbatim with firebase-blueprint.json
export const SCHEMA_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  MAX_ID_LEN: 128,
  MAX_NAME_LEN: 120,
  MAX_TITLE_LEN: 200,
  MAX_CODE_LEN: 48,
  MAX_OCR_LEN: 20000,
  MAX_SUMMARY_LEN: 1000,
  MAX_NOTES_LEN: 400,
  MAX_COMMENT_LEN: 1000,
  MAX_DETAILS_LEN: 500,
  MAX_TAGS: 10,
  MAX_DOC_TYPE_FIELDS: 15,
  MAX_WORKFLOW_STEPS: 12,
  MAX_WORKFLOW_HISTORY: 30,
  MAX_SIGNERS: 10,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  department: string;
  activeWorkspaceId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Workspace {
  id: string;
  name: string;
  cnpj: string;
  plan: 'Enterprise' | 'Corporativo' | 'Essencial';
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  username?: string;
  displayName: string;
  role: UserRole;
  department: string;
  status: 'ativo' | 'suspenso';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Folder {
  id: string;
  workspaceId: string;
  name: string;
  parentId: string;
  department: string;
  retentionPolicyId: string;
  accessRoles: UserRole[];
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RetentionPolicy {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  currentYears: number;
  intermediateYears: number;
  finalDestination: 'eliminacao' | 'guarda_permanente';
  legalBasis: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocTypeField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'currency';
  required: boolean;
}

export interface DocumentType {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  description: string;
  retentionPolicyId: string;
  fields: DocTypeField[];
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentRecord {
  id: string;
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
  version: number;
  status: DocumentStatus;
  checkedOutBy: string;
  checkedOutByName: string;
  retentionUntil: string;
  signatureStatus: SignatureStatus;
  sha256: string;
  storagePath?: string;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentVersion {
  id: string;
  workspaceId: string;
  docId: string;
  versionNumber: number;
  notes: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  storagePath?: string;
  authorId: string;
  authorName: string;
  createdAt?: unknown;
}

export interface DocumentComment {
  id: string;
  workspaceId: string;
  docId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt?: unknown;
}

export interface WorkflowStep {
  order: number;
  name: string;
  assigneeRole: UserRole;
  assigneeId?: string;
  slaHours: number;
  requireComment: boolean;
}

export interface WorkflowDefinition {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  description: string;
  docTypeId: string;
  active: boolean;
  steps: WorkflowStep[];
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowHistoryEntry {
  stepName: string;
  actorId: string;
  actorName: string;
  decision: 'iniciado' | 'aprovado' | 'reprovado' | 'devolvido' | 'cancelado';
  comment: string;
  timestamp: string;
}

export interface WorkflowInstance {
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  docId: string;
  docTitle: string;
  docCode: string;
  protocol: string;
  currentStepIndex: number;
  currentStepName: string;
  currentAssigneeRole: UserRole;
  currentAssigneeId?: string;
  stepStartedAt?: unknown;
  slaDueAt?: unknown;
  slaEscalatedAt?: unknown;
  status: WorkflowStatus;
  priority: PriorityLevel;
  slaHours: number;
  history: WorkflowHistoryEntry[];
  requesterId: string;
  requesterName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SignerEntry {
  name: string;
  email: string;
  roleTitle: string;
  signed: boolean;
  signedAt: string;
  signatureHash: string;
}

export interface SignatureRequest {
  id: string;
  workspaceId: string;
  docId: string;
  docTitle: string;
  docCode: string;
  docSha256: string;
  signatureType: SignatureType;
  status: 'pendente' | 'assinado' | 'recusado';
  signers: SignerEntry[];
  certificateSubject: string;
  signedHash: string;
  requesterId: string;
  requesterName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  workspaceId: string;
  entityType: AuditEntityType;
  entityId: string;
  entityTitle: string;
  action: string;
  details: string;
  actorId: string;
  actorName: string;
  createdAt?: unknown;
}

export interface WorkspaceNotification {
  id: string;
  workspaceId: string;
  recipientId: string;
  kind: 'task_assigned' | 'sla_overdue' | 'retention_due' | 'scan_received';
  title: string;
  message: string;
  entityId: string;
  read: boolean;
  createdAt?: unknown;
}

export interface OcrExtractionResult {
  suggestedTitle: string;
  suggestedDocTypeId: string;
  suggestedDocTypeName: string;
  ocrText: string;
  summary: string;
  tags: string[];
  extractedFields: Array<{ key: string; label: string; value: string }>;
}
