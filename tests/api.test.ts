import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createPostgresApp } from '../server/postgres/app.ts';
import { postgresDatabase } from '../server/postgres/db.ts';
import { isDocumentStoragePath, normalizeOcrResult } from '../server/policy.ts';
let server: Server, origin: string;
before(async () => {
  server = createPostgresApp(postgresDatabase()).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Servidor de teste indisponível.');
  origin = `http://127.0.0.1:${address.port}`;
});
after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));

test('API identifica versão e não expõe Express', async () => {
  const response = await fetch(origin + '/api/health');
  assert.equal(response.status, 200); assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal((await response.json()).service, 'santa-scan-api');
});
test('OCR exige autenticação antes de usar o provedor', async () => {
  const response = await fetch(origin + '/api/ocr/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspaceId: 'ws_1', textContent: 'segredo' }) });
  assert.equal(response.status, 401);
});
test('uploads e criação de usuários negam chamadas anônimas', async () => {
  for (const path of ['/api/uploads/ws_1/doc_1/1', '/api/auth/accounts/ws_1']) {
    const response = await fetch(origin + path, { method: 'POST' });
    assert.equal(response.status, 401, path);
  }
});
test('login rejeita corpo inválido e JSON malformado', async () => {
  for (const body of ['{}', '{oops', JSON.stringify({ cnpj: '18798287000103', username: 'admin', password: 'senha' })]) {
    const response = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(response.status, 400);
  }
});
test('rotas desconhecidas retornam JSON 404', async () => {
  const response = await fetch(origin + '/api/inexistente');
  assert.equal(response.status, 404); assert.match(response.headers.get('content-type') || '', /json/);
});
test('versões sem novo binário mantêm acesso; caminhos de outras empresas são negados', () => {
  const path = 'workspaces/ws_1/documents/doc_1/versions/1/file.pdf';
  assert.equal(isDocumentStoragePath(path, 'ws_1', 'doc_1'), true);
  assert.equal(isDocumentStoragePath(path, 'ws_2', 'doc_1'), false);
  assert.equal(isDocumentStoragePath(path, 'ws_1', 'doc_2'), false);
  assert.equal(isDocumentStoragePath('workspaces/ws_1/documents/doc_1/versions/../private', 'ws_1', 'doc_1'), false);
});
test('OCR limita resposta e elimina campos de poluição de protótipo', () => {
  const result = normalizeOcrResult({ ocrText: 'x'.repeat(30000), tags: Array(25).fill('tag'), extractedFields: [{ key: '__proto__', value: 'x' }, { key: 'valor', value: '10' }] });
  assert.equal(result.ocrText.length, 20000); assert.equal(result.tags.length, 10);
  assert.equal(result.extractedFields.length, 1); assert.equal(result.extractedFields[0].key, 'valor');
});
