import { storageVersion, isSharedRevisionOrigin } from '../server/documentVersionPath';
import { adjustZoom, adjustRotation, isRasterMime, isSafeFileUrl, isSafePreviewUrl } from '../src/utils/documentPreview';
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  assert.equal(isSafeFileUrl('http://127.0.0.1:3000/file', 'http://127.0.0.1:3000'), true);
  assert.equal(isSafeFileUrl('http://127.0.0.1:3001/file', 'http://127.0.0.1:3000'), false);
  assert.equal(isSafeFileUrl('http://127.0.0.1:3000/file', 'https://santa-scan.test'), false);
  assert.equal(isSafeFileUrl('http://192.168.1.2/file', 'http://192.168.1.2'), false);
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
