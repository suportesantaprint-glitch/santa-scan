import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePreview,validPreviewBytes,previewZoom,previewRotation} from '../lib/document-preview';
const id='00000000-0000-0000-0000-000000000001';
const details={id,title:'Teste',file_name:'teste.pdf',mime_type:'application/pdf',sha256:'a'.repeat(64),created_at:'2026-01-01',indexed_text:'texto sintético',size:5};
test('viewer metadata and file signatures are bounded and bound to requested ID',()=>{
 assert.deepEqual(parsePreview({document:details},id),details);
 assert.throws(()=>parsePreview({document:{...details,id:'other'}},id));
 assert.throws(()=>parsePreview({document:{...details,mime_type:'text/html'}},id));
 assert.throws(()=>parsePreview({document:{...details,size:1048577}},id));
 assert.throws(()=>parsePreview({document:{...details,indexed_text:'x'.repeat(20001)}},id));
 assert.equal(validPreviewBytes(new TextEncoder().encode('%PDF-'),details),true);
 assert.equal(validPreviewBytes(new TextEncoder().encode('<html'),details),false);
 assert.equal(validPreviewBytes(new TextEncoder().encode('%PDF-1'),details),false);
});
test('viewer zoom and rotation are bounded',()=>{
 assert.equal(previewZoom(300,25),300);assert.equal(previewZoom(25,-25),25);
 assert.equal(previewRotation(0,-90),270);assert.equal(previewRotation(270,90),0);
});
