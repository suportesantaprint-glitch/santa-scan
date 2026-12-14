import 'dotenv/config';
import { postgresDatabase } from '../server/postgres/db.ts';
const db = postgresDatabase();
try { await db.query('SELECT 1 FROM santa_companies LIMIT 1'); console.log('PostgreSQL conectado e esquema disponível.'); }
catch { console.error('Não foi possível conectar ou o esquema ainda não foi criado.'); process.exitCode = 1; }
finally { await db.close(); }
