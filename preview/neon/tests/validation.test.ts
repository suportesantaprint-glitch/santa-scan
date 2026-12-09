import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanName,fileMime,MAX_BYTES,safeFileName,uuid} from '../lib/validation';
test('validates input and rejects unexpected file signatures',()=>{assert.equal(cleanName('  Pasta ',120),'Pasta');assert.equal(cleanName('a\n',1),'a');assert.equal(cleanName('a\u0000b',120),null);assert.equal(fileMime(Buffer.from('%PDF-1.7')),'application/pdf');assert.equal(fileMime(Buffer.from('<html>')),null);assert.equal(fileMime(new Uint8Array(MAX_BYTES+1)),null);assert.equal(safeFileName('../a.html','application/pdf'),'___a_html.pdf');assert.equal(uuid.test('../x'),false);});
