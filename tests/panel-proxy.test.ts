import { test } from 'node:test';
import assert from 'node:assert/strict';
import proxy from '../api/index.ts';

async function call(path: string, body?: unknown, contentType?: string) {
  const previousFetch = globalThis.fetch;
  process.env.SANTA_SCAN_BACKEND_URL = 'https://gateway.test'; process.env.SANTA_SCAN_GATEWAY_TOKEN = 'test-gateway-token';
  let forwarded: { url: string; request: RequestInit }, responseHeaders: Record<string, any> = {};
  globalThis.fetch = async (url, request) => {
    forwarded = { url: String(url), request: request! };
    const headers = new Headers({ location: 'https://santa-scan.vercel.app/api/konica/home', 'content-security-policy': "default-src 'none'", 'referrer-policy': 'no-referrer' });
    headers.append('set-cookie', 'santa_panel=token; HttpOnly; Secure; SameSite=Lax');
    headers.append('set-cookie', 'santa_panel_login=; Max-Age=0');
    return new Response(null, { status: 303, headers });
  };
  const response: any = { statusCode: 0, setHeader: (name: string, value: any) => { responseHeaders[name] = value; }, end: () => {} };
  try {
    await proxy({ url: path, method: body ? 'POST' : 'GET', body, headers: { 'content-type': contentType, cookie: 'private_other=do-not-forward; santa_panel=abc; santa_panel_login=csrf; santa_ricoh=123; santa_ricoh_login=def' } } as any, response);
    return { forwarded: forwarded!, responseHeaders, response };
  } finally { globalThis.fetch = previousFetch; }
}
test('proxy do painel preserva formulário codificado, somente seus cookies e resposta Set-Cookie/redirect', async () => {
  const result = await call('/api/konica/login', { cnpj: '18.798.287/0001-02', username: 'financeiro', password: 'teste & + ç', csrf: 'csrf' }, 'application/x-www-form-urlencoded');
  assert.equal(result.response.statusCode, 303);
  const encoded = new URLSearchParams(result.forwarded.request.body as string); assert.equal(encoded.get('password'), 'teste & + ç');
  const headers = result.forwarded.request.headers as Headers;
  assert.equal(headers.get('cookie'), 'santa_panel=abc; santa_panel_login=csrf');
  assert.equal(result.responseHeaders['set-cookie'].length, 2); assert.match(result.responseHeaders.location, /konica\/home$/);
  assert.equal(result.responseHeaders['referrer-policy'], 'no-referrer');
});
test('alias /konica alcança a entrada do painel e APIs comuns não recebem cookies', async () => {
  assert.equal((await call('/konica')).forwarded.url, 'https://gateway.test/api/konica');
  const ordinary = await call('/api/health'); assert.equal((ordinary.forwarded.request.headers as Headers).has('cookie'), false); assert.equal(ordinary.responseHeaders['set-cookie'], undefined);
});

test('os dois atalhos da Ricoh encaminham apenas os cookies Ricoh e preservam o formulário de recebimento', async () => {
  for (const entry of ['/ricoh', '/ricoh/', '/api/ricoh']) {
    const { forwarded } = await call(entry);
    assert.equal(forwarded.url, 'https://gateway.test/api/ricoh');
    const headers = new Headers(forwarded.request.headers);
    assert.equal(headers.get('cookie'), 'santa_ricoh=123; santa_ricoh_login=def');
    assert.equal(headers.get('x-santa-panel-proxy'), 'vercel');
  }
  const fields = { csrf: 'efg', nonce: 'abc', meta_obs: 'Pedido n° 077 + 2' };
  const result = await call('/api/ricoh/uploads/' + 'b'.repeat(43), fields, 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(result.forwarded.request.body))), fields);
  assert.equal(new Headers((await call('/api/ricoh-other')).forwarded.request.headers).has('cookie'), false);
});
