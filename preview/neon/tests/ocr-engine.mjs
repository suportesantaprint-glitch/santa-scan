import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {createCanvas,GlobalFonts} from '@napi-rs/canvas';
import {createWorker,OEM,PSM} from 'tesseract.js';
import {readFile} from 'node:fs/promises';

const base=resolve('public/ocr-assets/tesseract');
assert.ok(GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','Fixture Sans'),'Fixture font not loaded');
const cases=[
  ['por','Documento fiscal para impressão',['documento','fiscal','impressao']],
  ['spa','Información sobre la factura',['informacion','factura']],
  ['eng','Invoice document ready',['invoice','document','ready']],
  ['por+spa+eng','Impressão Información Invoice',['impressao','informacion','invoice']],
];
for(const [language,phrase,expected] of cases){
  const canvas=createCanvas(1800,220),ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,1800,220);
  ctx.fillStyle='#000';ctx.font='64px "Fixture Sans"';ctx.fillText(phrase,40,145);
  for(const code of language.split('+')){
    const bytes=await readFile(resolve(base,'lang',code+'.traineddata.gz'));
    assert.ok(bytes.length>100000,'Language asset missing: '+code);
  }
  const worker=await createWorker(language.split('+'),OEM.LSTM_ONLY,{langPath:resolve(base,'lang'),cacheMethod:'none'});
  try {
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE});
    const result=await worker.recognize(canvas.toBuffer('image/png'));
    const text=result.data.text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    for(const word of expected)assert.ok(text.includes(word),language+' missing '+word+'; got '+text);
    console.log('PASS OCR '+language+': '+text.trim());
  } finally { await worker.terminate(); }
}
