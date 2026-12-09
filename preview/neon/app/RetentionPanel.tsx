'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {RETENTION_MODES,RETENTION_STATES,type RetentionEvent,type RetentionMode,type RetentionRecord,type RetentionState} from '../lib/retention';
export function RetentionPanel({onUnauthorized}:{onUnauthorized:()=>void}){
 const [rows,setRows]=useState<RetentionRecord[]>([]),[status,setStatus]=useState<RetentionState|'all'>('all'),[selected,setSelected]=useState('');
 const [version,setVersion]=useState(0),[busy,setBusy]=useState(true),[error,setError]=useState(''),[truncated,setTruncated]=useState(false),[asOf,setAsOf]=useState('');
 const unauthorized=useRef(onUnauthorized);unauthorized.current=onUnauthorized;
 useEffect(()=>{
  const c=new AbortController();let active=true;setBusy(true);setError('');setRows([]);
  void (async()=>{const r=await fetch('/api/retention',{cache:'no-store',signal:c.signal});if(r.status===401){if(active)unauthorized.current();return;}
   if(!r.ok)throw new Error('Não foi possível consultar a temporalidade.');
   const data=await r.json() as {documents:RetentionRecord[];truncated:boolean;asOf:string};
   if(active){setRows(data.documents);setTruncated(data.truncated);setAsOf(data.asOf);setSelected(old=>data.documents.some(d=>d.id===old)?old:'');}
  })().catch(e=>{if(active&&!c.signal.aborted)setError(e.message);}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;c.abort();};
 },[version]);
 const current=rows.find(d=>d.id===selected);
 return <section><div className="actions"><h2>Temporalidade documental</h2><button type="button" disabled={busy} onClick={()=>{setSelected('');setVersion(v=>v+1);}}>Atualizar</button></div>
 <p>Classificação manual e revisão de prazos. Nenhum documento será excluído ou arquivado automaticamente. Datas em UTC; os prazos devem ser definidos conforme a política da organização.</p>
 {asOf&&<small>Data de referência: {asOf} (UTC).</small>}
 {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Consultando temporalidade…</p>}
 {!busy&&!error&&<>
 <div className="stats"><div><strong>{rows.filter(d=>d.state==='due').length}</strong> Revisão necessária</div><div><strong>{rows.filter(d=>d.state==='hold').length}</strong> Bloqueio de descarte</div></div>
 <label>Filtrar situação<select value={status} onChange={e=>{setStatus(e.target.value as RetentionState|'all');setSelected('');}}><option value="all">Todas</option>{Object.entries(RETENTION_STATES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 {truncated&&<p role="status">Lista limitada a 100 documentos; os contadores refletem somente a lista.</p>}
 {rows.filter(d=>status==='all'||d.state===status).map(d=><article key={d.id}><span><strong>{d.title}</strong><small>{RETENTION_STATES[d.state]}{d.policy?.retain_until?' · '+d.policy.retain_until:''}{d.policy?' · '+d.policy.category:''}</small></span><button type="button" aria-pressed={selected===d.id} onClick={()=>setSelected(selected===d.id?'':d.id)}>{selected===d.id?'Fechar':'Classificar / revisar'}</button></article>)}
 {!rows.some(d=>status==='all'||d.state===status)&&<p>Nenhum documento nesta situação.</p>}
 {current&&<RetentionEditor key={current.id+':'+(current.policy?.revision??0)} record={current} onUnauthorized={()=>unauthorized.current()} onChanged={()=>{setSelected('');setVersion(v=>v+1);}}/>}
 </>}
 </section>;
}
function RetentionEditor({record,onUnauthorized,onChanged}:{record:RetentionRecord;onUnauthorized:()=>void;onChanged:()=>void}){
 const [category,setCategory]=useState(record.policy?.category??''),[mode,setMode]=useState<RetentionMode>(record.policy?.mode??'dated'),[deadline,setDeadline]=useState(record.policy?.retain_until??''),[reason,setReason]=useState('');
 const [history,setHistory]=useState<RetentionEvent[]>([]),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef(false),lock=useRef(false),controller=useRef<AbortController|null>(null);
 useEffect(()=>{
  const c=new AbortController();active.current=true;controller.current=c;
  void (async()=>{const r=await fetch('/api/retention?document='+encodeURIComponent(record.id),{cache:'no-store',signal:c.signal});if(r.status===401){if(active.current&&!c.signal.aborted)onUnauthorized();return;}
   if(!r.ok)throw new Error('Histórico indisponível.');const data=await r.json() as {document:{history:RetentionEvent[]}};
   if(active.current&&!c.signal.aborted){setHistory(data.document.history);if((data.document.history[0]?.revision??0)!==(record.policy?.revision??0))throw new Error('Classificação alterada. Atualize a lista.');setLoaded(true);}
  })().catch(e=>{if(active.current&&!c.signal.aborted)setError(e.message);});
  return()=>{active.current=false;controller.current?.abort();};
 },[record.id,record.policy?.revision]);
 async function save(e:FormEvent){
  e.preventDefault();if(!loaded||busy||lock.current)return;
  lock.current=true;setBusy(true);setError('');const c=new AbortController();controller.current=c;
  try{const r=await fetch('/api/retention',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({documentId:record.id,expectedRevision:record.policy?.revision??0,category,mode,deadline:mode==='dated'?deadline:null,reason}),signal:c.signal});
   if(r.status===401){if(active.current)onUnauthorized();return;}if(!r.ok){const d=await r.json();throw new Error(d.error||'Falha ao salvar.');}
   if(active.current&&!c.signal.aborted)onChanged();
  }catch(e){if(active.current&&!c.signal.aborted)setError(e instanceof Error?e.message:'Falha ao salvar.');}
  finally{lock.current=false;if(active.current&&!c.signal.aborted)setBusy(false);}
 }
 return <div className="retention-editor"><h3>Revisar: {record.title}</h3>
 {error&&<p role="alert">{error}</p>}{!loaded&&!error&&<p role="status">Consultando revisões…</p>}
 <form onSubmit={e=>void save(e)}><label>Categoria<input required maxLength={80} value={category} onChange={e=>setCategory(e.target.value)} disabled={busy||!loaded}/></label>
 <label>Classificação<select value={mode} onChange={e=>setMode(e.target.value as RetentionMode)} disabled={busy||!loaded}>{Object.entries(RETENTION_MODES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 {mode==='dated'&&<label>Data de revisão do prazo<input type="date" required min="2000-01-01" max="2099-12-31" value={deadline} onChange={e=>setDeadline(e.target.value)} disabled={busy||!loaded}/></label>}
 {record.policy?.mode==='hold'&&mode!=='hold'&&<p role="status">A classificação anterior possuía bloqueio de descarte. Justifique expressamente a mudança. Nenhum arquivo será apagado.</p>}
 <label>Justificativa da classificação ou revisão<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy||!loaded}/></label>
 <button disabled={!loaded||busy||(record.policy?.revision??0)>=100}>Registrar revisão</button></form>
 <h3>Histórico de classificações</h3>{history.map(h=><article key={h.id}><span><strong>Revisão {h.revision} — {RETENTION_MODES[h.mode]}</strong><small>{h.category}{h.retain_until?' · '+h.retain_until:''} · {new Date(h.created_at).toLocaleString('pt-BR')}</small><p>{h.reason}</p></span></article>)}{loaded&&!history.length&&<p>Nenhuma classificação anterior.</p>}
 </div>;
}
