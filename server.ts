import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createPostgresApp } from './server/postgres/app.ts';
import { postgresDatabase } from './server/postgres/db.ts';
import { startMaintenance } from './server/postgres/jobs.ts';

async function startServer() {
  const database = postgresDatabase();
  const app = createPostgresApp(database);
  const stopJobs = process.env.DATABASE_URL ? startMaintenance(database) : () => {};
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.env.SANTA_SCAN_ROOT || process.cwd(), 'dist');
    app.use(express.static(distPath, { index: false }));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }
  const server = app.listen(port, host, () => console.log(`Santa Scan: http://${host}:${port}`));
  const shutdown = () => { stopJobs(); server.close(() => { void database.close().finally(() => process.exit(0)); }); server.closeIdleConnections(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
startServer().catch((error) => { console.error('Falha ao iniciar Santa Scan:', error); process.exit(1); });
