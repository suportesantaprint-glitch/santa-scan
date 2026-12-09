import {mkdir,copyFile,cp,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
const root='public/ocr-assets',pdf='node_modules/pdfjs-dist',core='node_modules/tesseract.js-core';
for(const dir of ['pdf','tesseract/core','tesseract/lang'])await mkdir(join(root,dir),{recursive:true});
await copyFile(join(pdf,'build/pdf.worker.min.mjs'),join(root,'pdf/pdf.worker.min.mjs'));
for(const name of ['cmaps','standard_fonts','wasm','iccs']){
  try{await stat(join(pdf,name));}catch(err){if(err.code==='ENOENT')continue;throw err;}
  await cp(join(pdf,name),join(root,'pdf',name),{recursive:true});
}
await copyFile('node_modules/tesseract.js/dist/worker.min.js',join(root,'tesseract/worker.min.js'));
const entries=(await readdir(core)).filter(n=>/^tesseract-core.*\.(?:js|wasm)$/.test(n));
if(!entries.some(n=>n.endsWith('.wasm.js'))||!entries.some(n=>n.endsWith('.wasm')))throw new Error('WASM assets missing');
for(const n of entries)await copyFile(join(core,n),join(root,'tesseract/core',n));
for(const code of ['por','spa','eng'])await copyFile('node_modules/@tesseract.js-data/'+code+'/4.0.0_best_int/'+code+'.traineddata.gz',join(root,'tesseract/lang',code+'.traineddata.gz'));
for(const [source,name] of [[pdf,'PDFJS'],['node_modules/tesseract.js','TESSERACT'],[core,'TESSERACT-CORE'],...['por','spa','eng'].map(code=>['node_modules/@tesseract.js-data/'+code,'DATA-'+code])]){
  for(const file of await readdir(source))if(/^(license|notice|copying)(\.|$)/i.test(file)&&(await stat(join(source,file))).isFile())await copyFile(join(source,file),join(root,name+'-'+file));
}
console.log('OCR assets prepared: por, spa, eng.');
