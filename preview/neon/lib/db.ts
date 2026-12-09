import 'server-only';
import { neon } from '@neondatabase/serverless';
export function database() {
  const url = process.env.DATABASE_URL;
  if (process.env.SANTA_SCAN_MODE !== 'neon-preview' || !url) throw new Error('Banco de homologação indisponível.');
  return neon(url);
}
