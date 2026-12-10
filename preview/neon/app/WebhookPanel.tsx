'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {MAX_WEBHOOK_DESTINATIONS} from '../lib/webhook-destination';
type Destination={id:string;label:string;endpoint_url:string;state:'pending'|'revoked'};
export function WebhookPanel({onUnauthorized}:{onUnauthorized:()=>void}){
 const [items,setItems]=useState<Destination[]>([]),[label,setLabel]=useState(''),[url,setUrl]=useState(''),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(true),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const active=useRef(false),lock=useRef(false),controller=useRef<AbortController|null>(null),unauthorized=useRef(onUnauthorized);unauthorized.current=onUnauthorized;
 async function refresh(signal:AbortSignal){
  const r=await fetch('/api/webhook-destinations',{cache:'no-store',signal});
  if(r.status===401){if(active.current&&!signal.aborted)unauthorized.current();throw new Error('Sessão expirada.');}
  if(!r.ok)throw new Error('Cadastro de webhooks indisponível.');
  const data=await r.json() as {destinations:Destination[]};if(active.current&&!signal.aborted){setItems(data.destinations);setLoaded(true);}
 }
 useEffect(()=>{active.current=true;const c=new AbortController();controller.current=c;setBusy(true);setError('');void refresh(c.signal).catch(e=>{if(active.current&&!c.signal.aborted)setError(e.message);}).finally(()=>{if(active.current&&!c.signal.aborted)setBusy(false);});return()=>{active.current=false;controller.current?.abort();};},[revision]);
 async function mutate(body:unknown,create=false){
  if(busy||!loaded||lock.current)return;
  lock.current=true;setBusy(true);setError('');const c=new AbortController();controller.current=c;
  try{
   const r=await fetch('/api/webhook-destinations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:c.signal});
   if(r.status===401){if(active.current&&!c.signal.aborted)unauthorized.current();return;}
   const data=await r.json();if(!r.ok)throw new Error(data.error||'Operação indisponível.');
   if(create&&active.current&&!c.signal.aborted){setLabel('');setUrl('');setConfirmed(false);}
   await refresh(c.signal);
  }catch(e){if(active.current&&!c.signal.aborted)setError(e instanceof Error?e.message:'Falha na operação.');}
  finally{lock.current=false;if(active.current&&!c.signal.aborted)setBusy(false);}
 }
 function create(e:FormEvent){e.preventDefault();if(confirmed)void mutate({operation:'create',label,url,confirmed},true);}
 return <section><div className="actions"><h2>Destinos de webhooks ERP</h2><button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Atualizar destinos</button></div>
 <p>Cadastre um endereço HTTPS para futura integração. Todos os destinos ficam pendentes de verificação; nenhum evento será enviado nesta etapa. Não informe senhas ou tokens no endereço.</p>
 {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Consultando destinos…</p>}
 {loaded&&<form onSubmit={create}>
 <label>Nome do destino<input required maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} disabled={busy}/></label>
 <label>Endpoint HTTPS<input type="url" required maxLength={1024} placeholder="https://erp.example.com/webhooks" value={url} onChange={e=>setUrl(e.target.value)} disabled={busy}/></label>
 <label className="acceptance-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/><span>Confirmo o cadastro deste destino para homologação, sem envio automático.</span></label>
 <button disabled={busy||!confirmed||items.length>=MAX_WEBHOOK_DESTINATIONS}>Cadastrar destino</button></form>}
 {items.map(d=><article key={d.id}><span><strong>{d.label}</strong><small style={{overflowWrap:'anywhere'}}>{d.endpoint_url}</small><small>{d.state==='pending'?'Pendente de verificação':'Revogado'}</small></span><button type="button" disabled={busy||d.state==='revoked'} onClick={()=>{if(window.confirm('Revogar este destino permanentemente?'))void mutate({operation:'revoke',id:d.id});}}>Revogar</button></article>)}
 <small>Limite de dez destinos históricos por conta. Revogação permanente. Apenas dados sintéticos.</small></section>;
}
