import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanName,fileMime,MAX_BYTES,safeFileName,uuid,indexText,searchText,MAX_INDEX_TEXT} from '../lib/validation';
test('validates input and rejects unexpected file signatures',()=>{assert.equal(cleanName('  Pasta ',120),'Pasta');assert.equal(cleanName('a\n',1),'a');assert.equal(cleanName('a\u0000b',120),null);assert.equal(fileMime(Buffer.from('%PDF-1.7')),'application/pdf');assert.equal(fileMime(Buffer.from('<html>')),null);assert.equal(fileMime(new Uint8Array(MAX_BYTES+1)),null);assert.equal(safeFileName('../a.html','application/pdf'),'___a_html.pdf');assert.equal(uuid.test('../x'),false);});

test('index and search inputs are bounded, optional and reject control characters',()=>{
  assert.equal(indexText(null),'');
  assert.equal(indexText('  nota fiscal\ncontrato  '),'nota fiscal\ncontrato');
  assert.equal(indexText('x'.repeat(MAX_INDEX_TEXT+1)),null);
  assert.equal(indexText('bad\u0000text'),null);
  assert.equal(searchText(' '),'');
  assert.equal(searchText('  notas fiscais  '),'notas fiscais');
  assert.equal(searchText('x'.repeat(161)),null);
  assert.equal(searchText('a\nb'),null);
});
