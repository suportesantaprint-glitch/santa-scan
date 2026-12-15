import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';

const roles = ['admin', 'gestor', 'operador', 'auditor'];
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

/** Bounded, read-only inventory. Only aggregate counts are returned. */
export async function inspectGedAcl(db: Firestore, workspaceId: string) {
  if (!validId(workspaceId)) throw new Error('Workspace inválido.');
  const root = db.collection('workspaces').doc(workspaceId);
  const workspace = await root.get();
  if (!workspace.exists) throw new Error('Workspace não encontrado.');
  const ownerId = workspace.get('ownerId');
  const owner = validId(ownerId) ? await root.collection('members').doc(ownerId).get() : null;
  const counts = {
    folders: 0, documents: 0, invalidFolders: 0, invalidRoles: 0,
    invalidHierarchy: 0, orphanDocuments: 0, legacyLocalDocuments: 0, invalidDocumentPaths: 0,
    ownerWithoutActiveAdminMembership: owner?.exists && owner.get('status') === 'ativo' && owner.get('role') === 'admin' ? 0 : 1,
    folderLimitExceeded: false, documentScanIncomplete: false,
  };
  const snapshot = await root.collection('folders').limit(201).get();
  counts.folders = snapshot.size;
  counts.folderLimitExceeded = snapshot.size > 200;
  const folders = new Map(snapshot.docs.map(d => [d.id, d]));
  for (const folder of snapshot.docs) {
    if (!validId(folder.id) || folder.get('workspaceId') !== workspaceId) counts.invalidFolders++;
    const acl = folder.get('accessRoles');
    if (!Array.isArray(acl) || !acl.length || acl.length > 4 || new Set(acl).size !== acl.length || acl.some(role => !roles.includes(role))) counts.invalidRoles++;
    const parentId = folder.get('parentId') === undefined ? '' : folder.get('parentId');
    if (parentId !== '') {
      const parent = validId(parentId) ? folders.get(parentId) : undefined;
      if (!parent || parent.id === folder.id || parent.get('workspaceId') !== workspaceId || (parent.get('parentId') !== undefined && parent.get('parentId') !== '')) counts.invalidHierarchy++;
    }
  }
  let cursor: QueryDocumentSnapshot | undefined;
  for (let batch = 0; batch < 20; batch++) {
    let query = root.collection('documents').orderBy('__name__').limit(250);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    for (const doc of page.docs) {
      counts.documents++;
      const folder = folders.get(doc.get('folderId'));
      if (!folder || folder.get('workspaceId') !== workspaceId || doc.get('workspaceId') !== workspaceId) counts.orphanDocuments++;
      const storagePath = doc.get('storagePath');
      if (!storagePath) counts.legacyLocalDocuments++;
      else if (typeof storagePath !== 'string' || !storagePath.startsWith(`workspaces/${workspaceId}/documents/${doc.id}/versions/`)) counts.invalidDocumentPaths++;
    }
    if (page.size < 250) break;
    cursor = page.docs[page.docs.length - 1];
    if (batch === 19) counts.documentScanIncomplete = true;
  }
  const compatible = !(counts.invalidFolders || counts.invalidRoles || counts.invalidHierarchy ||
    counts.orphanDocuments || counts.legacyLocalDocuments || counts.invalidDocumentPaths ||
    counts.ownerWithoutActiveAdminMembership || counts.folderLimitExceeded || counts.documentScanIncomplete);
  return { ...counts, compatible };
}
