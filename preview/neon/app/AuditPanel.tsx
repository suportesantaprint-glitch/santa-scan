'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AUDIT_LABELS,auditExport,type AuditEvent} from '../lib/audit';
type Filter={kind:string;from:string;to:string;page:number};
const initial:Filter={kind:'all',from:'',to:'',page:1};
export function AuditPanel({onUnauthorized}:{onUnauthorized:()=>void}){
 const [draft,setDraft]=useState(initial),[filter,setFilter]=useState(initial);
 const [result,setResult]=useState<{filter:Filter;events:AuditEvent[];hasMore:boolean}|null>(null);
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const unauthorized=useRef(onUnauthorized);unauthorized.current=onUnauthorized;
 useEffect(()=>{
  const c=new AbortController();let active=true;setBusy(true);setResult(null);setError('');
  const params=new URLSearchParams({kind:filter.kind,from:filter.from,to:filter.to,page:String(filter.page)});
  void (async()=>{
   const r=await fetch('/api/audit?'+params,{cache:'no-store',signal:c.signal});
   if(r.status===401){if(active)unauthorized.current();return;}
   if(!r.ok){const d=await r.json();throw new Error(d.error||'Histórico indisponível.');}
   const data=await r.json() as {events:AuditEvent[];hasMore:boolean};
   if(active)setResult({filter,events:data.events,hasMore:data.hasMore});
  })().catch(e=>{if(active&&!c.signal.aborted)setError(e instanceof Error?e.message:'Falha na consulta.');}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;c.abort();};
 },[filter,revision]);
 const current=result?.filter===filter&&!busy?result:null;
 function apply(e:FormEvent){e.preventDefault();setFilter({...draft,page:1});}
 function exportPage(){
  if(!current)return;
  const blob=new Blob([auditExport(current.events,filter)],{type:'application/json'}),href=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=href;a.download='santa-scan-historico-pagina-'+filter.page+'.json';a.click();window.setTimeout(()=>URL.revokeObjectURL(href),1000);
 }
 return <section><div className="actions"><h2>Auditoria e governança</h2><button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Atualizar histórico</button></div>
 <p>Histórico individual de registros persistidos: pastas, documentos, processos, decisões e aceites. Não inclui login, leitura ou download. Datas dos filtros em UTC.</p>
 <form onSubmit={apply}>
  <label>Tipo de evento<select value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value}))}><option value="all">Todos</option>{Object.entries(AUDIT_LABELS).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></label>
  <div className="grid"><label>De<input type="date" min="2000-01-01" max="2099-12-31" value={draft.from} onChange={e=>setDraft(d=>({...d,from:e.target.value}))}/></label><label>Até<input type="date" min={draft.from||'2000-01-01'} max="2099-12-31" value={draft.to} onChange={e=>setDraft(d=>({...d,to:e.target.value}))}/></label></div>
  <div className="viewer-controls"><button disabled={busy}>Filtrar</button><button type="button" disabled={busy} onClick={()=>{setDraft({...initial});setFilter({...initial});}}>Limpar</button></div>
 </form>
 {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Consultando histórico…</p>}
 {current&&<><div className="actions"><p>Página {filter.page} · {current.events.length} registros</p><button type="button" disabled={!current.events.length} onClick={exportPage}>Exportar página JSON</button></div>
 <div className="audit-table"><table><caption>Eventos persistidos</caption><thead><tr><th scope="col">Data e hora (UTC)</th><th scope="col">Evento</th><th scope="col">Registro</th></tr></thead><tbody>{current.events.map(e=><tr key={e.event_id}><td><time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString('pt-BR',{timeZone:'UTC'})}</time></td><td>{AUDIT_LABELS[e.kind]||e.kind}</td><td>{e.title}<small>{e.entity_id}</small></td></tr>)}</tbody></table></div>
 {!current.events.length&&<p>Nenhum registro encontrado.</p>}
 <div className="viewer-controls"><button type="button" disabled={filter.page<=1} onClick={()=>setFilter(f=>({...f,page:f.page-1}))}>Anterior</button><button type="button" disabled={!current.hasMore} onClick={()=>setFilter(f=>({...f,page:f.page+1}))}>Próxima</button></div>
 <small>Exportação da página atual, não relatório completo. Limite de 100 páginas. A ordenação pode mudar com novos registros.</small>
 </>}
 </section>;
}
