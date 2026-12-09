'use client';
import {useEffect,useRef,useState} from 'react';
import {ACCEPTANCE_DECLARATION,ACCEPTANCE_VERSION,type AcceptanceReceipt} from '../lib/acceptance';
export function AcceptancePanel({id,sha256}:{id:string;sha256:string}){
 const [receipt,setReceipt]=useState<AcceptanceReceipt|null>(null),[checked,setChecked]=useState(false),[busy,setBusy]=useState(true),[loaded,setLoaded]=useState(false),[error,setError]=useState('');
 const active=useRef(false),lock=useRef(false),controller=useRef<AbortController|null>(null);
 const url='/api/library/'+encodeURIComponent(id)+'/acceptance';
 useEffect(()=>{
  active.current=true;const c=new AbortController();controller.current=c;setBusy(true);setLoaded(false);setReceipt(null);setChecked(false);setError('');
  void (async()=>{const r=await fetch(url,{cache:'no-store',signal:c.signal});if(!r.ok)throw new Error('Não foi possível consultar o aceite.');const data=await r.json() as {receipt:AcceptanceReceipt|null};
   if(active.current&&!c.signal.aborted){if(data.receipt&&data.receipt.document_sha256!==sha256)throw new Error('O arquivo foi alterado. Reabra o documento.');setReceipt(data.receipt);setLoaded(true);}
  })().catch(e=>{if(active.current&&!c.signal.aborted)setError(e.message);}).finally(()=>{if(active.current&&!c.signal.aborted)setBusy(false);});
  return()=>{active.current=false;controller.current?.abort();};
 },[url,sha256]);
 async function accept(){
  if(!loaded||!checked||busy||receipt||lock.current)return;
  lock.current=true;setBusy(true);setError('');const c=new AbortController();controller.current=c;
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accepted:true,sha256,declarationVersion:ACCEPTANCE_VERSION}),signal:c.signal});
   if(!r.ok){const d=await r.json();throw new Error(d.error||'Aceite indisponível.');}
   const data=await r.json() as {receipt:AcceptanceReceipt};
   if(data.receipt.document_sha256!==sha256)throw new Error('O arquivo foi alterado. Reabra o documento.');
   if(active.current&&!c.signal.aborted){setReceipt(data.receipt);setChecked(false);}
  }catch(e){if(active.current&&!c.signal.aborted)setError(e instanceof Error?e.message:'Falha ao registrar.');}
  finally{lock.current=false;if(active.current&&!c.signal.aborted)setBusy(false);}
 }
 function exportReceipt(){
  if(!receipt)return;
  const payload={...receipt,declaração:ACCEPTANCE_DECLARATION,tipo:'Aceite eletrônico de homologação — sem certificado digital'};
  const href=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=href;a.download='aceite-'+receipt.id+'.json';a.click();window.setTimeout(()=>URL.revokeObjectURL(href),1000);
 }
 return <section className="acceptance-panel"><h3>Aceite eletrônico</h3><p>Registro vinculado à conta autenticada e ao arquivo original. Não altera o documento, não é assinatura digital certificada e não comprova leitura integral.</p>
 {busy&&<p role="status">Consultando ou registrando aceite…</p>}{error&&<p role="alert">{error}</p>}
 {receipt?<><p><strong>Aceite registrado</strong> · {new Date(receipt.created_at).toLocaleString('pt-BR')}</p><small>Comprovante: {receipt.id}</small><small>SHA-256: {receipt.document_sha256}</small><button type="button" onClick={exportReceipt}>Exportar comprovante JSON</button></>:loaded&&<><label className="acceptance-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/><span>{ACCEPTANCE_DECLARATION}</span></label><button type="button" disabled={!checked||busy} onClick={()=>void accept()}>Registrar aceite</button></>}
 </section>;
}
