import { audit, type Actor } from '../postgres/accounts.ts';
import { fail, type SqlClient } from '../postgres/db.ts';
import { notification } from '../postgres/jobs.ts';
import { requireFolderAccess } from '../postgres/records.ts';

export interface Recipient { id: string; name: string }
export async function recipients(client: SqlClient, actor: Actor): Promise<Recipient[]> {
  const { rows } = await client.query(`SELECT id,display_name AS name,username FROM santa_users
    WHERE company_id=$1 AND active AND id<>$2 ORDER BY display_name,username`, [actor.workspaceId, actor.uid]);
  return rows.map(row => ({ id: row.id, name: row.name + ' (' + row.username + ')' }));
}

// Resolve on preparation and again under the company lock at commit. Delivery
// points to the original document, so a later ACL change revokes access too.
export async function resolveRecipient(client: SqlClient, actor: Actor, id: unknown, folderId: string, creatingDefault = false): Promise<Recipient | undefined> {
  if (id === undefined || id === '') return;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || id === actor.uid) return fail(400, 'Selecione uma conta de destino válida.');
  const { rows } = await client.query(`SELECT role,display_name AS name,username FROM santa_users
    WHERE id=$1 AND company_id=$2 AND active`, [id, actor.workspaceId]);
  if (!rows[0]) return fail(403, 'A conta de destino não está disponível nesta empresa.');
  if (!creatingDefault) await requireFolderAccess(client, { ...actor, uid: id, role: rows[0].role }, folderId);
  return { id, name: rows[0].name + ' (' + rows[0].username + ')' };
}

export async function deliverScan(client: SqlClient, actor: Actor, recipient: Recipient, docId: string, title: string) {
  await notification(client, actor.workspaceId, 'scan_' + docId, recipient.id, 'scan_received',
    actor.displayName + ' enviou uma digitalização • ' + title, docId);
  await audit(client, actor, 'DIGITALIZACAO_ENCAMINHADA', docId, recipient.id + ' • ' + title);
}
