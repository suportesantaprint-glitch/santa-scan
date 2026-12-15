import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { loginPage, panelCss, panelScript } from '../server/panel/ui.ts';
import type gateway from '../deploy/cloudflare/gateway.ts';

const base = 'https://gateway.example/api/ricoh';

test('Ricoh mantém o formulário legível sem scripts e sem duas listas numeradas', () => {
  const page = loginPage(base, 'test-token', 'Atenção', { username: '"><script>aleatorio</script>' });
  assert.ok(page.includes(`action="${base}/login"`));
  assert.ok(page.includes(`href="${base}/assets/panel.css"`));
  assert.match(page, /name="csrf" value="test-token"/);
  assert.match(page, /name="password" type="password"[^>]*value=""/);
  assert.match(page, /name="cnpj"/);
  assert.match(page, /name="username"/);
  assert.doesNotMatch(page, /class="steps"|<script>aleatorio/);
  assert.match(loginPage('https://gateway.example/api/konica', 'test'), /class="steps"/);
});

test('Worker entrega os arquivos da Ricoh sem o túnel, mantendo autenticação, caminhos e métodos restritos', async () => {
  const bundle = await build({
    entryPoints: ['deploy/cloudflare/worker.mjs'], write: false, bundle: true,
    platform: 'browser', format: 'esm', target: 'es2022',
  });
  const uri = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  const worker: typeof gateway = (await import(uri)).default;
  let calls = 0;
  const env = {
    GATEWAY_TOKEN: 'token-local',
    PRIVATE_API: { fetch: async () => { ++calls; return new Response('servidor', { status: 202 }); } },
  };
  const get = (path: string, method = 'GET') => worker.fetch(new Request(base + path, { method }), env);
  for (const [ext, content, type] of [['css', panelCss, 'text/css'], ['js', panelScript, 'application/javascript']]) {
    const path = '/assets/panel.' + ext;
    const asset = await get(path);
    assert.equal(asset.status, 200);
    assert.ok(asset.headers.get('content-type')?.startsWith(type));
    assert.equal(asset.headers.get('cache-control'), 'no-store');
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await asset.text()).replace(/\r\n?/g, '\n'), content);
    assert.equal((await get(path, 'POST')).status, 403);
  }
  assert.match(panelCss, /\.ricoh \.intro:before/);
  assert.match(panelCss, /\.ricoh \.login-card/);
  assert.equal((await get('/assets/panel.css.map')).status, 403);
  assert.equal((await get('/admin')).status, 403);
  assert.equal(calls, 0);
  assert.equal((await get('')).status, 202);
  assert.equal((await get('/login', 'POST')).status, 202);
  assert.equal(calls, 2);
});

test('Worker protege a retomada na Ricoh e mantém o login inicial do APK e do navegador', async () => {
  const bundle = await build({
    entryPoints: ['deploy/cloudflare/worker.mjs'], write: false, bundle: true,
    platform: 'browser', format: 'esm', target: 'es2022',
  });
  const uri = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  const worker: typeof gateway = (await import(uri)).default;
  const cookie = 'santa_ricoh=' + 'q'.repeat(43);
  const env = { GATEWAY_TOKEN: 'local', PRIVATE_API: { fetch: async () => new Response('api', { status: 202 }) } };
  const get = (suffix: string, accept = 'text/html', jar = cookie) =>
    worker.fetch(new Request(base + suffix, { headers: { cookie: jar, accept } }), env);
  const screen = await get('');
  assert.equal(screen.status, 200);
  assert.match(screen.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(screen.headers.has('set-cookie'), false);
  const body = await screen.text();
  assert.match(body, /id="ricoh-resume" hidden/);
  assert.ok(!body.includes('q'.repeat(43)));
  assert.equal((await get('/home?voltar=1')).status, 202);
  assert.equal((await get('?novo=1')).status, 202);
  assert.equal((await get('', 'application/vnd.santascan.ricoh+json')).status, 202);
  assert.equal((await get('', 'text/html', '')).status, 202);
  assert.equal((await get('', 'text/html', 'other_' + cookie)).status, 202);
});
