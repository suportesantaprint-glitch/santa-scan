import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
await build({
  entryPoints: {
    server: 'server.ts', 'cli/provision-company': 'scripts/provision-company.ts',
    'cli/reset-password': 'scripts/reset-password.ts', 'cli/migrate': 'scripts/migrate.ts', 'cli/check-db': 'scripts/check-db.ts',
    'cli/ged-acl-preflight': 'scripts/ged-acl-preflight.ts',
  }, outdir: 'build', bundle: true, platform: 'node', format: 'esm', packages: 'external', target: 'node22',
  define: { 'process.env.NODE_ENV': '\"production\"' }, banner: { js: 'process.env.NODE_ENV = \"production\";' },
});
await mkdir('build/cli', { recursive: true });
await copyFile('server/postgres/schema.sql', 'build/schema.sql');
await copyFile('server/postgres/schema.sql', 'build/cli/schema.sql');
for (const name of ['panel.css', 'panel.js', 'panel-logo.png']) await copyFile('server/panel/' + name, 'build/' + name);
await build({
  entryPoints: ['deploy/cloudflare/worker.mjs'], outfile: 'build/gateway.js',
  bundle: true, platform: 'browser', format: 'esm', target: 'es2022',
});
