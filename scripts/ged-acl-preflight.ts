import 'dotenv/config';
import { applicationDefault, initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { inspectGedAcl } from '../server/gedAclPreflight';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const [project, database, workspaceId] = process.argv.slice(2);
if (!validId(project) || !validId(database) || !validId(workspaceId) || process.argv.length !== 5) {
  console.error('Uso: npx tsx scripts/ged-acl-preflight.ts PROJECT_ID DATABASE_ID WORKSPACE_ID');
  process.exit(2);
}
const app = initializeApp({ projectId: project, credential: applicationDefault() });
try {
  const report = await inspectGedAcl(getFirestore(app, database), workspaceId);
  console.log(JSON.stringify(report, null, 2));
  if (!report.compatible) process.exitCode = 1;
} catch {
  console.error('Pré-verificação indisponível. Nenhuma alteração foi realizada.');
  process.exitCode = 2;
} finally { await deleteApp(app); }
