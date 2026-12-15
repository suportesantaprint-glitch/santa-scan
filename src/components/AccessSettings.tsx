import React, { useState } from 'react';
import { KeyRound, Plus, Search, Users } from 'lucide-react';
import { Workspace, WorkspaceMember, UserRole } from '../types/santaScan';
import { createCompanyAccount, resetCompanyPassword } from '../services/authService';
import { updateWorkspaceSettings, upsertWorkspaceMember } from '../services/santaScanService';
import { Dialog, formatCnpj, roleDescriptions, roleNames } from './WorkspaceUi';

interface Props {
  workspace: Workspace; members: WorkspaceMember[]; currentUserId: string; currentUserName: string;
  isAdmin: boolean; onRefresh: () => Promise<void>;
}
export function UsersSettings({ workspace, members, currentUserId, currentUserName, isAdmin, onRefresh }: Props) {
  const [query, setQuery] = useState(''), [dialog, setDialog] = useState<'create' | WorkspaceMember | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [username, setUsername] = useState(''), [name, setName] = useState(''), [department, setDepartment] = useState('');
  const [role, setRole] = useState<UserRole>('operador'), [password, setPassword] = useState('');
  const visible = members.filter(m => `${m.displayName} ${m.username} ${m.department}`.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR')));
  const open = (value: typeof dialog) => { setDialog(value); setPassword(''); setError(''); };
  const close = () => { if (!busy) { setDialog(null); setPassword(''); setError(''); } };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (dialog === 'create') {
        await createCompanyAccount(workspace.id, { username: username.trim(), displayName: name.trim(), department: department.trim() || 'Geral', role, password });
        setMessage(`Acesso de ${name.trim()} criado. Para entrar, use o CNPJ ${formatCnpj(workspace.cnpj)}, o usuário cadastrado e a senha inicial.`);
        setUsername(''); setName(''); setDepartment(''); setRole('operador');
      } else if (dialog) {
        await resetCompanyPassword(workspace.id, dialog.userId, password);
        setMessage(`Senha de ${dialog.displayName} redefinida. Os acessos anteriores foram encerrados.`);
      }
      setPassword(''); setDialog(null); await onRefresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  };
  const update = async (member: WorkspaceMember, nextRole: UserRole, status: 'ativo' | 'suspenso') => {
    setBusy(true); setMessage(''); setError('');
    try {
      await upsertWorkspaceMember({ workspaceId: workspace.id, memberId: member.userId, displayName: member.displayName, department: member.department, role: nextRole, status, isNew: false, actorId: currentUserId, actorName: currentUserName });
      await onRefresh(); setMessage(`Acesso de ${member.displayName} atualizado.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível atualizar o acesso.'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-5">
    <div className="section-note"><Users size={20} className="shrink-0 text-blue-700" /><p><strong>Quem pode entrar nesta empresa?</strong><br />Cadastre uma pessoa ou um setor, como Financeiro. Todos usam o CNPJ da empresa e seu próprio usuário e senha.</p></div>
    {message && <p role="status" className="feedback-success">{message}</p>}
    {error && !dialog && <p role="alert" className="feedback-error">{error}</p>}
    <section className="surface overflow-hidden">
      <div className="table-toolbar">
        <div><h3 className="font-semibold">Usuários cadastrados <span className="count-pill">{members.length}</span></h3><p className="text-sm text-slate-500 mt-1">{members.filter(m => m.status === 'ativo').length} com acesso ativo</p></div>
        <div className="flex flex-wrap gap-3"><label className="search-field"><Search size={17} /><input aria-label="Buscar usuário ou setor" placeholder="Buscar nome, usuário ou setor" value={query} onChange={e => setQuery(e.target.value)} /></label>{isAdmin && <button className="btn-primary" onClick={() => open('create')}><Plus size={17} />Novo usuário ou setor</button>}</div>
      </div>
      <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Nome e usuário</th><th>Setor</th><th>Permissão</th><th>Situação</th>{isAdmin && <th>Senha</th>}</tr></thead><tbody>
        {visible.map(member => <tr key={member.userId}>
          <td><div className="font-semibold">{member.displayName} {member.userId === currentUserId && <span className="count-pill">Você</span>}</div><div className="text-slate-500 mt-1">Usuário: {member.username || '—'}</div></td>
          <td>{member.department}</td>
          <td>{isAdmin && member.userId !== currentUserId ? <select aria-label={`Permissão de ${member.displayName}`} disabled={busy} value={member.role} onChange={e => void update(member, e.target.value as UserRole, member.status)} className="field-input">{Object.entries(roleNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select> : roleNames[member.role]}</td>
          <td>{isAdmin && member.userId !== currentUserId ? <select aria-label={`Situação de ${member.displayName}`} disabled={busy} value={member.status} onChange={e => void update(member, member.role, e.target.value as 'ativo' | 'suspenso')} className="field-input"><option value="ativo">Ativo</option><option value="suspenso">Suspenso</option></select> : <span className={member.status === 'ativo' ? 'status-active' : 'count-pill'}>{member.status === 'ativo' ? 'Ativo' : 'Suspenso'}</span>}</td>
          {isAdmin && <td><button className="btn-text" onClick={() => open(member)}><KeyRound size={15} />Redefinir</button></td>}
        </tr>)}
        {!visible.length && <tr><td colSpan={isAdmin ? 5 : 4} className="text-center text-slate-500 py-10">Nenhum usuário corresponde à busca.</td></tr>}
      </tbody></table></div>
    </section>
    <details className="surface p-5"><summary className="font-medium cursor-pointer">O que cada permissão permite fazer?</summary><div className="grid gap-4 sm:grid-cols-2 mt-5">{Object.entries(roleNames).map(([key, label]) => <p key={key} className="text-sm text-slate-500 leading-relaxed"><strong className="text-slate-800 dark:text-slate-200">{label}</strong><br />{roleDescriptions[key as UserRole]}</p>)}</div></details>
    {dialog && <Dialog title={dialog === 'create' ? 'Novo usuário ou setor' : `Redefinir senha de ${dialog.displayName}`} onClose={close}>
      <form onSubmit={save} className="space-y-5">
        {dialog === 'create' && <>
          <label className="field-label">Nome da pessoa ou do setor<input className="field-input" required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="Ex.: Maria Silva ou Financeiro" /></label>
          <div className="grid sm:grid-cols-2 gap-4"><label className="field-label">Usuário para entrar<input className="field-input" required autoComplete="off" minLength={2} maxLength={80} value={username} onChange={e => setUsername(e.target.value)} placeholder="Ex.: maria.silva" /></label><label className="field-label">Setor<input className="field-input" maxLength={120} value={department} onChange={e => setDepartment(e.target.value)} placeholder="Ex.: Financeiro" /></label></div>
          <label className="field-label">Permissão<select className="field-input" value={role} onChange={e => setRole(e.target.value as UserRole)}>{Object.entries(roleNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><span className="field-help">{roleDescriptions[role]}</span></label>
        </>}
        <label className="field-label">{dialog === 'create' ? 'Senha inicial' : 'Nova senha'}<input className="field-input" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={password} onChange={e => setPassword(e.target.value)} /><span className="field-help">Use pelo menos 12 caracteres. Informe a senha ao responsável pelo acesso.</span></label>
        {dialog !== 'create' && <p className="text-sm text-slate-500">Os acessos anteriores desse usuário serão encerrados.</p>}
        {error && <p role="alert" className="feedback-error">{error}</p>}
        <div className="dialog-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={close}>Cancelar</button><button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Salvando...' : dialog === 'create' ? 'Criar acesso' : 'Salvar nova senha'}</button></div>
      </form>
    </Dialog>}
  </div>;
}

export function CompanySettings({ workspace, currentUserId, currentUserName, isAdmin, onRefresh }: Omit<Props, 'members'>) {
  const [name, setName] = useState(workspace.name), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  return <form className="surface max-w-3xl p-6 sm:p-8 space-y-6" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setMessage(''); setError('');
    try { await updateWorkspaceSettings({ workspaceId: workspace.id, name: name.trim(), cnpj: workspace.cnpj, plan: workspace.plan, actorId: currentUserId, actorName: currentUserName }); await onRefresh(); setMessage('Nome da empresa atualizado.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  }}>
    <div><h3 className="text-lg font-semibold">Identificação da empresa</h3><p className="text-sm text-slate-500 mt-2">Estes dados identificam a empresa e o acervo compartilhado por seus usuários.</p></div>
    <label className="field-label">Nome da empresa<input className="field-input" required readOnly={!isAdmin} maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field-label">CNPJ<input className="field-input bg-slate-50" readOnly value={formatCnpj(workspace.cnpj)} /><span className="field-help">É o CNPJ usado para entrar no sistema. A alteração deve ser feita pelo responsável pela implantação.</span></label>
    {message && <p role="status" className="feedback-success">{message}</p>}{error && <p role="alert" className="feedback-error">{error}</p>}
    {isAdmin && <button className="btn-primary" disabled={busy}>{busy ? 'Salvando...' : 'Salvar alterações'}</button>}
  </form>;
}
