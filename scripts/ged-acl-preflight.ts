import 'dotenv/config';
import { applicationDefault, initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';

const roles = ['admin', 'gestor', 'operador', 'auditor'];
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const [project, database, workspaceId] = process.argv.slice(2);
if (!validId(project) || !validId(database) || !validId(workspaceId) || process.argv.length !== 5) {
  console.error('Uso: npx tsx scripts/ged-acl-preflight.ts PROJECT_ID DATABASE_ID WORKSPACE_ID');
  process.exit(2);
}
const app = initializeApp({ projectId: project, credential: applicationDefault() });
try {
  const db = getFirestore(app, database);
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
    const parentId = folder.get('parentId') ?? '';
    if (parentId !== '') {
      const parent = validId(parentId) ? folders.get(parentId) : undefined;
      if (!parent || parent.id === folder.id || parent.get('workspaceId') !== workspaceId || (parent.get('parentId') ?? '') !== '') counts.invalidHierarchy++;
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
  // Only aggregates: do not print document titles, personal data or credentials.
  console.log(JSON.stringify(counts, null, 2));
  if (counts.invalidFolders || counts.invalidRoles || counts.invalidHierarchy || counts.orphanDocuments ||
      counts.legacyLocalDocuments || counts.invalidDocumentPaths || counts.ownerWithoutActiveAdminMembership ||
      counts.folderLimitExceeded || counts.documentScanIncomplete) process.exitCode = 1;
} catch (err) {
  console.error('Pré-verificação indisponível. Nenhuma alteração foi realizada.');
  process.exitCode = 2;
} finally { await deleteApp(app); }
