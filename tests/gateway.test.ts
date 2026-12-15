import { test } from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../deploy/cloudflare/gateway.ts';
test('gateway nega API anônima e encaminha só ao serviço privado fixo', async () => {
  let called = false;
  const env = { GATEWAY_TOKEN: 'segredo-do-gateway-para-teste', PRIVATE_API: { fetch: async (request: Request) => {
    called = true; assert.equal(new URL(request.url).origin, 'http://localhost:3000');
    assert.equal(request.headers.has('x-santa-gateway-token'), false);
    assert.equal(request.headers.get('authorization'), 'Bearer sessao');
    return Response.json({ ok: true });
  } } };
  const denied = await gateway.fetch(new Request('https://gateway.example/api/data/query'), env);
  assert.equal(denied.status, 403); assert.equal(called, false);
  const good = await gateway.fetch(new Request('https://gateway.example/api/data/query', { headers: { 'x-santa-gateway-token': env.GATEWAY_TOKEN, Authorization: 'Bearer sessao' } }), env);
  assert.equal(good.status, 200); assert.equal(called, true);
});
test('gateway aceita capacidade temporária para upload e devolve 502 quando túnel cai', async () => {
  const env = { GATEWAY_TOKEN: 'secret', PRIVATE_API: { fetch: async () => { throw new Error('tunnel down'); } } };
  const response = await gateway.fetch(new Request(`https://gateway.example/api/uploads/binary/${'a'.repeat(43)}`, { method: 'POST' }), env);
  assert.equal(response.status, 502);
  assert.equal((await gateway.fetch(new Request('https://gateway.example/other'), env)).status, 404);
});

test('gateway expõe o painel Konica, preservando a proteção de APIs gerais e validando os caminhos públicos', async () => {
  const env = { GATEWAY_TOKEN: 'test', PRIVATE_API: { fetch: async () => new Response('backend', { status: 202 }) } };
  const url = 'https://gateway.example/api/konica/uploads/' + 'a'.repeat(43);
  assert.equal((await gateway.fetch(new Request(url, { method: 'POST' }), env)).status, 202);
  assert.equal((await gateway.fetch(new Request(url), env)).status, 202);
  assert.equal((await gateway.fetch(new Request(url, { method: 'DELETE' }), env)).status, 403);
  assert.equal((await gateway.fetch(new Request('https://gateway.example/api/konica/login', { method: 'POST' }), env)).status, 202);
  assert.equal((await gateway.fetch(new Request('https://gateway.example/api/auth/login', { method: 'POST' }), env)).status, 403);
  assert.equal((await gateway.fetch(new Request('https://gateway.example/api/konica/uploads/curto', { method: 'POST' }), env)).status, 403);
});

test('gateway do painel descarta a identidade de IP e indicação de proxy fornecidas pelo visitante', async () => {
  const env = { GATEWAY_TOKEN: 'test', PRIVATE_API: { fetch: async (request: Request) => {
    assert.equal(request.headers.get('x-santa-panel-proxy'), null); assert.equal(request.headers.get('x-santa-client-ip'), '198.51.100.10');
    return new Response('ok');
  } } };
  await gateway.fetch(new Request('https://gateway.example/api/konica', { headers: { 'x-santa-panel-proxy': 'vercel', 'x-santa-client-ip': 'forjado', 'CF-Connecting-IP': '198.51.100.10' } }), env);
});

test('Ricoh MP 501 expõe apenas páginas e métodos necessários pelo gateway', async () => {
  const env = { GATEWAY_TOKEN: 'test', PRIVATE_API: { fetch: async (request: Request) => {
    assert.equal(request.headers.has('x-santa-panel-proxy'), false);
    return new Response('ok');
  } } };
  const call = async (method: string, path: string) => (await gateway.fetch(new Request('https://gateway.example/api/ricoh' + path, {
    method, headers: { 'x-santa-panel-proxy': 'vercel' },
  }), env)).status;
  const ticket = '/uploads/' + 'c'.repeat(43);
  for (const path of ['', '/', '/home', '/help', '/assets/panel.css', '/assets/panel.js', ticket]) assert.equal(await call('GET', path), 200);
  for (const path of ['/prepare', '/login', '/logout', ticket]) assert.equal(await call('POST', path), 200);
  for (const path of ['/prepare', '/login', '/uploads/curto', '/assets/.env', '/folders', '/admin', '/uploads/' + 'a'.repeat(44)]) assert.equal(await call('GET', path), 403);
  assert.equal(await call('DELETE', ticket), 403);
  assert.equal(await call('POST', '/home'), 403);
});
