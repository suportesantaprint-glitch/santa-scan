import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import blueprint from '../../firebase-blueprint.json' with { type: 'json' };
import type { Actor } from './accounts.ts';
import { safeId } from './accounts.ts';
import type { Database, SqlClient } from './db.ts';
import { fail } from './db.ts';
import { notification } from './jobs.ts';

const entities: Record<string, any> = structuredClone(blueprint.entities);
for (const name of ['DocumentRecord', 'DocumentVersion']) entities[name].properties.storagePath = { type: 'string', maxLength: 600 };
entities.DocumentRecord.properties.status.enum.push('expurgo_pendente');
Object.assign(entities.WorkflowInstance.properties, {
  currentAssigneeId: { type: 'string', maxLength: 128 }, stepStartedAt: { type: 'string', format: 'date-time' },
  slaDueAt: { type: ['string', 'null'], format: 'date-time' }, slaEscalatedAt: { type: ['string', 'null'], format: 'date-time' },
});
const ajv = new Ajv({ allErrors: true, strict: false }); addFormats(ajv);
const kinds: Record<string, string> = {
  folders: 'Folder', retentionPolicies: 'RetentionPolicy', docTypes: 'DocumentType', documents: 'DocumentRecord', versions: 'DocumentVersion',
  comments: 'DocumentComment', workflows: 'WorkflowDefinition', workflowInstances: 'WorkflowInstance', signatureRequests: 'SignatureRequest', auditLogs: 'AuditLog',
};
const validators = Object.fromEntries(Object.entries(kinds).map(([kind, name]) => [kind, ajv.compile({ ...entities[name], additionalProperties: false })]));
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const validRoles = ['admin', 'gestor', 'operador', 'auditor'] as const;
const validAccessRoles = (value: unknown): value is string[] => Array.isArray(value) &&
  value.length >= 1 && value.length <= validRoles.length &&
  value.every((v) => validRoles.includes(v)) && new Set(value).size === value.length;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const roleSet = (roles: string[]) => validRoles.filter((role) => roles.includes(role));
