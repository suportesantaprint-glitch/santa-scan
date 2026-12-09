'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { createAuthClient } from '@neon/auth/next';
import { IntegrationPanel } from './IntegrationPanel';
import { RetentionPanel } from './RetentionPanel';
import { AuditPanel } from './AuditPanel';
import { ProcessPanel } from './ProcessPanel';
import { DocumentViewer } from './DocumentViewer';
import { DocumentTextInput } from './DocumentTextInput';
const auth = createAuthClient();
type Folder = { id:string; name:string };
type Doc = { id:string; folder_id:string; title:string; file_name:string; size:number; indexed:boolean };
export default function Page() {
  const [ready,setReady]=useState(false);
  const [user,setUser]=useState<{email:string;emailVerified:boolean}|null>(null);
  const [mode,setMode]=useState<'login'|'register'|'verify'|'reset-request'|'reset-confirm'>('login');
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState('');
  const [folders,setFolders]=useState<Folder[]>([]),[docs,setDocs]=useState<Doc[]>([]);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [extracting,setExtracting]=useState(false);
  const [uploadKey,setUploadKey]=useState(0);
  const [viewId,setViewId]=useState<string|null>(null);
  const [query,setQuery]=useState('');
  const [appliedQuery,setAppliedQuery]=useState('');
  async function refresh(filter=appliedQuery) {
    const r=await fetch('/api/library?'+new URLSearchParams({q:filter}),{cache:'no-store'});
    if(!r.ok) { setViewId(null); setFolders([]); setDocs([]); if(r.status===401) setUser(null); throw new Error('Não foi possível consultar o GED.'); }
    const data=await r.json() as {folders:Folder[];documents:Doc[]};
    setFolders(data.folders);setDocs(data.documents);
  }
  async function session() {
    const {data,error}=await auth.getSession();
    if(error) throw new Error('Sessão indisponível.');
    const next=data?.user;
    if(next?.emailVerified){await refresh();setUser({email:next.email,emailVerified:true});}
    else {setUser(null);setFolders([]);setDocs([]);}
  }
  useEffect(()=>{void session().catch(()=>setMessage('Não foi possível carregar a sessão.')).finally(()=>setReady(true));},[]);
  async function submit(e:FormEvent) {
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    const address=email.trim();
    try{
      if(mode==='reset-request'){
        const {error}=await auth.emailOtp.requestPasswordReset({email:address});
        if(error)throw new Error('Não foi possível solicitar a recuperação. Tente novamente mais tarde.');
        setMode('reset-confirm');setCode('');setPassword('');
        setMessage('Se a conta existir, um código de recuperação será enviado.');
      }else if(mode==='reset-confirm'){
        const {error}=await auth.emailOtp.resetPassword({email:address,otp:code.trim(),password});
        if(error)throw new Error('Não foi possível redefinir a senha. Confira o código e a nova senha.');
        setMode('login');setCode('');setPassword('');setMessage('Senha redefinida. Entre novamente.');
      }else if(mode==='verify'){
        const {error}=await auth.emailOtp.verifyEmail({email:address,otp:code.trim()});
        if(error)throw new Error('Código inválido ou expirado.');
        setMode('login');setPassword('');setCode('');await session();setMessage('E-mail confirmado. Entre se necessário.');
      }else if(mode==='register'){
        const {error}=await auth.signUp.email({email:address,password,name:address.split('@')[0]});
        if(error)throw new Error('Não foi possível cadastrar. Confira os dados.');
        setMode('verify');setPassword('');setMessage('Informe o código enviado ao e-mail.');
      }else{
        const {error}=await auth.signIn.email({email:address,password});
        if(error)throw new Error('Não foi possível entrar. Confira os dados ou confirme o e-mail.');
        setPassword('');await session();
      }
    }catch(err){setMessage(err instanceof Error?err.message:'Falha na autenticação.');}finally{setBusy(false);}
  }
  function changeMode(next: typeof mode) {setMode(next);setPassword('');setCode('');setMessage('');}
  async function resend() {
    if(busy||!email.trim())return;
    setBusy(true);setMessage('');
    try {
      const result=mode==='reset-confirm'
        ? await auth.emailOtp.requestPasswordReset({email:email.trim()})
        : await auth.emailOtp.sendVerificationOtp({email:email.trim(),type:'email-verification'});
      if(result.error)throw new Error();
      setMessage('Se a conta estiver apta, um novo código será enviado.');
    }catch{setMessage('Não foi possível reenviar o código. Tente novamente mais tarde.');}
    finally{setBusy(false);}
  }
  async function google(){if(busy)return;setBusy(true);try{const {error}=await auth.signIn.social({provider:'google',callbackURL:window.location.origin});if(error)throw new Error('Google indisponível.');}catch{setMessage('Não foi possível entrar com Google.');}finally{setBusy(false);}}
  async function save(e:FormEvent<HTMLFormElement>,operation:string){e.preventDefault();if(busy||extracting)return;const form=e.currentTarget;const body=new FormData(form);body.set('operation',operation);setBusy(true);setMessage('');try{const r=await fetch('/api/library',{method:'POST',body});if(!r.ok){const d=await r.json();throw new Error(d.error||'Falha ao salvar.');}form.reset();if(operation==='document')setUploadKey(k=>k+1);await refresh();setMessage('Registro salvo.');}catch(err){setMessage(err instanceof Error?err.message:'Falha.');}finally{setBusy(false);}}
  async function search(e:FormEvent){
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    try{await refresh(query.trim());setAppliedQuery(query.trim());}
    catch{setMessage('Não foi possível pesquisar.');}
    finally{setBusy(false);}
  }
  async function clearSearch(){
    if(busy)return;setBusy(true);setMessage('');
    try{await refresh('');setQuery('');setAppliedQuery('');}
    catch{setMessage('Não foi possível limpar a pesquisa.');}
    finally{setBusy(false);}
  }
  async function logout(){setBusy(true);try{const {error}=await auth.signOut();if(error)throw new Error();setViewId(null);setUser(null);setFolders([]);setDocs([]);setQuery('');setAppliedQuery('');setMessage('');}catch{setMessage('Não foi possível sair.');}finally{setBusy(false);}}
  return <main><header><strong>SANTA SCAN</strong><small>Homologação · Neon · dados de teste</small></header>{!ready?<p>Carregando...</p>:!user?<section className="auth"><h1>Acesso de homologação</h1><p>Use somente contas e documentos de teste.</p><form onSubmit={submit}>
  <label>E-mail<input type="email" required maxLength={254} disabled={busy} value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/></label>
  {(mode==='verify'||mode==='reset-confirm')&&<label>Código de confirmação<input required disabled={busy} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/></label>}
  {(mode==='login'||mode==='register'||mode==='reset-confirm')&&<label>{mode==='reset-confirm'?'Nova senha':'Senha'}<input type="password" required disabled={busy} minLength={mode==='login'?undefined:8} value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==='login'?'current-password':'new-password'}/></label>}
  <button disabled={busy}>{busy?'Processando...':mode==='verify'?'Confirmar e-mail':mode==='register'?'Cadastrar':mode==='reset-request'?'Enviar código de recuperação':mode==='reset-confirm'?'Redefinir senha':'Entrar'}</button>
</form><div className="actions">
  {mode==='login'?<><button disabled={busy} onClick={()=>changeMode('register')}>Criar conta</button><button disabled={busy} onClick={()=>changeMode('reset-request')}>Esqueci minha senha</button><button disabled={busy} onClick={()=>changeMode('verify')}>Confirmar código</button><button disabled={busy} onClick={()=>void google()}>Google</button></>:<button disabled={busy} onClick={()=>changeMode('login')}>Voltar ao login</button>}
  {(mode==='verify'||mode==='reset-confirm')&&<button disabled={busy||!email.trim()} onClick={()=>void resend()}>Reenviar código</button>}
</div></section>:<><section><div className="actions"><h1>Repositório de documentos</h1><button onClick={()=>void logout()} disabled={busy||extracting}>Sair</button></div><p>{user.email} · ambiente individual</p><div className="stats"><div><strong>{folders.length}</strong> Pastas</div><div><strong>{docs.length}</strong> Documentos exibidos</div></div></section><div className="grid"><section><h2>Nova pasta</h2><form onSubmit={e=>save(e,'folder')}><label>Nome<input name="name" required maxLength={120}/></label><button disabled={busy}>Criar pasta</button></form><h3>Pastas</h3>{folders.map(f=><p key={f.id}>{f.name}</p>)}</section><section><h2>Enviar documento</h2><form onSubmit={e=>save(e,'document')}><label>Nome<input name="title" required maxLength={200}/></label><label>Pasta<select name="folder" required><option value="">Selecione</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><DocumentTextInput key={uploadKey} disabled={busy} onRunning={setExtracting}/><button disabled={busy||extracting||!folders.length}>Enviar</button></form></section></div><section><h2>Documentos</h2><form onSubmit={search}><label>Pesquisar por nome ou conteúdo<input type="search" value={query} maxLength={160} onChange={e=>setQuery(e.target.value)} disabled={busy} placeholder="Ex.: contrato, nota fiscal"/></label><div className="actions"><button disabled={busy}>Pesquisar</button><button type="button" disabled={busy} onClick={()=>void clearSearch()}>Limpar</button></div></form><p>{appliedQuery?'Resultados para: '+appliedQuery:'Documentos recentes'} · {docs.length} exibidos (máx. 100)</p>{docs.length?docs.map(d=><article key={d.id}><span><strong>{d.title}</strong><small>{folders.find(f=>f.id===d.folder_id)?.name||'Pasta'} · {d.file_name} · {d.indexed?'Texto indexado':'Sem texto informado'}</small></span><div className="viewer-controls"><button type="button" disabled={busy||extracting} onClick={()=>setViewId(d.id)}>Visualizar</button><a href={'/api/library/'+d.id}>Baixar</a></div></article>):<p>{appliedQuery?'Nenhum documento encontrado.':'Nenhum documento enviado.'}</p>}</section><ProcessPanel key={user.email} documents={docs} disabled={busy||extracting} onUnauthorized={()=>{setViewId(null);setUser(null);setDocs([]);setFolders([]);}}/><RetentionPanel key={'retention:'+user.email} onUnauthorized={()=>{setViewId(null);setUser(null);setDocs([]);setFolders([]);}}/><AuditPanel key={'audit:'+user.email} onUnauthorized={()=>{setViewId(null);setUser(null);setDocs([]);setFolders([]);}}/><IntegrationPanel key={'integration:'+user.email} onUnauthorized={()=>{setViewId(null);setUser(null);setDocs([]);setFolders([]);}}/>{viewId&&docs.some(d=>d.id===viewId)}&&<DocumentViewer key={viewId} id={viewId} onClose={()=>setViewId(null)}/>}</>}{message&&<p role="status" className="message">{message}</p>}<footer>Prévia isolada. Assinatura digital certificada, captura embarcada e permissões corporativas não disponíveis neste modo.</footer></main>;
}
