'use client';
import {useEffect,useRef,useState} from 'react';
import {LANGUAGES,type OcrLanguage} from '../lib/ocr-limits';
import {MAX_BYTES,MAX_INDEX_TEXT} from '../lib/validation';
export function DocumentTextInput({disabled,onRunning}:{disabled:boolean;onRunning:(value:boolean)=>void}){
  const [file,setFile]=useState<File|null>(null),[text,setText]=useState(''),[language,setLanguage]=useState<OcrLanguage>('por'),[running,setRunning]=useState(false),[message,setMessage]=useState('');
  const job=useRef<AbortController|null>(null),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;job.current?.abort();};},[]);
  async function run(){
    if(!file||disabled||job.current)return;
    if(!file.size||file.size>MAX_BYTES){setMessage('Selecione um arquivo de até 1 MiB.');return;}
    const active=new AbortController();job.current=active;setRunning(true);onRunning(true);setMessage('Preparando extração local…');
    try{
      const {extractDocument}=await import('../lib/ocr');
      if(active.signal.aborted)return;
      const result=await extractDocument(file,language,m=>{if(mounted.current&&!active.signal.aborted)setMessage(m);},active.signal);
      if(!mounted.current||active.signal.aborted)return;
      if(result.text)setText(result.text);
      setMessage(result.text?'Extração: '+result.pages+'/'+result.totalPages+' páginas; '+result.ocrPages+' por OCR. '+(result.truncated?'Resultado limitado. ':'')+'Revise o texto.':'Nenhum texto reconhecido.');
    }catch{if(mounted.current)setMessage(active.signal.aborted?'Extração cancelada.':'Falha na extração ou limite de tempo. Tente novamente ou informe o texto manualmente.');}
    finally{if(job.current===active){job.current=null;if(mounted.current){setRunning(false);onRunning(false);}}}
  }
  return <>
    <label>Arquivo (até 1 MiB)<input name="file" type="file" required accept="application/pdf,image/png,image/jpeg" disabled={disabled||running} onChange={e=>{setFile(e.currentTarget.files?.[0]??null);setText('');setMessage('');}}/></label>
    <label>Idioma do OCR<select value={language} disabled={disabled||running} onChange={e=>{const value=e.target.value;if(Object.hasOwn(LANGUAGES,value))setLanguage(value as OcrLanguage);}}>{Object.entries(LANGUAGES).map(([code,label])=><option value={code} key={code}>{label}</option>)}</select></label>
    <div className="actions"><button type="button" disabled={disabled||running||!file} onClick={()=>void run()}>{running?'Extraindo…':'Extrair texto automaticamente'}</button>{running&&<button type="button" onClick={()=>job.current?.abort()}>Cancelar</button>}</div>
    {message&&<p role="status">{message}</p>}
    <label>Texto para indexação<textarea name="indexed_text" rows={6} maxLength={MAX_INDEX_TEXT} value={text} onChange={e=>setText(e.target.value)} disabled={disabled||running} placeholder="Revise o texto extraído ou informe manualmente."/></label>
    <small>{text.length}/{MAX_INDEX_TEXT} caracteres · até 10 páginas · extração local no navegador.</small>
  </>;
}
