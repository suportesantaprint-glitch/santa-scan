'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {WebhookPanel} from './WebhookPanel';
import {INTEGRATION_SCOPES,type Scope} from '../lib/integration';
type Key={id:string;label:string;scope:Scope;expires_at:string;requests_today:number;last_seen:string|null;state:'active'|'expired'|'revoked'};
export function IntegrationPanel({onUnauthorized}:{onUnauthorized:()=>void}){
 const [items,setItems]=useState<Key[]>([]),[label,setLabel]=useState(''),[scope,setScope]=useState<Scope>('documents:read'),[days,setDays]=useState(7),[confirmed,setConfirmed]=useState(false);
 const [revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[token,setToken]=useState(''),[loaded,setLoaded]=useState(false);
 const active=useRef(false),lock=useRef(false),controller=useRef<AbortController|null>(null),unauthorized=useRef(onUnauthorized);unauthorized.current=onUnauthorized;
 async function refresh(signal:AbortSignal){
  const r=await fetch('/api/integration-keys',{cache:'no-store',signal});
  if(r.status===401){if(active.current&&!signal.aborted)unauthorized.current();throw new Error('Sessão expirada.');}
  if(!r.ok)throw new Error('Não foi possível consultar chaves.');
  const data=await r.json() as {keys:Key[]};if(active.current&&!signal.aborted){setItems(data.keys);setLoaded(true);}
 }
 useEffect(()=>{active.current=true;const c=new AbortController();controller.current=c;setBusy(true);setError('');void refresh(c.signal).catch(e=>{if(active.current&&!c.signal.aborted)setError(e.message);}).finally(()=>{if(active.current&&!c.signal.aborted)setBusy(false);});return()=>{active.current=false;controller.current?.abort();};},[revision]);
 async function mutate(body:unknown,create=false){
  if(busy||!loaded||lock.current)return;
  lock.current=true;setBusy(true);setError('');setToken('');const c=new AbortController();controller.current=c;
  try{
   const r=await fetch('/api/integration-keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:c.signal});
   if(r.status===401){if(active.current)unauthorized.current();return;}
   const data=await r.json();
   if(!r.ok)throw new Error(data.error||'Operação indisponível.');
   if(create&&active.current&&!c.signal.aborted){setToken(data.token);setLabel('');setConfirmed(false);}
   await refresh(c.signal);
  }catch(e){if(active.current&&!c.signal.aborted)setError(e instanceof Error?e.message:'Falha na operação.');}
  finally{lock.current=false;if(active.current&&!c.signal.aborted)setBusy(false);}
 }
 function create(e:FormEvent){e.preventDefault();if(confirmed)void mutate({operation:'create',label,scope,days,confirmed},true);}
 return <><section><div className="actions"><h2>Integrações ERP — API v1</h2><button type="button" disabled={busy||!!token} onClick={()=>setRevision(n=>n+1)}>Atualizar uso</button></div><p>Credenciais de homologação, somente leitura. Uma chave por escopo; validade máxima de 30 dias. Não disponibiliza arquivos, OCR ou alterações. O escopo de eventos permite consultar novos documentos, decisões finais e aceites pelo cursor; não envia webhooks automaticamente. Limite: 60 consultas por minuto e 1.000 por dia por chave (UTC).</p>
 <p><a href="/api/integration/openapi" target="_blank" rel="noopener noreferrer">Documentação OpenAPI (JSON)</a></p>
 {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Consultando credenciais…</p>}
 {loaded&&<form onSubmit={create}><label>Nome da integração<input required maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} disabled={busy}/></label>
 <label>Escopo<select value={scope} onChange={e=>setScope(e.target.value as Scope)} disabled={busy}>{Object.entries(INTEGRATION_SCOPES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>Validade (dias)<input required type="number" min={1} max={30} value={days} onChange={e=>setDays(Number(e.target.value))} disabled={busy}/></label>
 <label className="acceptance-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/><span>Autorizo a integração de teste a consultar os dados do escopo escolhido desta conta.</span></label>
 <button disabled={busy||!confirmed||items.length>=20||!!token}>Gerar chave</button></form>}
 {token&&<div className="retention-editor"><strong>Copie a chave agora. Ela não será exibida novamente.</strong><input aria-label="Chave de integração recém-gerada" readOnly value={token} onFocus={e=>e.target.select()}/><div className="viewer-controls"><button type="button" onClick={()=>void navigator.clipboard.writeText(token).catch(()=>setError('Copie a chave manualmente.'))}>Copiar chave</button><button type="button" onClick={()=>setToken('')}>Ocultar definitivamente</button></div></div>}
 {items.map(k=><article key={k.id}><span><strong>{k.label}</strong><small>{INTEGRATION_SCOPES[k.scope]} · {k.state==='active'?'Ativa':k.state==='expired'?'Expirada':'Revogada'} · Expira {new Date(k.expires_at).toLocaleString('pt-BR')}</small><small>{k.id}</small><small>Hoje: {k.requests_today}/1.000 consultas admitidas · Última: {k.last_seen?new Date(k.last_seen).toLocaleString('pt-BR'):'Nenhuma'}</small></span><button type="button" disabled={busy||k.state!=='active'||!!token} onClick={()=>{if(window.confirm('Revogar esta chave? A integração deixará de ter acesso.'))void mutate({operation:'revoke',id:k.id});}}>Revogar</button></article>)}
 <small>Limite de 20 chaves históricas por conta. Revogação não apaga registros antigos. Use somente dados sintéticos; o acesso externo ainda depende da proteção Vercel.</small></section><WebhookPanel onUnauthorized={onUnauthorized}/></>;
}
