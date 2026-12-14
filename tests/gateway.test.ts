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
