import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import blueprint from '../../firebase-blueprint.json' with { type: 'json' };
import type { Actor } from './accounts.ts';
import { audit, safeId } from './accounts.ts';
import type { Database, SqlClient } from './db.ts';
import { fail } from './db.ts';
import { notification } from './jobs.ts';

const entities: Record<string, any> = structuredClone(blueprint.entities);
for (const name of ['DocumentRecord', 'DocumentVersion']) entities[name].properties.storagePath = { type: 'string', maxLength: 600 };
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
const writers = new Set(['admin', 'gestor', 'operador']);
const managers = new Set(['admin', 'gestor']);
export function recordPath(path: unknown, actor: Actor, isCollection = false) {
  if (typeof path !== 'string') fail(400, 'Caminho inválido.');
  const parts = (path as string).split('/');
  if (!parts.every((p) => idPattern.test(p)) || parts[0] !== 'workspaces' || parts[1] !== actor.workspaceId) fail(403, 'Empresa não autorizada.');
  const expected = isCollection ? [3, 5] : [4, 6];
  if (!expected.includes(parts.length) || ![...Object.keys(kinds), 'members', 'notifications'].includes(parts[2])) fail(400, 'Coleção inválida.');
  if (parts.length > 4 && (parts[2] !== 'documents' || !['versions', 'comments'].includes(parts[4]))) fail(400, 'Subcoleção inválida.');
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
  const { rows } = await client.query('SELECT data FROM santa_records WHERE path=$1 AND workspace_id=$2', [path, actor.workspaceId]);
  if (target.kind === 'notifications' && rows[0]?.data.recipientId !== actor.uid) return undefined;
  return rows[0]?.data;
}
function memberRecord(actor: Actor, u: any) {
  return { workspaceId: actor.workspaceId, userId: u.id, username: u.username, displayName: u.display_name, role: u.role, department: u.department, status: u.active ? 'ativo' : 'suspenso', createdAt: new Date(u.created_at).toISOString() };
}
export async function queryRecords(db: Database, actor: Actor, request: any) {
  const target = recordPath(request.path, actor, true);
  const count = Math.min(200, Math.max(1, Number(request.limit) || 100));
  if (target.kind === 'members') {
    const { rows } = await db.query('SELECT * FROM santa_users WHERE company_id=$1 ORDER BY display_name LIMIT $2', [actor.workspaceId, count]);
    return rows.map((u) => ({ id: u.id, data: memberRecord(actor, u) }));
  }
  const values: any[] = [actor.workspaceId, request.path];
  const clauses = ['workspace_id=$1', 'collection_path=$2'];
  const filters = Array.isArray(request.filters) ? request.filters.slice(0, 10) : [];
  for (const filter of filters) {
    if (filter.op !== '==' || !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(filter.field)) fail(400, 'Filtro inválido.');
    values.push(filter.field, String(filter.value)); clauses.push(`data->>$${values.length - 1}=$${values.length}`);
  }
  if (target.kind === 'notifications') { values.push(actor.uid); clauses.push(`data->>'recipientId'=$${values.length}`); }
  values.push(count);
  const result = await db.query(`SELECT record_id AS id,data FROM santa_records WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC,path LIMIT $${values.length}`, values);
  return result.rows;
}
export async function commitRecords(db: Database, actor: Actor, operations: any[]) {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 100) fail(400, 'Lote inválido.');
  await db.transaction(async (client) => {
    // Serializes edits within one company, including concurrent checkout and RBAC changes.
    await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE', [actor.workspaceId]);
    const fresh = await client.query('SELECT role,active FROM santa_users WHERE id=$1', [actor.uid]);
    if (!fresh.rows[0]?.active) fail(403, 'Conta suspensa.');
    actor = { ...actor, role: fresh.rows[0].role };
    const now = new Date().toISOString();
    for (const operation of operations) {
      const path = operation.path, patch = resolveTimes(operation.data || {}, now);
      if (path === `workspaces/${actor.workspaceId}`) {
        if (actor.role !== 'admin' || operation.type !== 'update' || Object.keys(patch).some((k) => !['name', 'cnpj', 'plan', 'updatedAt'].includes(k)) || patch.cnpj !== actor.cnpj || typeof patch.name !== 'string' || !patch.name.trim()) fail(403, 'Alteração da empresa não autorizada.');
        await client.query('UPDATE santa_companies SET name=$1 WHERE id=$2', [patch.name.slice(0, 120), actor.workspaceId]); continue;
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
        continue;
      }
      const old = await getRecord(client, actor, path);
      if (target.kind === 'notifications') {
        if (!old || old.recipientId !== actor.uid || operation.type !== 'update' || Object.keys(patch).some((k) => k !== 'read') || patch.read !== true) fail(403, 'Notificação não autorizada.');
        await client.query("UPDATE santa_records SET data=jsonb_set(data,'{read}','true'::jsonb) WHERE path=$1 AND workspace_id=$2", [path, actor.workspaceId]); continue;
      }
      if (operation.type === 'delete') {
        if (target.kind !== 'comments' || (!managers.has(actor.role) && old?.authorId !== actor.uid)) fail(403, 'Exclusão não autorizada.');
        await client.query('DELETE FROM santa_records WHERE path=$1 AND workspace_id=$2', [path, actor.workspaceId]); continue;
      }
      if (!['set', 'update'].includes(operation.type) || !validators[target.kind]) fail(400, 'Operação inválida.');
      if (operation.type === 'update' && !old) fail(404, 'Registro não encontrado.');
      const data = operation.type === 'update' ? { ...old, ...patch } : patch;
      if (data.workspaceId !== actor.workspaceId || !validators[target.kind](data)) fail(400, `Dados inválidos para ${target.kind}.`);
      if (!writers.has(actor.role) && !['auditLogs', 'comments'].includes(target.kind)) fail(403, 'Perfil somente leitura.');
      if (old) {
        if (['auditLogs', 'versions', 'comments'].includes(target.kind)) fail(403, 'Registro imutável.');
        if (data.createdAt !== old.createdAt || data.ownerId !== old.ownerId || data.requesterId !== old.requesterId || data.updatedAt !== now) fail(400, 'Identidade e datas são imutáveis.');
        if (target.kind === 'documents') {
          if (old.status === 'expurgo') fail(409, 'Documento expurgado.');
          if (old.checkedOutBy && old.checkedOutBy !== actor.uid && !managers.has(actor.role)) fail(409, 'Documento reservado por outro usuário.');
          if (data.checkedOutBy && data.checkedOutBy !== actor.uid && data.checkedOutBy !== old.checkedOutBy) fail(403, 'Bloqueio inválido.');
          if (data.version < old.version || data.version > old.version + 1) fail(409, 'Versão inválida.');
        }
        if (target.kind === 'workflowInstances') {
          if (['aprovado', 'reprovado', 'cancelado'].includes(old.status) && actor.role !== 'admin') fail(409, 'Fluxo concluído.');
          if (!managers.has(actor.role) && old.currentAssigneeId && old.currentAssigneeId !== actor.uid) fail(403, 'Etapa atribuída a outro usuário.');
          if (!managers.has(actor.role) && !old.currentAssigneeId && old.currentAssigneeRole !== actor.role) fail(403, 'Perfil não autorizado para esta etapa.');
        }
      } else {
        const creator = data.ownerId || data.authorId || data.requesterId || data.actorId;
        if (creator !== actor.uid || data.createdAt !== now || ('updatedAt' in data && data.updatedAt !== now)) fail(400, 'Criador ou data inválidos.');
      }
      if (data.storagePath) {
        const file = await client.query('SELECT * FROM santa_files WHERE path=$1 AND workspace_id=$2 FOR SHARE', [data.storagePath, actor.workspaceId]);
        if (!file.rows[0] || file.rows[0].doc_id !== (target.kind === 'versions' ? target.parts[3] : target.id) || file.rows[0].sha256 !== data.sha256) fail(400, 'Binário não corresponde ao documento.');
      }
      if (target.kind === 'documents') {
        const folder = await getRecord(client, actor, `workspaces/${actor.workspaceId}/folders/${data.folderId}`);
        if (!folder) fail(400, 'Pasta não encontrada.');
      }
      if (target.kind === 'workflowInstances') {
        const workflow = await getRecord(client, actor, `workspaces/${actor.workspaceId}/workflows/${data.workflowId}`);
        const step = workflow?.steps?.[data.currentStepIndex];
        if (!step || (old && (data.workflowId !== old.workflowId || data.docId !== old.docId || data.currentStepIndex > old.currentStepIndex + 1))) fail(400, 'Etapa ou fluxo inválidos.');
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
        if (!parent || data.docId !== target.parts[3] || (target.kind === 'versions' && (parent.version !== data.versionNumber || parent.sha256 !== data.sha256))) fail(400, 'Documento ou versão inválidos.');
      }
      await client.query(`INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data,updated_at) VALUES($1,$2,$3,$4,$5,$6,now())
        ON CONFLICT(path) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`, [path, actor.workspaceId, target.collection, target.id, target.kind, JSON.stringify(data)]);
    }
  });
}
