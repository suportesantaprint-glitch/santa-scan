import type { Database } from './postgres/db.ts';
import { fail } from './postgres/db.ts';
import { SAFE_ID } from './policy.ts';
import { storageVersion } from './documentVersionPath';

const roles = ['admin', 'gestor', 'operador', 'auditor'];
const validId = (value: unknown): value is string => typeof value === 'string' && SAFE_ID.test(value);
type InventoryRecord = { record_id: string; data: Record<string, unknown> };

/** Bounded, read-only inventory. Only aggregate counts are returned. */
export async function inspectGedAcl(db: Database, workspaceId: string) {
  if (!validId(workspaceId)) fail(400, 'Workspace inválido.');
  return db.transaction(async client => {
    // One read-only snapshot avoids inconsistent counts while concurrent writes proceed.
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: companies } = await client.query(
      'SELECT owner_id FROM santa_companies WHERE id=$1', [workspaceId],
    );
    const company = companies[0];
    if (!company) fail(404, 'Workspace não encontrado.');
    const { rows: owners } = await client.query(
      'SELECT id FROM santa_users WHERE company_id=$1 AND id=$2 AND active=true AND role=$3',
      [workspaceId, company.owner_id, 'admin'],
    );
    const counts = {
      folders: 0, documents: 0, invalidFolders: 0, invalidRoles: 0,
      invalidHierarchy: 0, orphanDocuments: 0, legacyLocalDocuments: 0, invalidDocumentPaths: 0,
      ownerWithoutActiveAdminMembership: owners.length ? 0 : 1,
      folderLimitExceeded: false, documentScanIncomplete: false,
    };
    const { rows } = await client.query(
      'SELECT record_id,data FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 ORDER BY record_id LIMIT 201',
      [workspaceId, `workspaces/${workspaceId}/folders`],
    );
    const folderRows: InventoryRecord[] = rows;
    counts.folders = folderRows.length;
    counts.folderLimitExceeded = folderRows.length > 200;
    const folders = new Map(folderRows.map(folder => [folder.record_id, folder.data]));
    for (const { record_id: id, data } of folderRows) {
      if (!validId(id) || data.workspaceId !== workspaceId) counts.invalidFolders++;
      const acl = data.accessRoles;
      if (!Array.isArray(acl) || !acl.length || acl.length > 4 || new Set(acl).size !== acl.length ||
          acl.some(role => typeof role !== 'string' || !roles.includes(role)) || !acl.includes('admin')) counts.invalidRoles++;
      const parentId = data.parentId === undefined ? '' : data.parentId;
      if (parentId !== '') {
        const parent = validId(parentId) ? folders.get(parentId) : undefined;
        if (!parent || parentId === id || parent.workspaceId !== workspaceId ||
            (parent.parentId !== undefined && parent.parentId !== '')) counts.invalidHierarchy++;
      }
    }
    const { rows: documentRows } = await client.query(
      'SELECT record_id,data FROM santa_records WHERE workspace_id=$1 AND collection_path=$2 ORDER BY record_id LIMIT 5001',
      [workspaceId, `workspaces/${workspaceId}/documents`],
    );
    counts.documentScanIncomplete = documentRows.length > 5000;
    const documents: InventoryRecord[] = documentRows.slice(0, 5000);
    for (const { record_id: id, data } of documents) {
      counts.documents++;
      const folder = validId(data.folderId) ? folders.get(data.folderId) : undefined;
      if (!folder || folder.workspaceId !== workspaceId || data.workspaceId !== workspaceId) counts.orphanDocuments++;
      if (!data.storagePath) counts.legacyLocalDocuments++;
      else if (typeof data.version !== 'number' || storageVersion(workspaceId, id, data.version, data.storagePath) === null) counts.invalidDocumentPaths++;
    }
    const compatible = !(counts.invalidFolders || counts.invalidRoles || counts.invalidHierarchy ||
      counts.orphanDocuments || counts.legacyLocalDocuments || counts.invalidDocumentPaths ||
      counts.ownerWithoutActiveAdminMembership || counts.folderLimitExceeded || counts.documentScanIncomplete);
    return { ...counts, compatible };
  });
}
