import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../server';

let server: Server;
let base: string;

before(async () => {
  await new Promise<void>((resolve, reject) => {
    server = createApiApp().listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('health remains public', async () => {
  const response = await fetch(base + '/api/health');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
});

test('OCR rejects missing credentials before parsing malformed JSON', async () => {
  const response = await fetch(base + '/api/ocr/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': 'workspace_1' },
    body: '{invalid',
  });
  assert.equal(response.status, 401);
});

test('OCR rejects invalid workspace identifiers', async () => {
  const response = await fetch(base + '/api/ocr/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': '../other' },
    body: '{}',
  });
  assert.equal(response.status, 400);
});

test('upload rejects missing credentials before multipart parsing', async () => {
  const response = await fetch(base + '/api/files/workspace_1/doc_1/1', {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data' },
    body: 'invalid multipart',
  });
  assert.equal(response.status, 401);
});

test('upload rejects an invalid version', async () => {
  const response = await fetch(base + '/api/files/workspace_1/doc_1/0', { method: 'POST' });
  assert.equal(response.status, 400);
});

test('cleanup rejects malformed JSON as a client error', async () => {
  const response = await fetch(base + '/api/files/unreferenced', {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{invalid',
  });
  assert.equal(response.status, 400);
});

test('capture session creation requires credentials', async () => {
  const response = await fetch(base + '/api/capture/sessions/ws1', { method: 'POST' });
  assert.equal(response.status, 401);
});
test('capture inbox rejects invalid secret before parsing PDF', async () => {
  const response = await fetch(base + '/api/capture/inbox/' + 'a'.repeat(32), { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: 'invalid' });
  assert.equal(response.status, 401);
});
test('capture retrieval requires credentials', async () => {
  const response = await fetch(base + '/api/capture/sessions/ws1/' + 'a'.repeat(32));
  assert.equal(response.status, 401);
});
