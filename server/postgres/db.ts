import pg from 'pg';
import { readFile } from 'node:fs/promises';
export interface SqlClient { query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>; }
export interface Database extends SqlClient { transaction<T>(work: (client: SqlClient) => Promise<T>): Promise<T>; close(): Promise<void>; }

export function postgresDatabase(): Database {
  if (!process.env.DATABASE_URL) return {
    query: async () => fail(503, 'Configure DATABASE_URL para o PostgreSQL local.'),
    transaction: async () => fail(503, 'Configure DATABASE_URL para o PostgreSQL local.'), close: async () => {},
  };
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 8000, idleTimeoutMillis: 30000 });
  pool.on('error', (error) => console.error('PostgreSQL pool:', error.name));
  return {
    query: (text, values) => pool.query(text, values),
    async transaction(work) {
      const client = await pool.connect();
      try { await client.query('BEGIN'); const result = await work(client); await client.query('COMMIT'); return result; }
      catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    },
    close: () => pool.end(),
  };
}
export async function migrate(db: Database) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
}
export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
export const fail = (status: number, message: string): never => { throw new HttpError(status, message); };
