import 'dotenv/config';
import { postgresDatabase } from '../server/postgres/db';
import { inspectGedAcl } from '../server/gedAclPreflight';
import { SAFE_ID } from '../server/policy';

const [workspaceId] = process.argv.slice(2);
if (!workspaceId || !SAFE_ID.test(workspaceId) || process.argv.length !== 3) {
  console.error('Uso: npm run ged:preflight -- WORKSPACE_ID');
  process.exit(2);
}
const db = postgresDatabase();
try {
  const report = await inspectGedAcl(db, workspaceId);
  console.log(JSON.stringify(report, null, 2));
  if (!report.compatible) process.exitCode = 1;
} catch {
  console.error('Pré-verificação indisponível. Nenhuma alteração foi realizada.');
  process.exitCode = 2;
} finally { await db.close(); }
