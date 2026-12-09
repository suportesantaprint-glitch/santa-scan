import {fileMime,MAX_BYTES,MAX_INDEX_TEXT} from './validation';
import {appendText,fitRaster,languageCodes,normalizeText,type OcrLanguage} from './ocr-limits';
import type {Worker} from 'tesseract.js';
export type Extraction={text:string;pages:number;totalPages:number;ocrPages:number;truncated:boolean};
export async function extractDocument(file:File,language:OcrLanguage,report:(message:string)=>void,signal:AbortSignal):Promise<Extraction>{
  if(!file.size||file.size>MAX_BYTES)throw new Error('Arquivo inválido.');
  const langs=languageCodes(language),controller=new AbortController();
  const relay=()=>controller.abort();signal.addEventListener('abort',relay,{once:true});if(signal.aborted)relay();
  const timer=window.setTimeout(relay,120000),job=controller.signal;
  let worker:Worker|undefined,disposePdf:(()=>Promise<void>)|undefined;
  const check=()=>{if(job.aborted)throw new Error('Extração cancelada ou tempo excedido.');};
  function cancellable<T>(promise:Promise<T>,cleanup?:(v:T)=>void):Promise<T>{
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(new Error('Extração cancelada ou tempo excedido.'));
      job.addEventListener('abort',abort,{once:true});if(job.aborted)abort();
      promise.then(v=>{job.removeEventListener('abort',abort);if(job.aborted){cleanup?.(v);abort();}else resolve(v);},e=>{job.removeEventListener('abort',abort);reject(e);});
    });
  }
  async function recognize(canvas:HTMLCanvasElement){
    check();
    if(!worker){
      report('Carregando modelos selecionados…');
      const tess=await import('tesseract.js');check();
      worker=await cancellable(tess.createWorker(langs,tess.OEM.LSTM_ONLY,{
        workerPath:'/ocr-assets/tesseract/worker.min.js',corePath:'/ocr-assets/tesseract/core',langPath:'/ocr-assets/tesseract/lang',
        workerBlobURL:false,cacheMethod:'none',logger:m=>{if(!job.aborted&&m.status==='recognizing text')report('OCR: '+Math.round(m.progress*100)+'%');},errorHandler:()=>{},
      }),w=>{void w.terminate().catch(()=>{});});
    }
    const result=await cancellable(worker.recognize(canvas));return normalizeText(result.data.text);
  }
  function makeCanvas(w:number,h:number){const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw new Error('Canvas indisponível.');ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);return {canvas,ctx};}
  try{
    check();const bytes=new Uint8Array(await file.arrayBuffer());check();const mime=fileMime(bytes);if(!mime)throw new Error('Formato inválido.');
    if(mime!=='application/pdf'){
      const bitmap=await cancellable(createImageBitmap(file),b=>b.close());
      try{const fitted=fitRaster(bitmap.width,bitmap.height);const {canvas,ctx}=makeCanvas(fitted.width,fitted.height);
        try{ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);return {...appendText('',await recognize(canvas)),pages:1,totalPages:1,ocrPages:1};}
        finally{canvas.width=0;canvas.height=0;}
      }finally{bitmap.close();}
    }
    const pdfjs=await import('pdfjs-dist');check();
    pdfjs.GlobalWorkerOptions.workerSrc='/ocr-assets/pdf/pdf.worker.min.mjs';
    const loading=pdfjs.getDocument({data:bytes,cMapUrl:'/ocr-assets/pdf/cmaps/',cMapPacked:true,standardFontDataUrl:'/ocr-assets/pdf/standard_fonts/',wasmUrl:'/ocr-assets/pdf/wasm/',maxImageSize:8000000,disableFontFace:true,useSystemFonts:false,stopAtErrors:true,isEvalSupported:false});
    disposePdf=()=>loading.destroy();
    const pdf=await cancellable(loading.promise);
    let text='',pages=0,ocrPages=0,truncated=pdf.numPages>10;
    for(let i=1;i<=Math.min(pdf.numPages,10);i++){
      check();report('Lendo página '+i+' de '+Math.min(pdf.numPages,10));
      const page=await cancellable(pdf.getPage(i));
      try{
        const content=await cancellable(page.getTextContent());
        let extracted=normalizeText(content.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join(''));
        if(!extracted){
          const initial=page.getViewport({scale:1}),fitted=fitRaster(initial.width,initial.height,2),viewport=page.getViewport({scale:fitted.scale});
          const {canvas,ctx}=makeCanvas(fitted.width,fitted.height);
          const task=page.render({canvas,canvasContext:ctx,viewport,annotationMode:pdfjs.AnnotationMode.DISABLE});
          const cancel=()=>task.cancel();job.addEventListener('abort',cancel,{once:true});
          try{await cancellable(task.promise);extracted=await recognize(canvas);ocrPages++;}
          finally{job.removeEventListener('abort',cancel);canvas.width=0;canvas.height=0;}
        }
        const next=appendText(text,extracted);text=next.text;pages++;
        if(next.truncated||text.length>=MAX_INDEX_TEXT){truncated=true;break;}
      }finally{page.cleanup();}
    }
    return {text,pages,totalPages:pdf.numPages,ocrPages,truncated};
  }finally{window.clearTimeout(timer);signal.removeEventListener('abort',relay);if(worker)void worker.terminate().catch(()=>{});if(disposePdf)void disposePdf().catch(()=>{});}
}
