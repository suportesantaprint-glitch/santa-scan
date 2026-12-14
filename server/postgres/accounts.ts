import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Database, SqlClient } from './db.ts';
import { fail } from './db.ts';
import { hashPassword, normalizeCnpj, normalizeUsername, verifyPassword } from '../password.ts';
export type Actor = { uid: string; workspaceId: string; cnpj: string; username: string; displayName: string; role: string; department: string };
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const safeId = () => randomUUID().replaceAll('-', '');

export async function audit(client: SqlClient, actor: Actor, action: string, entityId: string, title: string) {
  const id = `aud_${safeId()}`, now = new Date().toISOString();
  const data = { workspaceId: actor.workspaceId, entityType: 'membro', entityId, entityTitle: title.slice(0, 200), action, details: action, actorId: actor.uid, actorName: actor.displayName, createdAt: now };
  await client.query('INSERT INTO santa_records(path,workspace_id,collection_path,record_id,kind,data) VALUES($1,$2,$3,$4,$5,$6)',
    [`workspaces/${actor.workspaceId}/auditLogs/${id}`, actor.workspaceId, `workspaces/${actor.workspaceId}/auditLogs`, id, 'auditLogs', JSON.stringify(data)]);
}
export async function provision(db: Database, input: { cnpj: string; username: string; password: string; displayName: string; department: string; role: string; workspaceId?: string; companyName?: string }, actor?: Actor) {
  const cnpj = normalizeCnpj(input.cnpj), username = normalizeUsername(input.username);
  if (typeof input.password !== 'string' || input.password.length < 12 || input.password.length > 256) fail(400, 'A senha deve ter entre 12 e 256 caracteres.');
  if (!cnpj || !username || typeof input.displayName !== 'string' || !input.displayName.trim() || input.displayName.length > 120 || !['admin', 'gestor', 'operador', 'auditor'].includes(input.role)) fail(400, 'Dados da conta inválidos.');
  const hash = await hashPassword(input.password), uid = `usr_${safeId()}`;
  return db.transaction(async (client) => {
    let workspaceId = input.workspaceId;
    if (input.companyName) {
      workspaceId = `ws_${safeId()}`;
      await client.query('INSERT INTO santa_companies(id,cnpj,name,owner_id) VALUES($1,$2,$3,$4)', [workspaceId, cnpj, input.companyName.slice(0, 120), uid]);
    } else {
      const result = await client.query('SELECT id FROM santa_companies WHERE cnpj=$1 AND id=$2', [cnpj, workspaceId]);
      if (!result.rows[0] || actor?.workspaceId !== workspaceId || actor.role !== 'admin') fail(403, 'Empresa não autorizada.');
    }
    await client.query('INSERT INTO santa_users(id,company_id,username,display_name,password_hash,role,department) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [uid, workspaceId, username, input.displayName.trim(), hash, input.role, (input.department || 'Geral').slice(0, 80)]);
    const created = { uid, workspaceId: workspaceId!, cnpj, username, displayName: input.displayName.trim(), role: input.role, department: input.department || 'Geral' };
    await audit(client, actor || created, 'USUARIO_CRIADO', uid, input.displayName);
    return created;
  });
}

export async function authenticate(db: Database, token: string): Promise<Actor> {
  if (!token) fail(401, 'Autenticação obrigatória.');
  const result = await db.query(`SELECT u.id AS uid, u.company_id AS "workspaceId", c.cnpj, u.username, u.display_name AS "displayName", u.role, u.department
    FROM santa_sessions s JOIN santa_users u ON u.id=s.user_id JOIN santa_companies c ON c.id=u.company_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true`, [tokenHash(token)]);
  return result.rows[0] || fail(401, 'Sessão expirada. Entre novamente.');
}
export async function login(db: Database, body: any, address: string) {
  const cnpj = normalizeCnpj(body?.cnpj), username = normalizeUsername(body?.username), password = body?.password;
  if (!cnpj || !username || typeof password !== 'string' || !password || password.length > 256) fail(400, 'Informe CNPJ válido, usuário e senha.');
  await db.transaction(async (client) => {
    for (const [key, max] of [[tokenHash(`account:${cnpj}:${username}`), 10], [tokenHash(`ip:${address}`), 100]] as const) {
      const result = await client.query(`INSERT INTO santa_login_limits(key,attempts,expires_at) VALUES($1,1,now()+interval '15 minutes')
        ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN santa_login_limits.expires_at<=now() THEN 1 ELSE santa_login_limits.attempts+1 END,
        expires_at=CASE WHEN santa_login_limits.expires_at<=now() THEN now()+interval '15 minutes' ELSE santa_login_limits.expires_at END RETURNING attempts`, [key]);
      if (result.rows[0].attempts > max) fail(429, 'Muitas tentativas. Aguarde 15 minutos.');
    }
  });
  const result = await db.query(`SELECT u.*,c.cnpj FROM santa_users u JOIN santa_companies c ON c.id=u.company_id WHERE c.cnpj=$1 AND u.username=$2`, [cnpj, username]);
  const account = result.rows[0];
  if (!await verifyPassword(password, account?.password_hash) || !account?.active) fail(401, 'CNPJ, usuário ou senha incorretos.');
  await db.query('DELETE FROM santa_login_limits WHERE key=$1', [tokenHash(`account:${cnpj}:${username}`)]);
  const token = randomBytes(32).toString('base64url');
  await db.query("INSERT INTO santa_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')", [tokenHash(token), account.id]);
  const user: Actor = { uid: account.id, workspaceId: account.company_id, cnpj, username, displayName: account.display_name, role: account.role, department: account.department };
  return { token, user };
}

export async function updatePassword(db: Database, actor: Actor, uid: string, password: string, currentPassword?: string) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) fail(400, 'A senha deve ter entre 12 e 256 caracteres.');
  if (uid !== actor.uid && actor.role !== 'admin') fail(403, 'Acesso administrativo obrigatório.');
  const hash = await hashPassword(password);
  await db.transaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM santa_users WHERE id=$1 AND company_id=$2 FOR UPDATE', [uid, actor.workspaceId]);
    if (!rows[0]) fail(404, 'Conta não encontrada.');
    if (currentPassword !== undefined && !await verifyPassword(currentPassword, rows[0].password_hash)) fail(401, 'Senha atual incorreta.');
    await client.query('UPDATE santa_users SET password_hash=$1 WHERE id=$2', [hash, uid]);
    await client.query('DELETE FROM santa_sessions WHERE user_id=$1', [uid]);
    await audit(client, actor, 'SENHA_ALTERADA', uid, rows[0].display_name);
  });
}
