import 'dotenv/config';
import { parseArgs } from 'node:util';
import { postgresDatabase } from '../server/postgres/db.ts';
import { updatePassword } from '../server/postgres/accounts.ts';
import { normalizeCnpj, normalizeUsername } from '../server/password.ts';
import { readSecret } from './read-secret.ts';
const { values } = parseArgs({ options: { cnpj: { type: 'string' }, username: { type: 'string' } } });
const cnpj = normalizeCnpj(values.cnpj), username = normalizeUsername(values.username);
if (!cnpj || !username) { console.error('Uso: npm run reset:password -- --cnpj CNPJ --username admin'); process.exit(1); }
const db = postgresDatabase();
try {
  const { rows } = await db.query('SELECT u.* FROM santa_users u JOIN santa_companies c ON c.id=u.company_id WHERE c.cnpj=$1 AND u.username=$2', [cnpj, username]);
  const user = rows[0]; if (!user) throw new Error('Conta não encontrada.');
  await updatePassword(db, { uid: 'server_cli', workspaceId: user.company_id, cnpj, username: 'server_cli', displayName: 'Administração do servidor', role: 'admin', department: 'TI' }, user.id, await readSecret('Nova senha (entrada oculta): '));
  console.log('Senha redefinida e sessões anteriores encerradas.');
} catch (error) { console.error(error instanceof Error ? error.message : 'Falha ao redefinir.'); process.exitCode = 1; }
finally { await db.close(); }
