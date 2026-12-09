'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { createAuthClient } from '@neon/auth/next';
const auth = createAuthClient();
type Folder = { id:string; name:string };
type Doc = { id:string; folder_id:string; title:string; file_name:string; size:number };
export default function Page() {
  const [ready,setReady]=useState(false);
  const [user,setUser]=useState<{email:string;emailVerified:boolean}|null>(null);
  const [mode,setMode]=useState<'login'|'register'|'verify'>('login');
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState('');
  const [folders,setFolders]=useState<Folder[]>([]),[docs,setDocs]=useState<Doc[]>([]);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  async function refresh() {
    const r=await fetch('/api/library',{cache:'no-store'});
    if(!r.ok) throw new Error('Não foi possível consultar o GED.');
    const data=await r.json() as {folders:Folder[];documents:Doc[]};
    setFolders(data.folders);setDocs(data.documents);
  }
  async function session() {
    const {data,error}=await auth.getSession();
    if(error) throw new Error('Sessão indisponível.');
    const next=data?.user;
    if(next?.emailVerified){setUser({email:next.email,emailVerified:true});await refresh();}
    else {setUser(null);setFolders([]);setDocs([]);}
  }
  useEffect(()=>{void session().catch(()=>setMessage('Não foi possível carregar a sessão.')).finally(()=>setReady(true));},[]);
  async function submit(e:FormEvent) {
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    try{
      if(mode==='verify'){
        const {error}=await auth.emailOtp.verifyEmail({email,otp:code});
        if(error)throw new Error('Código inválido ou expirado.');
        setMode('login');setPassword('');await session();setMessage('E-mail confirmado. Entre se necessário.');
      }else if(mode==='register'){
        const {error}=await auth.signUp.email({email,password,name:email.split('@')[0]});
        if(error)throw new Error('Não foi possível cadastrar. Confira os dados.');
        setMode('verify');setPassword('');setMessage('Informe o código enviado ao e-mail.');
      }else{
        const {error}=await auth.signIn.email({email,password});
        if(error)throw new Error('Não foi possível entrar. Confira os dados ou confirme o e-mail.');
        setPassword('');await session();
      }
    }catch(err){setMessage(err instanceof Error?err.message:'Falha na autenticação.');}finally{setBusy(false);}
  }
  async function google(){if(busy)return;setBusy(true);try{const {error}=await auth.signIn.social({provider:'google',callbackURL:window.location.origin});if(error)throw new Error('Google indisponível.');}catch{setMessage('Não foi possível entrar com Google.');}finally{setBusy(false);}}
  async function save(e:FormEvent<HTMLFormElement>,operation:string){e.preventDefault();if(busy)return;const form=e.currentTarget;const body=new FormData(form);body.set('operation',operation);setBusy(true);setMessage('');try{const r=await fetch('/api/library',{method:'POST',body});if(!r.ok){const d=await r.json();throw new Error(d.error||'Falha ao salvar.');}form.reset();await refresh();setMessage('Registro salvo.');}catch(err){setMessage(err instanceof Error?err.message:'Falha.');}finally{setBusy(false);}}
  async function logout(){setBusy(true);try{const {error}=await auth.signOut();if(error)throw new Error();setUser(null);setFolders([]);setDocs([]);setMessage('');}catch{setMessage('Não foi possível sair.');}finally{setBusy(false);}}
  return <main><header><strong>SANTA SCAN</strong><small>Homologação · Neon · dados de teste</small></header>{!ready?<p>Carregando...</p>:!user?<section className="auth"><h1>Acesso de homologação</h1><p>Use somente contas e documentos de teste.</p><form onSubmit={submit}><label>E-mail<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/></label>{mode==='verify'?<label>Código<input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/></label>:<label>Senha<input type="password" required minLength={mode==='register'?8:undefined} value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==='register'?'new-password':'current-password'}/></label>}<button disabled={busy}>{mode==='verify'?'Confirmar e-mail':mode==='register'?'Cadastrar':'Entrar'}</button></form><div className="actions"><button disabled={busy} onClick={()=>{setMode(mode==='login'?'register':'login');setMessage('');setPassword('');}}>{mode==='login'?'Criar conta':'Voltar ao login'}</button><button disabled={busy} onClick={()=>setMode('verify')}>Confirmar código</button><button disabled={busy} onClick={()=>void google()}>Google</button></div></section>:<><section><div className="actions"><h1>Repositório de documentos</h1><button onClick={()=>void logout()} disabled={busy}>Sair</button></div><p>{user.email} · ambiente individual</p><div className="stats"><div><strong>{folders.length}</strong> Pastas</div><div><strong>{docs.length}</strong> Documentos</div></div></section><div className="grid"><section><h2>Nova pasta</h2><form onSubmit={e=>save(e,'folder')}><label>Nome<input name="name" required maxLength={120}/></label><button disabled={busy}>Criar pasta</button></form><h3>Pastas</h3>{folders.map(f=><p key={f.id}>{f.name}</p>)}</section><section><h2>Enviar documento</h2><form onSubmit={e=>save(e,'document')}><label>Nome<input name="title" required maxLength={200}/></label><label>Pasta<select name="folder" required><option value="">Selecione</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>Arquivo (até 1 MiB)<input name="file" type="file" required accept="application/pdf,image/png,image/jpeg"/></label><button disabled={busy||!folders.length}>Enviar</button></form></section></div><section><h2>Documentos</h2>{docs.length?docs.map(d=><article key={d.id}><span><strong>{d.title}</strong><small>{folders.find(f=>f.id===d.folder_id)?.name||'Pasta'} · {d.file_name}</small></span><a href={'/api/library/'+d.id}>Baixar</a></article>):<p>Nenhum documento enviado.</p>}</section></>}{message&&<p role="status" className="message">{message}</p>}<footer>Prévia isolada. BPM, OCR, assinatura, captura embarcada e permissões corporativas não disponíveis neste modo.</footer></main>;
}
