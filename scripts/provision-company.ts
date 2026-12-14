import 'dotenv/config';
import { parseArgs } from 'node:util';
import { provision } from '../server/postgres/accounts.ts';
import { postgresDatabase, migrate } from '../server/postgres/db.ts';
import { readSecret } from './read-secret.ts';

const { values } = parseArgs({ options: {
  cnpj: { type: 'string' }, company: { type: 'string' }, username: { type: 'string' }, name: { type: 'string' }, workspace: { type: 'string' },
} });
if (!values.cnpj || !values.company || !values.username) {
  console.error('Uso: npm run provision:company -- --cnpj CNPJ --company "Empresa" --username admin [--name "Nome do administrador"]');
  process.exit(1);
}
const database = postgresDatabase();
try {
  const password = await readSecret('Senha inicial (mínimo 12 caracteres, entrada oculta): ');
  await migrate(database);
  const result = await provision(database, {
    cnpj: values.cnpj, username: values.username, password, displayName: values.name || values.username,
    department: 'Administração', role: 'admin', companyName: values.company,
  });
  console.log(`Empresa cadastrada. CNPJ: ${result.cnpj}; usuário: ${result.username}; ID: ${result.uid}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falha ao cadastrar empresa.'); process.exitCode = 1;
}

finally { await database.close(); }