const writers = new Set(['admin', 'gestor', 'operador']);
const managers = new Set(['admin', 'gestor']);
export function recordPath(path: unknown, actor: Actor, isCollection = false) {
  if (typeof path !== 'string') fail(400, 'Caminho inválido.');
  const parts = (path as string).split('/');
  if (!parts.every((p) => idPattern.test(p)) || parts[0] !== 'workspaces' || parts[1] !== actor.workspaceId) fail(403, 'Empresa não autorizada.');
  const expected = isCollection ? [3, 5] : [4, 6];
  if (!expected.includes(parts.length) || ![...Object.keys(kinds), 'members', 'notifications'].includes(parts[2])) fail(400, 'Coleção inválida.');
  if (['versions', 'comments'].includes(parts[2]) || (parts.length > 4 && (parts[2] !== 'documents' || !['versions', 'comments'].includes(parts[4])))) fail(400, 'Subcoleção inválida.');
  const kind = parts.length > 4 ? parts[4] : parts[2];
  return { path, parts, kind, collection: parts.slice(0, -1).join('/'), id: parts.at(-1)! };
}
export function resolveTimes(input: unknown, now: string): any {
  if (Array.isArray(input)) return input.map((v) => resolveTimes(v, now));
  if (input && typeof input === 'object') {
    if (Object.keys(input).length === 1 && (input as any).__santaServerTime === true) return now;
    const result = Object.create(null);
    for (const [key, value] of Object.entries(input)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) fail(400, 'Campo inválido.');
      result[key] = resolveTimes(value, now);
    }
    return result;
  }
  return input;
}
// Both expressions are internal SQL fragments and all values are bound parameters.
// Match the GED policy: administrators have access to every existing folder; for
// other roles require the folder and, if present, its single root parent. Missing,
// malformed, cyclic and deeper parent chains deny access rather than bypassing ACL.
export function folderAccessSql(workspaceExpr: string, folderIdExpr: string, roleParam: string): string {
  const validAcl = (alias: string) => `(jsonb_typeof(${alias}.data->'accessRoles')='array' AND
    (${alias}.data->'accessRoles') <@ '["admin","gestor","operador","auditor"]'::jsonb AND
    (${alias}.data->'accessRoles') ? ${roleParam}::text)`;
  return `EXISTS (
    SELECT 1 FROM santa_records acl_folder
    WHERE acl_folder.workspace_id=${workspaceExpr}
      AND acl_folder.kind='folders'
      AND acl_folder.path='workspaces/' || ${workspaceExpr} || '/folders/' || (${folderIdExpr})
      AND acl_folder.data->>'workspaceId'=${workspaceExpr}
      AND (${roleParam}::text='admin' OR (${validAcl('acl_folder')} AND (
        acl_folder.data->>'parentId'='' OR (acl_folder.data->>'parentId' ~ '^[a-zA-Z0-9_-]{1,128}$' AND EXISTS (
          SELECT 1 FROM santa_records acl_parent
          WHERE acl_parent.workspace_id=acl_folder.workspace_id
            AND acl_parent.kind='folders'
            AND acl_parent.path='workspaces/' || acl_folder.workspace_id || '/folders/' || (acl_folder.data->>'parentId')
            AND acl_parent.path<>acl_folder.path AND acl_parent.data->>'workspaceId'=acl_folder.workspace_id
            AND acl_parent.data->>'parentId'='' AND ${validAcl('acl_parent')}
        ))
      )))
  )`;
}
export function documentAccessSql(workspaceExpr: string, docIdExpr: string, roleParam: string): string {
  return `EXISTS (
    SELECT 1 FROM santa_records acl_doc
    WHERE acl_doc.workspace_id=${workspaceExpr}
      AND acl_doc.kind='documents'
      AND acl_doc.path='workspaces/' || ${workspaceExpr} || '/documents/' || (${docIdExpr})
      AND acl_doc.data->>'workspaceId'=${workspaceExpr}
      AND ${folderAccessSql('acl_doc.workspace_id', "acl_doc.data->>'folderId'", roleParam)}
  )`;
}
function scopedAccessSql(kind: string, role: string, recipient?: string) {
  const doc = (docId: string) => documentAccessSql('r.workspace_id', docId, role);
  switch (kind) {
    case 'folders': return folderAccessSql('r.workspace_id', 'r.record_id', role);
    case 'documents': return folderAccessSql('r.workspace_id', "r.data->>'folderId'", role);
    case 'versions':
    case 'comments': return `r.data->>'docId'=split_part(r.path,'/',4) AND ${doc("split_part(r.path,'/',4)")}`;
    case 'workflowInstances':
    case 'signatureRequests': return doc("r.data->>'docId'");
    case 'auditLogs': return `${role}::text='admin'`;
    case 'notifications':
      return `r.data->>'recipientId'=${recipient} AND (
        (r.data->>'kind' IN ('retention_due','scan_received') AND ${doc("r.data->>'entityId'")}) OR
        (r.data->>'kind' IN ('task_assigned','sla_overdue') AND EXISTS (
          SELECT 1 FROM santa_records acl_workflow
          WHERE acl_workflow.workspace_id=r.workspace_id AND acl_workflow.kind='workflowInstances'
          AND acl_workflow.path='workspaces/' || r.workspace_id || '/workflowInstances/' || (r.data->>'entityId')
          AND ${documentAccessSql('acl_workflow.workspace_id', "acl_workflow.data->>'docId'", role)}
        ))
      )`;
    default: return null;
  }
}
async function rawRecord(client: SqlClient, actor: Actor, path: string) {
  const { rows } = await client.query('SELECT data FROM santa_records WHERE path=$1 AND workspace_id=$2', [path, actor.workspaceId]);
  return rows[0]?.data;
}
export async function requireFolderAccess(client: SqlClient, actor: Actor, folderId: string) {
  if (typeof folderId !== 'string' || !idPattern.test(folderId)) fail(400, 'Pasta inválida.');
  const path = `workspaces/${actor.workspaceId}/folders/${folderId}`;
  const { rows } = await client.query(`SELECT r.data FROM santa_records r WHERE r.path=$1 AND r.workspace_id=$2 AND ${folderAccessSql('r.workspace_id', 'r.record_id', '$3')}`, [path, actor.workspaceId, actor.role]);
  if (!rows[0]) {
    if (!await rawRecord(client, actor, path)) fail(404, 'Pasta não encontrada.');
    fail(403, 'Pasta não autorizada.');
  }
  return rows[0].data;
}
export async function requireDocumentAccess(client: SqlClient, actor: Actor, docId: string, allowMissing = false) {
  if (typeof docId !== 'string' || !idPattern.test(docId)) fail(400, 'Documento inválido.');
  const path = `workspaces/${actor.workspaceId}/documents/${docId}`;
  const { rows } = await client.query(`SELECT r.data FROM santa_records r WHERE r.path=$1 AND r.workspace_id=$2 AND r.kind='documents'
    AND ${folderAccessSql('r.workspace_id', "r.data->>'folderId'", '$3')}`, [path, actor.workspaceId, actor.role]);
  if (!rows[0]) {
    if (await rawRecord(client, actor, path)) fail(403, 'Pasta não autorizada.');
    if (allowMissing) return undefined;
    fail(404, 'Documento não encontrado.');
  }
  return rows[0].data;
}
export async function isExpunged(client: SqlClient, actor: Actor, docId: string) {
  const { rows } = await client.query(`SELECT 1 FROM santa_records WHERE workspace_id=$1 AND kind='auditLogs'
    AND data->>'action'='EXPURGO_APROVADO_E_EXECUTADO' AND data->>'entityId'=$2 LIMIT 1`, [actor.workspaceId, docId]);
  return Boolean(rows[0]);
}
async function recordAudit(client: SqlClient, actor: Actor, entityType: string, entityId: string, entityTitle: string, action: string, details = '') {
  const id = `aud_${safeId()}`, collection = `workspaces/${actor.workspaceId}/auditLogs`;
  const data = { workspaceId: actor.workspaceId, entityType, entityId, entityTitle: String(entityTitle || entityId).slice(0, 200), action, details: details.slice(0, 500), actorId: actor.uid, actorName: actor.displayName, createdAt: new Date().toISOString() };
  await client.query('INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES($1,$2,$3,$4,$5,$6)', [`${collection}/${id}`, actor.workspaceId, collection, id, 'auditLogs', JSON.stringify(data)]);
}
export async function updateFolderAccess(db: Database, actor: Actor, folderId: string, accessRoles: unknown, expectedRoles: unknown) {
  if (actor.role !== 'admin') fail(403, 'Somente administradores podem alterar permissões.');
  if (!idPattern.test(folderId) || !validAccessRoles(accessRoles) || !accessRoles.includes('admin') || !validAccessRoles(expectedRoles)) fail(400, 'Permissões inválidas; o acesso administrativo deve permanecer.');
  return db.transaction(async (client) => {
    await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [actor.workspaceId]);
    const { rows } = await client.query('SELECT role,active,display_name FROM santa_users WHERE id=$1 AND company_id=$2', [actor.uid, actor.workspaceId]);
    if (!rows[0]?.active || rows[0].role !== 'admin') fail(403, 'Somente administradores podem alterar permissões.');
    actor = { ...actor, displayName: rows[0].display_name };
    const folder = await requireFolderAccess(client, actor, folderId);
    if (!validAccessRoles(folder.accessRoles) || !same(roleSet(folder.accessRoles), roleSet(expectedRoles as string[]))) fail(409, 'Permissões alteradas por outro administrador. Atualize a lista.');
    const nextRoles = roleSet(accessRoles as string[]);
    if (!same(roleSet(folder.accessRoles), nextRoles)) {
      const data = { ...folder, accessRoles: nextRoles, updatedAt: new Date().toISOString() };
      await client.query('UPDATE santa_records SET data=$1,updated_at=now() WHERE path=$2 AND workspace_id=$3', [JSON.stringify(data), `workspaces/${actor.workspaceId}/folders/${folderId}`, actor.workspaceId]);
      await recordAudit(client, actor, 'pasta', folderId, folder.name, 'PERMISSOES_PASTA_ALTERADAS', `${folder.accessRoles.join(', ')} -> ${nextRoles.join(', ')}`);
    }
    return nextRoles;
  });
}
export async function getRecord(client: SqlClient, actor: Actor, path: string) {
  if (path === `users/${actor.uid}`) {
    return { displayName: actor.displayName, role: actor.role, department: actor.department, activeWorkspaceId: actor.workspaceId };
  }
  if (path === `workspaces/${actor.workspaceId}`) {
    const { rows } = await client.query('SELECT * FROM santa_companies WHERE id=$1', [actor.workspaceId]);
    const c = rows[0]; return c && { name: c.name, cnpj: c.cnpj, plan: 'Enterprise', ownerId: c.owner_id, createdAt: new Date(c.created_at).toISOString() };
  }
  const target = recordPath(path, actor);
  if (target.kind === 'members') {
    const { rows } = await client.query('SELECT id,username,display_name,role,department,active,created_at FROM santa_users WHERE company_id=$1 AND id=$2', [actor.workspaceId, target.id]);
    const u = rows[0]; return u && memberRecord(actor, u);
  }
  const values = [path, actor.workspaceId];
  const access = scopedAccessSql(target.kind, '$3', '$4');
  if (access) {
    values.push(actor.role);
    if (target.kind === 'notifications') values.push(actor.uid);
  }
  const { rows } = await client.query(`SELECT r.data FROM santa_records r WHERE r.path=$1 AND r.workspace_id=$2${access ? ' AND ' + access : ''}`, values);
  if (!rows[0] && target.kind !== 'notifications' && access && await rawRecord(client, actor, path)) fail(403, 'Registro não autorizado.');
  return rows[0]?.data;
}
function memberRecord(actor: Actor, u: any) {
  return { workspaceId: actor.workspaceId, userId: u.id, username: u.username, displayName: u.display_name, role: u.role, department: u.department, status: u.active ? 'ativo' : 'suspenso', createdAt: new Date(u.created_at).toISOString() };
}
export async function queryRecords(db: Database, actor: Actor, request: any) {
  const target = recordPath(request.path, actor, true);
  const count = Math.min(200, Math.max(1, Math.floor(Number(request.limit)) || 100));
  if (target.kind === 'members') {
    const { rows } = await db.query('SELECT * FROM santa_users WHERE company_id=$1 ORDER BY display_name LIMIT $2', [actor.workspaceId, count]);
    return rows.map((u) => ({ id: u.id, data: memberRecord(actor, u) }));
  }
  const values: any[] = [actor.workspaceId, request.path];
  const clauses = ['r.workspace_id=$1', 'r.collection_path=$2'];
  const filters = Array.isArray(request.filters) ? request.filters.slice(0, 10) : [];
  for (const filter of filters) {
    if (filter.op !== '==' || !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(filter.field)) fail(400, 'Filtro inválido.');
    values.push(filter.field, String(filter.value)); clauses.push(`r.data->>$${values.length - 1}=$${values.length}`);
  }
  const roleParam = `$${values.length + 1}`;
  const access = scopedAccessSql(target.kind, roleParam, `$${values.length + 2}`);
  if (access) {
    values.push(actor.role);
    if (target.kind === 'notifications') values.push(actor.uid);
    clauses.push(access);
  }
  values.push(count);
  const result = await db.query(`SELECT r.record_id AS id,r.data FROM santa_records r WHERE ${clauses.join(' AND ')} ORDER BY r.updated_at DESC,r.path LIMIT $${values.length}`, values);
  return result.rows;
}
export async function commitRecords(db: Database, actor: Actor, operations: any[]) {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 100) fail(400, 'Lote inválido.');
  await db.transaction(async (client) => {
    // Serializes edits within one company, including concurrent checkout and RBAC changes.
    await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [actor.workspaceId]);
    const fresh = await client.query('SELECT role,active,display_name FROM santa_users WHERE id=$1 AND company_id=$2', [actor.uid, actor.workspaceId]);
    if (!fresh.rows[0]?.active) fail(403, 'Conta suspensa.');
    actor = { ...actor, role: fresh.rows[0].role, displayName: fresh.rows[0].display_name };
    const now = new Date().toISOString();
    for (const operation of operations) {
      if (!operation || typeof operation !== 'object') fail(400, 'Operação inválida.');
      const path = operation.path, patch = resolveTimes(operation.data || {}, now);
      if (path === `workspaces/${actor.workspaceId}`) {
        if (actor.role !== 'admin' || operation.type !== 'update' || Object.keys(patch).some((k) => !['name', 'cnpj', 'plan', 'updatedAt'].includes(k)) || patch.cnpj !== actor.cnpj || typeof patch.name !== 'string' || !patch.name.trim()) fail(403, 'Alteração da empresa não autorizada.');
        await client.query('UPDATE santa_companies SET name=$1 WHERE id=$2', [patch.name.slice(0, 120), actor.workspaceId]);
        await recordAudit(client, actor, 'workspace', actor.workspaceId, patch.name, 'CONFIGURACAO_ATUALIZADA');
        continue;
      }
      const target = recordPath(path, actor);
      if (target.kind === 'members') {
        if (actor.role !== 'admin' || operation.type !== 'update' || target.id === actor.uid ||
            !['admin', 'gestor', 'operador', 'auditor'].includes(patch.role) || !['ativo', 'suspenso'].includes(patch.status) ||
            typeof patch.displayName !== 'string' || typeof patch.department !== 'string' ||
            Object.keys(patch).some((k) => !['displayName', 'role', 'department', 'status', 'updatedAt'].includes(k))) fail(403, 'Alteração de acesso não autorizada.');
        const result = await client.query('UPDATE santa_users SET display_name=$1,role=$2,department=$3,active=$4 WHERE id=$5 AND company_id=$6 RETURNING id', [patch.displayName.slice(0, 120), patch.role, patch.department.slice(0, 80), patch.status === 'ativo', target.id, actor.workspaceId]);
        if (!result.rows[0]) fail(404, 'Usuário não encontrado.');
        if (patch.status === 'suspenso') await client.query('DELETE FROM santa_sessions WHERE user_id=$1', [target.id]);
        await recordAudit(client, actor, 'membro', target.id, patch.displayName, 'PERMISSAO_RBAC_ALTERADA', `Perfil: ${patch.role}; status: ${patch.status}`);
        continue;
      }
      // Older clients submitted a separate audit write after each operation.
      // Accept valid legacy creates as no-ops: only server mutations below generate
      // real immutable events; clients cannot create arbitrary compliance history.
      if (target.kind === 'auditLogs') {
        if (operation.type !== 'set' || await rawRecord(client, actor, path) ||
            patch.workspaceId !== actor.workspaceId || patch.actorId !== actor.uid || patch.createdAt !== now ||
            !validators.auditLogs(patch)) fail(403, 'Auditoria é gerada pelo servidor.');
        continue;
      }
      const old = await getRecord(client, actor, path);
      if (target.kind === 'notifications') {
        if (!old || old.recipientId !== actor.uid || operation.type !== 'update' || Object.keys(patch).some((k) => k !== 'read') || patch.read !== true) fail(403, 'Notificação não autorizada.');
        await client.query("UPDATE santa_records SET data=jsonb_set(data,'{read}','true'::jsonb) WHERE path=$1 AND workspace_id=$2", [path, actor.workspaceId]); continue;
      }
      if (operation.type === 'delete') {
        if (target.kind !== 'comments' || !old || (actor.role !== 'admin' && old.authorId !== actor.uid)) fail(403, 'Exclusão não autorizada.');
        await requireDocumentAccess(client, actor, target.parts[3]);
        await client.query('DELETE FROM santa_records WHERE path=$1 AND workspace_id=$2', [path, actor.workspaceId]);
        await recordAudit(client, actor, 'documento', target.parts[3], target.parts[3], 'ANOTACAO_EXCLUIDA');
        continue;
      }
      if (!['set', 'update'].includes(operation.type) || !validators[target.kind]) fail(400, 'Operação inválida.');
      if (operation.type === 'update' && !old) fail(404, 'Registro não encontrado.');
      const data = operation.type === 'update' ? { ...old, ...patch } : patch;
      if (data.workspaceId !== actor.workspaceId || !validators[target.kind](data)) fail(400, `Dados inválidos para ${target.kind}.`);
      if (!writers.has(actor.role) && target.kind !== 'comments') fail(403, 'Perfil somente leitura.');
      if (old) {
        if (['versions', 'comments'].includes(target.kind)) fail(403, 'Registro imutável.');
        if (data.createdAt !== old.createdAt || data.ownerId !== old.ownerId || data.requesterId !== old.requesterId || data.updatedAt !== now) fail(400, 'Identidade e datas são imutáveis.');
        if (['retentionPolicies', 'docTypes', 'workflows'].includes(target.kind) && !managers.has(actor.role)) fail(403, 'Somente administração ou gestão pode alterar a configuração existente.');
        if (target.kind === 'folders' && (actor.role !== 'admin' || !same(old.accessRoles, data.accessRoles) || old.parentId !== data.parentId)) fail(403, 'Permissões de pasta exigem atualização administrativa específica.');
        if (target.kind === 'documents') {
          if (data.folderId !== old.folderId && actor.role !== 'admin') fail(403, 'Somente administradores podem mover documentos.');
          if (data.retentionUntil !== old.retentionUntil && !managers.has(actor.role)) fail(403, 'Somente administração ou gestão pode alterar o prazo de guarda.');
          if (!managers.has(actor.role) && (data.signatureStatus !== old.signatureStatus || (data.status === 'assinado' && data.status !== old.status))) {
            const status = data.signatureStatus === 'assinado' ? 'assinado' : data.signatureStatus === 'pendente' && data.status !== 'assinado' ? 'pendente' : '';
            const signed = status && await client.query("SELECT 1 FROM santa_records WHERE workspace_id=$1 AND kind='signatureRequests' AND data->>'docId'=$2 AND data->>'docSha256'=$3 AND data->>'status'=$4 LIMIT 1", [actor.workspaceId, target.id, data.sha256, status]);
            if (!signed || !signed.rows[0]) fail(403, 'Estado de assinatura sem solicitação correspondente.');
          }
          if (!managers.has(actor.role) && data.status === 'aprovado' && old.status !== 'aprovado') {
            const wf = await client.query("SELECT 1 FROM santa_records WHERE workspace_id=$1 AND kind='workflowInstances' AND data->>'docId'=$2 AND data->>'status'='aprovado' LIMIT 1", [actor.workspaceId, target.id]);
            if (!wf.rows[0]) fail(403, 'Aprovação exige processo concluído.');
          }
          if (data.storagePath !== old.storagePath && data.version !== old.version + 1) fail(409, 'Novo arquivo exige nova versão.');
          if (old.status === 'expurgo') fail(409, 'Documento expurgado.');
          if (old.checkedOutBy && old.checkedOutBy !== actor.uid && !managers.has(actor.role)) fail(409, 'Documento reservado por outro usuário.');
          if (data.checkedOutBy && data.checkedOutBy !== actor.uid && data.checkedOutBy !== old.checkedOutBy) fail(403, 'Bloqueio inválido.');
          if (data.version < old.version || data.version > old.version + 1) fail(409, 'Versão inválida.');
        }
        if (target.kind === 'workflowInstances') {
          if (['aprovado', 'reprovado', 'cancelado'].includes(old.status) && actor.role !== 'admin') fail(409, 'Fluxo concluído.');
          if (actor.role !== 'admin' && old.currentAssigneeId && old.currentAssigneeId !== actor.uid) fail(403, 'Etapa atribuída a outro usuário.');
          if (actor.role !== 'admin' && !old.currentAssigneeId && old.currentAssigneeRole !== actor.role) fail(403, 'Perfil não autorizado para esta etapa.');
        }
        if (target.kind === 'signatureRequests' && (data.docId !== old.docId || data.docSha256 !== old.docSha256 || (actor.role !== 'admin' && ['assinado', 'recusado'].includes(old.status)))) fail(403, 'Solicitação de assinatura imutável.');
      } else {
        const creator = data.ownerId || data.authorId || data.requesterId || data.actorId;
        if (creator !== actor.uid || data.createdAt !== now || ('updatedAt' in data && data.updatedAt !== now)) fail(400, 'Criador ou data inválidos.');
      }
      if (target.kind === 'folders') {
        if (!validAccessRoles(data.accessRoles) || !data.accessRoles.includes('admin')) fail(400, 'Perfis da pasta inválidos; mantenha o administrador.');
        if (data.parentId !== '') {
          if (data.parentId === target.id) fail(400, 'Pasta pai inválida.');
          const parent = await requireFolderAccess(client, actor, data.parentId);
          if (parent.parentId !== '') fail(400, 'Somente um nível de subpastas é permitido.');
        }
      }
      if (data.storagePath) {
        if (!['documents', 'versions'].includes(target.kind)) fail(400, 'Binário inválido.');
        const file = await client.query('SELECT * FROM santa_files WHERE path=$1 AND workspace_id=$2 FOR SHARE', [data.storagePath, actor.workspaceId]);
        const uploaded = file.rows[0];
        const version = target.kind === 'versions' ? data.versionNumber : data.version;
        const sharedRevision = target.kind === 'documents'
          ? old?.storagePath === data.storagePath
          : uploaded && uploaded.version <= version;
        if (!uploaded || uploaded.doc_id !== (target.kind === 'versions' ? target.parts[3] : target.id) ||
            uploaded.sha256 !== data.sha256 || Number(uploaded.file_size) !== data.fileSize ||
            (!sharedRevision && uploaded.version !== version) ||
            (target.kind === 'documents' && !sharedRevision && uploaded.owner_id !== actor.uid)) fail(400, 'Binário não corresponde ao documento.');
      }
      if (target.kind === 'documents') {
        await requireFolderAccess(client, actor, data.folderId);
        if (!old && (data.version !== 1 || await isExpunged(client, actor, target.id))) fail(409, 'Documento expurgado ou versão inicial inválida.');
        if (data.status === 'expurgo') fail(403, 'Expurgo definitivo exige aprovação específica.');
      }
      if (['workflowInstances', 'signatureRequests'].includes(target.kind)) {
        await requireDocumentAccess(client, actor, data.docId);
      }
      if (target.kind === 'workflowInstances') {
        const workflow = await getRecord(client, actor, `workspaces/${actor.workspaceId}/workflows/${data.workflowId}`);
        const step = workflow?.steps?.[data.currentStepIndex];
        if (!step || (old && (data.workflowId !== old.workflowId || data.docId !== old.docId || data.currentStepIndex > old.currentStepIndex + 1))) fail(400, 'Etapa ou fluxo inválidos.');
        if (!old && (data.currentStepIndex !== 0 || data.status !== 'em_andamento' || data.history.length !== 0)) fail(400, 'O processo deve começar na primeira etapa.');
        if (old && actor.role !== 'admin') {
          const entry = data.history.at(-1), previousHistory = old.history.slice(-29);
          if (!entry || entry.actorId !== actor.uid || !same(data.history.slice(0, -1), previousHistory)) fail(400, 'Histórico de tramitação inválido.');
          const nextStep = old.currentStepIndex + 1;
          const approved = entry.decision === 'aprovado' && (nextStep < workflow.steps.length
            ? data.currentStepIndex === nextStep && data.status === 'em_andamento'
            : data.currentStepIndex === old.currentStepIndex && data.status === 'aprovado');
          const rejected = entry.decision === 'reprovado' && data.currentStepIndex === old.currentStepIndex && data.status === 'reprovado';
          const returned = entry.decision === 'devolvido' && data.currentStepIndex === 0 && data.status === 'devolvido';
          if (!approved && !rejected && !returned) fail(400, 'Transição de fluxo inválida.');
          const activeStep = workflow.steps[old.currentStepIndex];
          if (activeStep?.requireComment && (typeof entry.comment !== 'string' || !entry.comment.trim())) fail(400, 'Comentário obrigatório nesta etapa.');
          data.history = [...previousHistory, { stepName: old.currentStepName, actorId: actor.uid, actorName: actor.displayName,
            decision: entry.decision, comment: typeof entry.comment === 'string' ? entry.comment.slice(0, 300) : '', timestamp: now }];
        }
        const changed = !old || old.currentStepIndex !== data.currentStepIndex || old.status !== data.status;
        data.currentAssigneeRole = step.assigneeRole;
        data.currentAssigneeId = step.assigneeId || '';
        data.currentStepName = step.name;
        data.slaHours = Math.max(1, Math.min(720, Number(step.slaHours) || 24));
        if (changed) {
          data.stepStartedAt = now;
          data.slaDueAt = data.status === 'em_andamento' ? new Date(Date.parse(now) + data.slaHours * 3600000).toISOString() : null;
          data.slaEscalatedAt = null;
          if (data.status === 'em_andamento') {
            const assigned = await client.query(`SELECT id FROM santa_users WHERE company_id=$1 AND active=true AND ${data.currentAssigneeId ? 'id' : 'role'}=$2 ORDER BY id LIMIT 1`, [actor.workspaceId, data.currentAssigneeId || data.currentAssigneeRole]);
            if (assigned.rows[0]) await notification(client, actor.workspaceId, `assigned_${target.id}_${data.currentStepIndex}`, assigned.rows[0].id, 'task_assigned', `Nova tarefa: ${data.workflowName}`, target.id);
          }
        }
      }
      if (target.kind === 'versions' || target.kind === 'comments') {
        const parent = await getRecord(client, actor, target.parts.slice(0, 4).join('/'));
        if (!parent || data.docId !== target.parts[3] || (target.kind === 'versions' &&
            (parent.version !== data.versionNumber || parent.sha256 !== data.sha256 || (parent.storagePath || '') !== (data.storagePath || '')))) fail(400, 'Documento ou versão inválidos.');
        if (target.kind === 'versions') {
          const { rows } = await client.query("SELECT 1 FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 AND data->>'versionNumber'=$3 LIMIT 1", [actor.workspaceId, target.collection, String(data.versionNumber)]);
          if (rows[0]) fail(409, 'Versão já registrada.');
        }
      }
      await client.query(`INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data,updated_at) VALUES($1,$2,$3,$4,$5,$6,now())
        ON CONFLICT(path) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`, [path, actor.workspaceId, target.collection, target.id, target.kind, JSON.stringify(data)]);
      const entityTypes: Record<string, string> = { folders: 'pasta', retentionPolicies: 'temporalidade', docTypes: 'documento', documents: 'documento',
        versions: 'documento', comments: 'documento', workflows: 'fluxo', workflowInstances: 'fluxo', signatureRequests: 'assinatura' };
      const action = target.kind === 'documents'
        ? (!old ? 'DOCUMENTO_PUBLICADO' : data.version !== old.version ? 'CHECKIN_NOVA_VERSAO' : 'DOCUMENTO_ATUALIZADO')
        : ({ folders: 'PASTA', retentionPolicies: 'TEMPORALIDADE', docTypes: 'TIPO_DOCUMENTAL', versions: 'VERSAO', comments: 'ANOTACAO',
          workflows: 'FLUXO_BPM', workflowInstances: 'PROCESSO', signatureRequests: 'SOLICITACAO_ASSINATURA' }[target.kind] || target.kind.toUpperCase()) + (old ? '_ATUALIZADO' : '_CRIADO');
      await recordAudit(client, actor, entityTypes[target.kind], ['versions', 'comments'].includes(target.kind) ? target.parts[3] : target.id,
        data.title || data.name || data.docTitle || data.fileName || target.id, action);
    }
  });
}
