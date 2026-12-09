'use client';
import {useEffect,useRef,useState} from 'react';
import type {PDFDocumentProxy,RenderTask} from 'pdfjs-dist';
import {parsePreview,validPreviewBytes,previewZoom,previewRotation,type PreviewDetails} from '../lib/document-preview';
import {AcceptancePanel} from './AcceptancePanel';
import {fitRaster} from '../lib/ocr-limits';
import {MAX_BYTES} from '../lib/validation';

type Loaded={details:PreviewDetails;bytes:Uint8Array<ArrayBuffer>};
export function DocumentViewer({id,onClose}:{id:string;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[data,setData]=useState<Loaded|null>(null),[error,setError]=useState(''),[tab,setTab]=useState<'file'|'text'>('file');
 useEffect(()=>{const el=dialog.current;if(el&&!el.open)el.showModal();return()=>{if(el?.open)el.close();};},[]);
 useEffect(()=>{
  const controller=new AbortController();let active=true;setData(null);setError('');
  async function load(){
   const root='/api/library/'+encodeURIComponent(id);
   const meta=await fetch(root+'/details',{cache:'no-store',signal:controller.signal});
   if(!meta.ok)throw new Error('Documento indisponível ou acesso negado.');
   const details=parsePreview(await meta.json(),id);
   const res=await fetch(root,{cache:'no-store',signal:controller.signal});
   if(!res.ok)throw new Error('Não foi possível ler o arquivo.');
   const length=Number(res.headers.get('content-length'));
   if(length>MAX_BYTES)throw new Error('Arquivo fora do limite.');
   const reader=res.body?.getReader();if(!reader)throw new Error('Arquivo indisponível.');
   const parts:Uint8Array[]=[];let size=0;
   try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>MAX_BYTES||size>details.size){await reader.cancel();throw new Error('Arquivo fora do limite.');}parts.push(chunk.value);}}
   finally{reader.releaseLock();}
   const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
   if(!validPreviewBytes(bytes,details))throw new Error('Arquivo incompatível com os metadados.');
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   if(hash!==details.sha256)throw new Error('A integridade do arquivo não pôde ser confirmada.');
   if(active)setData({details,bytes});
  }
  void load().catch(e=>{if(active)setError(e instanceof Error?e.message:'Falha ao abrir documento.');});
  return()=>{active=false;controller.abort();};
 },[id]);
 return <dialog ref={dialog} className="document-viewer" aria-labelledby="viewer-title" onCancel={e=>{e.preventDefault();onClose();}}>
   <div className="actions"><h2 id="viewer-title">{data?.details.title||'Visualizar documento'}</h2><button type="button" onClick={onClose} autoFocus>Fechar</button></div>
   {error?<p role="alert">{error}</p>:!data?<p role="status">Carregando documento autorizado…</p>:<>
    <p>{data.details.file_name} · {data.details.size.toLocaleString('pt-BR')} bytes</p>
    <div className="actions"><div className="viewer-controls"><button type="button" aria-pressed={tab==='file'} onClick={()=>setTab('file')}>Arquivo</button><button type="button" aria-pressed={tab==='text'} onClick={()=>setTab('text')}>Texto indexado</button></div><a href={'/api/library/'+id}>Baixar original</a></div>
    {tab==='file'?<CanvasViewer key={id} data={data}/>:<pre className="indexed-text">{data.details.indexed_text||'Nenhum texto indexado.'}</pre>}
    <small>SHA-256 verificado: {data.details.sha256}</small>
    <AcceptancePanel key={id+':'+data.details.sha256} id={id} sha256={data.details.sha256}/>
   </>}
 </dialog>;
}
function CanvasViewer({data}:{data:Loaded}){
 const [pdf,setPdf]=useState<PDFDocumentProxy|null>(null),[page,setPage]=useState(1),[zoom,setZoom]=useState(100),[rotation,setRotation]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const host=useRef<HTMLDivElement>(null);
 const isPdf=data.details.mime_type==='application/pdf';
 useEffect(()=>{
  if(!isPdf)return;
  let active=true;let destroy:(()=>Promise<void>)|undefined;
  void (async()=>{
   const lib=await import('pdfjs-dist');if(!active)return;
   lib.GlobalWorkerOptions.workerSrc='/ocr-assets/pdf/pdf.worker.min.mjs';
   const task=lib.getDocument({data:data.bytes.slice(),cMapUrl:'/ocr-assets/pdf/cmaps/',cMapPacked:true,standardFontDataUrl:'/ocr-assets/pdf/standard_fonts/',wasmUrl:'/ocr-assets/pdf/wasm/',maxImageSize:8000000,disableFontFace:true,useSystemFonts:false,stopAtErrors:true,isEvalSupported:false});
   destroy=()=>task.destroy();
   const value=await task.promise;
   if(active)setPdf(value);
  })().catch(()=>{if(active){setError('Não foi possível abrir este PDF.');setLoading(false);}});
  return()=>{active=false;if(destroy)void destroy().catch(()=>{});};
 },[data,isPdf]);
 useEffect(()=>{
  if(isPdf&&!pdf)return;
  let active=true;let render:RenderTask|undefined;const node=host.current;node?.replaceChildren();setError('');setLoading(true);
  const canvas=document.createElement('canvas');const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx){setError('Visualização indisponível.');setLoading(false);return;}
  canvas.setAttribute('aria-label',isPdf?'Página '+page:'Imagem do documento');canvas.setAttribute('role','img');
  function prepare(width:number,height:number){canvas.width=width;canvas.height=height;ctx!.fillStyle='#fff';ctx!.fillRect(0,0,width,height);}
  void (async()=>{
   if(pdf){
    const lib=await import('pdfjs-dist');if(!active)return;
    const current=await pdf.getPage(page);
    try{if(!active)return;const angle=(current.rotate+rotation)%360;
     const initial=current.getViewport({scale:1,rotation:angle}),fit=fitRaster(initial.width,initial.height,zoom/100),viewport=current.getViewport({scale:fit.scale,rotation:angle});
     prepare(fit.width,fit.height);render=current.render({canvas,canvasContext:ctx,viewport,annotationMode:lib.AnnotationMode.DISABLE});await render.promise;
    }finally{current.cleanup();}
   }else{
    const bitmap=await createImageBitmap(new Blob([data.bytes],{type:data.details.mime_type}));
    try{if(!active)return;
     const swapped=rotation===90||rotation===270,fit=fitRaster(swapped?bitmap.height:bitmap.width,swapped?bitmap.width:bitmap.height,zoom/100);
     prepare(fit.width,fit.height);ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/180);
     const w=swapped?fit.height:fit.width,h=swapped?fit.width:fit.height;ctx.drawImage(bitmap,-w/2,-h/2,w,h);
    }finally{bitmap.close();}
   }
   if(active)node?.replaceChildren(canvas);
  })().catch(()=>{if(active)setError('Não foi possível renderizar esta página ou imagem.');}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;render?.cancel();node?.replaceChildren();};
 },[pdf,page,zoom,rotation,data,isPdf]);
 const total=pdf?.numPages??1,limit=Math.min(total,100);
 return <>
  <div className="viewer-controls" aria-label="Controles do visualizador">
   {isPdf&&<><button type="button" disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</button><span>Página {page}/{total}</span><button type="button" disabled={loading||page>=limit} onClick={()=>setPage(p=>p+1)}>Próxima</button></>}
   <button type="button" aria-label="Reduzir zoom" disabled={loading||zoom<=25} onClick={()=>setZoom(v=>previewZoom(v,-25))}>−</button><span aria-live="polite">{zoom}%</span><button type="button" aria-label="Ampliar zoom" disabled={loading||zoom>=300} onClick={()=>setZoom(v=>previewZoom(v,25))}>+</button>
   <button type="button" disabled={loading} onClick={()=>setRotation(v=>previewRotation(v,-90))}>Girar esquerda</button><button type="button" disabled={loading} onClick={()=>setRotation(v=>previewRotation(v,90))}>Girar direita</button><button type="button" disabled={loading} onClick={()=>{setZoom(100);setRotation(0);}}>Restaurar</button>
  </div>
  {total>100&&<small>Prévia limitada às primeiras 100 páginas. O original pode ser baixado.</small>}
  {loading&&<p role="status">Renderizando…</p>}{error&&<p role="alert">{error}</p>}
  <div ref={host} className="viewer-canvas"/>
 </>;
}
