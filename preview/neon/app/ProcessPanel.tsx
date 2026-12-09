'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
type Event={step:number;decision:'approve'|'reject'|'cancel';note:string;created_at:string};
type Process={id:string;title:string;document_id:string;document_title:string;steps:string[];events:Event[]};
const labels={approve:'Aprovada',reject:'Rejeitada',cancel:'Cancelada'};
function state(p:Process){const last=p.events.at(-1);return last?.decision==='reject'?'Rejeitado':last?.decision==='cancel'?'Cancelado':p.events.length===p.steps.length?'Concluído':'Em andamento';}
export function ProcessPanel({documents,disabled,onUnauthorized}:{documents:{id:string;title:string}[];disabled:boolean;onUnauthorized:()=>void}){
 const [items,setItems]=useState<Process[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[steps,setSteps]=useState(['Triagem','Revisão','Aprovação']),[selected,setSelected]=useState(''),[notes,setNotes]=useState<Record<string,string>>({});
 const active=useRef(false),lock=useRef(false),controller=useRef<AbortController|null>(null);
 async function refresh(signal:AbortSignal){
  const response=await fetch('/api/processes',{cache:'no-store',signal});
  if(response.status===401){if(active.current)onUnauthorized();throw new Error('Sessão expirada.');}
  if(!response.ok)throw new Error('Não foi possível consultar processos.');
  const data=await response.json() as {processes:Process[]};
  if(active.current&&!signal.aborted)setItems(data.processes);
 }
 useEffect(()=>{active.current=true;const c=new AbortController();controller.current=c;setBusy(true);void refresh(c.signal).catch(e=>{if(active.current&&!c.signal.aborted){setItems([]);setError(e.message);}}).finally(()=>{if(active.current&&!c.signal.aborted)setBusy(false);});return()=>{active.current=false;controller.current?.abort();};},[]);
 async function mutate(body:unknown){
  if(disabled||busy||lock.current)return false;
  lock.current=true;setBusy(true);setError('');const c=new AbortController();controller.current=c;
  try{const r=await fetch('/api/processes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:c.signal});
   if(r.status===401){if(active.current)onUnauthorized();return false;}
   if(!r.ok){const d=await r.json();throw new Error(d.error||'Operação indisponível.');}
   await refresh(c.signal);return true;
  }catch(e){if(active.current&&!c.signal.aborted){setError(e instanceof Error?e.message:'Falha na operação.');try{await refresh(c.signal);}catch{if(active.current)setItems([]);}}return false;}
  finally{lock.current=false;if(active.current&&!c.signal.aborted)setBusy(false);}
 }
 async function create(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const title=new FormData(form).get('title');if(await mutate({operation:'create',documentId:selected,title,steps})){form.reset();setSelected('');setSteps(['Triagem','Revisão','Aprovação']);}}
 const available=documents.filter(d=>!items.some(p=>p.document_id===d.id));
 return <section><h2>Processos e aprovações</h2><p>Fluxos individuais de homologação. A mesma conta registra as decisões; não substitui a aprovação entre colaboradores.</p>
  <form onSubmit={e=>void create(e)}>
   <label>Documento<select required value={selected} onChange={e=>setSelected(e.target.value)} disabled={busy||disabled}><option value="">Selecione</option>{available.map(d=><option value={d.id} key={d.id}>{d.title}</option>)}</select></label>
   <label>Nome do processo<input name="title" required maxLength={120} disabled={busy||disabled}/></label>
   {steps.map((step,i)=><label key={i}>Etapa {i+1}<input required maxLength={80} value={step} disabled={busy||disabled} onChange={e=>setSteps(old=>old.map((x,j)=>j===i?e.target.value:x))}/></label>)}
   <div className="viewer-controls"><button type="button" disabled={busy||disabled||steps.length>=5} onClick={()=>setSteps(s=>[...s,''])}>Adicionar etapa</button><button type="button" disabled={busy||disabled||steps.length<=1} onClick={()=>setSteps(s=>s.slice(0,-1))}>Remover última etapa</button></div>
   <button disabled={busy||disabled||!available.some(d=>d.id===selected)}>Iniciar processo</button>
  </form>
  {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Atualizando processos…</p>}
  {items.map(p=><article key={p.id} className="process-card"><div><h3>{p.title}</h3><small>{p.document_title} · {state(p)}</small>
   <ol>{p.steps.map((step,i)=>{const event=p.events.find(e=>e.step===i+1);return <li key={i}>{step} — {event?labels[event.decision]:state(p)==='Em andamento'&&p.events.length===i?'Etapa atual':'Pendente'}{event&&<small>{event.note||'Sem observação'} · {new Date(event.created_at).toLocaleString('pt-BR')}</small>}</li>;})}</ol>
   {state(p)==='Em andamento'&&<><label>Observação (obrigatória para rejeitar/cancelar)<input maxLength={500} value={notes[p.id]||''} disabled={busy||disabled} onChange={e=>setNotes(old=>({...old,[p.id]:e.target.value}))}/></label><div className="viewer-controls">{(['approve','reject','cancel'] as const).map(decision=><button key={decision} type="button" disabled={busy||disabled||(decision!=='approve'&&!notes[p.id]?.trim())} onClick={()=>void mutate({operation:'decide',processId:p.id,step:p.events.length+1,decision,note:notes[p.id]||''})}>{decision==='approve'?'Aprovar etapa':decision==='reject'?'Rejeitar':'Cancelar processo'}</button>)}</div></>}
   </div></article>)}
  {!items.length&&!busy&&<p>Nenhum processo iniciado.</p>}
 </section>;
}
