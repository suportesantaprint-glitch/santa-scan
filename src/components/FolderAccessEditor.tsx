import { useState } from 'react';
import { auth } from '../platform';
import type { Folder, UserRole } from '../types/santaScan';

const options: { value: UserRole; label: string; description: string }[] = [
  { value: 'admin', label: 'Administrador', description: 'Acesso administrativo permanente.' },
  { value: 'gestor', label: 'Gestor', description: 'Consulta e operações permitidas ao perfil.' },
  { value: 'operador', label: 'Operador', description: 'Consulta e edição permitidas ao perfil.' },
  { value: 'auditor', label: 'Auditor', description: 'Consulta e confirmação de leitura.' },
];

export function FolderAccessEditor({ folder, onClose, onRefresh }: { folder: Folder; onClose: () => void; onRefresh: () => Promise<void> }) {
  const [expectedRoles] = useState(() => Array.isArray(folder.accessRoles) ? [...folder.accessRoles] : []);
  const [roles, setRoles] = useState<UserRole[]>(() => ['admin', ...expectedRoles.filter(role => role !== 'admin')]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save() {
    if (busy || saved) return;
    setBusy(true); setError('');
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Sessão expirada.');
      const response = await fetch('/api/ged/' + encodeURIComponent(folder.workspaceId) + '/folders/' + encodeURIComponent(folder.id) + '/access', {
        method: 'PATCH', headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessRoles: roles, expectedRoles }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Falha ao alterar permissões.');
      }
      setSaved(true);
      await onRefresh();
      onClose();
    } catch (err) { setError(err instanceof Error ? err.message : 'Falha ao atualizar.'); }
    finally { setBusy(false); }
  }

  return <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
    <form role="dialog" aria-modal="true" aria-labelledby="folder-access-title" className="bg-white dark:bg-slate-900 border rounded-xl w-full max-w-md p-6 space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <h3 id="folder-access-title" className="font-semibold">Permissões de {folder.name}</h3>
      <p className="text-xs text-slate-500">A alteração afeta documentos, módulos vinculados e subpastas. O acesso efetivo da subpasta é a interseção com as permissões da pasta principal.</p>
      {options.map(option => <label key={option.value} className="flex items-start gap-3 text-sm border rounded p-3">
        <input type="checkbox" checked={roles.includes(option.value)} disabled={busy || saved || option.value === 'admin'}
          onChange={event => setRoles(previous => event.target.checked ? [...previous, option.value] : previous.filter(role => role !== option.value))} />
        <span><strong>{option.label}</strong><span className="block text-xs text-slate-500">{option.description}</span></span>
      </label>)}
      {error && <p role="alert" className="text-xs text-red-600">{saved ? 'Permissões salvas, mas a atualização da tela falhou. ' : ''}{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={onClose} className="px-3 py-2 border rounded text-xs">{saved ? 'Fechar' : 'Cancelar'}</button>
        <button type="submit" disabled={busy || saved} className="px-3 py-2 bg-blue-700 text-white rounded text-xs disabled:opacity-50">Salvar permissões</button>
      </div>
    </form>
  </div>;
}
