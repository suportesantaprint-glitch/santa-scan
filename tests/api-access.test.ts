import { storageVersion, isSharedRevisionOrigin } from '../server/documentVersionPath';
import { adjustZoom, adjustRotation, isRasterMime, isSafeFileUrl, isSafePreviewUrl } from '../src/utils/documentPreview';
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

test('image viewer zoom and rotation stay in supported ranges', () => {
  assert.equal(adjustZoom(100, 25), 125);
  assert.equal(adjustZoom(25, -25), 25);
  assert.equal(adjustZoom(400, 25), 400);
  assert.equal(adjustZoom(NaN, 25), 100);
  assert.equal(adjustRotation(0, -90), 270);
  assert.equal(adjustRotation(270, 90), 0);
});
test('document previews restrict local formats and executable URL schemes', () => {
  assert.equal(isRasterMime('image/jpeg'), true);
  assert.equal(isRasterMime('image/svg+xml'), false);
  assert.equal(isSafeFileUrl('https://storage.example.test/file'), true);
  assert.equal(isSafeFileUrl('https://user:pass@example.test/file'), false);
  assert.equal(isSafeFileUrl('http://example.test/file'), false);
  assert.equal(isSafeFileUrl('javascript:alert(1)'), false);
  assert.equal(isSafePreviewUrl('data:image/png;base64,AA==','image/png'), true);
  assert.equal(isSafePreviewUrl('data:text/html;base64,AA==','application/pdf'), false);
  assert.equal(isSafePreviewUrl('data:image/svg+xml;base64,AA==','image/svg+xml'), false);
});

test('revision file paths are restricted to the same document and existing or older versions',()=>{
 const p='workspaces/ws/documents/doc/versions/1/a.pdf';
 assert.equal(storageVersion('ws','doc',1,p),1);
 assert.equal(storageVersion('ws','doc',3,p),1);
 assert.equal(storageVersion('ws','doc',1,p.replace('/1/','/2/')),null);
 assert.equal(storageVersion('other','doc',3,p),null);
 assert.equal(storageVersion('ws','another',3,p),null);
 assert.equal(storageVersion('ws','doc',3,p.replace('a.pdf','../secret')),null);
 assert.equal(storageVersion('ws','doc',3,p.replace('a.pdf','%2Fsecret')),null);
 assert.equal(storageVersion('ws','doc',3,p.replace('/1/','/01/')),null);
});
test('shared revision requires one matching original record with identical path and hash',()=>{
 const storagePath='workspaces/ws/documents/doc/versions/1/a.pdf',sha256='a'.repeat(64);
 const origin={workspaceId:'ws',docId:'doc',versionNumber:1,storagePath,sha256};
 const input={workspaceId:'ws',docId:'doc',originVersion:1,storagePath,sha256,origin};
 assert.equal(isSharedRevisionOrigin(input),true);
 assert.equal(isSharedRevisionOrigin({...input,origin:{...origin,sha256:'b'.repeat(64)}}),false);
 assert.equal(isSharedRevisionOrigin({...input,origin:{...origin,docId:'other'}}),false);
 assert.equal(isSharedRevisionOrigin({...input,origin:{...origin,storagePath:storagePath+'x'}}),false);
 assert.equal(isSharedRevisionOrigin({...input,origin:null}),false);
});
