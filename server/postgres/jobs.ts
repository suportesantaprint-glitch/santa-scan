import type { Database, SqlClient } from './db.ts';
import { deleteQueuedFiles } from './files.ts';
import { safeId } from './accounts.ts';

export async function notification(client: SqlClient, workspaceId: string, id: string, recipientId: string, kind: string, title: string, entityId: string) {
  const prefix = `workspaces/${workspaceId}/notifications`;
  const data = { workspaceId, recipientId, kind, title, message: title, entityId, read: false, createdAt: new Date().toISOString() };
  await client.query('INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(path) DO NOTHING',
    [`${prefix}/${id}`, workspaceId, prefix, id, 'notifications', JSON.stringify(data)]);
}
export async function maintain(db: Database) {
  const companies = await db.query('SELECT id FROM santa_companies');
  for (const company of companies.rows) await db.transaction(async (client) => {
    const lock = await client.query('SELECT id FROM santa_companies WHERE id=$1 FOR UPDATE SKIP LOCKED', [company.id]);
    if (!lock.rows[0]) return;
    const clock = new Date(), now = clock.toISOString();
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.SANTA_SCAN_TIMEZONE || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(clock);
    const due = await client.query(`SELECT path,record_id,data FROM santa_records WHERE workspace_id=$1 AND kind='workflowInstances'
      AND data->>'status'='em_andamento' AND data->>'slaDueAt'<$2 AND data->>'slaDueAt' IS NOT NULL AND coalesce(data->>'slaEscalatedAt','')='' LIMIT 100`, [company.id, now]);
    const admins = await client.query("SELECT id FROM santa_users WHERE company_id=$1 AND role='admin' AND active=true", [company.id]);
    for (const record of due.rows) {
      for (const admin of admins.rows) await notification(client, company.id, `sla_${record.record_id}_${record.data.currentStepIndex}_${admin.id}`, admin.id, 'sla_overdue', `Prazo vencido: ${record.data.workflowName}`, record.record_id);
      await client.query("UPDATE santa_records SET data=jsonb_set(data,'{slaEscalatedAt}',to_jsonb($1::text)),updated_at=now() WHERE path=$2", [now, record.path]);
    }
    const retention = await client.query(`SELECT path,record_id,data FROM santa_records WHERE workspace_id=$1 AND kind='documents'
      AND data->>'retentionUntil' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND data->>'retentionUntil'<=$2 AND data->>'status' NOT IN ('expurgo','expurgo_pendente') LIMIT 100`, [company.id, localDate]);
    for (const record of retention.rows) {
      const data = { ...record.data, status: 'expurgo_pendente', updatedAt: now };
      await client.query('UPDATE santa_records SET data=$1,updated_at=now() WHERE path=$2', [JSON.stringify(data), record.path]);
      for (const admin of admins.rows) await notification(client, company.id, `ret_${record.record_id}_${admin.id}`, admin.id, 'retention_due', `Revisar temporalidade: ${record.data.title}`, record.record_id);
    }
  });
  await db.query('DELETE FROM santa_sessions WHERE expires_at<now()');
  await db.query('DELETE FROM santa_login_limits WHERE expires_at<now()');
  await db.query('DELETE FROM santa_uploads WHERE expires_at<now()');
  await db.query('DELETE FROM santa_capture_sessions WHERE expires_at<now()');
  await db.query('DELETE FROM santa_panel_uploads WHERE expires_at<now()');
  await deleteQueuedFiles(db);
}
export function startMaintenance(db: Database) {
  let running = false;
  const run = async () => { if (running) return; running = true; try { await maintain(db); } catch (error) { console.error('Manutenção PostgreSQL:', error instanceof Error ? error.name : 'unknown'); } finally { running = false; } };
  const timer = setInterval(run, 60000); timer.unref(); void run();
  return () => clearInterval(timer);
}
