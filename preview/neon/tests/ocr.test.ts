import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LANGUAGES,languageCodes,fitRaster,appendText,normalizeText,type OcrLanguage} from '../lib/ocr-limits';
test('OCR recognizes three configured languages and allows mixed documents',()=>{assert.deepEqual(languageCodes('por'),['por']);assert.deepEqual(languageCodes('spa'),['spa']);assert.deepEqual(languageCodes('eng'),['eng']);assert.deepEqual(languageCodes('por+spa+eng'),['por','spa','eng']);assert.throws(()=>languageCodes('invalid' as OcrLanguage));});
test('OCR bounds raster and text size',()=>{const r=fitRaster(9000,9000);assert.ok(r.width*r.height<=8000000);assert.ok(r.width<=4000);assert.throws(()=>fitRaster(0,1));assert.equal(appendText('','a'.repeat(20001)).truncated,true);assert.equal(normalizeText('información\u0000ação'),'información ação');});

test('Brazilian Portuguese label uses the official Portuguese OCR model',()=>{assert.equal(LANGUAGES.por,'Português (Brasil)');assert.deepEqual(languageCodes('por'),['por']);});
