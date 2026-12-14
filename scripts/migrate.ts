import 'dotenv/config';
import { postgresDatabase, migrate } from '../server/postgres/db.ts';
const database = postgresDatabase();
try { await migrate(database); console.log('Esquema PostgreSQL preparado.'); }
finally { await database.close(); }
