import React, { useState } from 'react';
import { changePassword } from '../services/authService';

export function PasswordSettings({ workspaceId }: { workspaceId: string }) {
  const [current, setCurrent] = useState(''), [next, setNext] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await changePassword(workspaceId, current, next); }
    catch (err) { setError(err instanceof Error ? err.message : 'Falha ao alterar senha.'); }
    finally { setBusy(false); setCurrent(''); setNext(''); }
  }}>
    <h3 className="text-sm font-semibold">Alterar minha senha</h3>
    <label className="block text-xs">Senha atual<input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} maxLength={256} className="mt-1 w-full px-3 py-2 border rounded-lg dark:bg-slate-800" /></label>
    <label className="block text-xs">Nova senha (mínimo 12 caracteres)<input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} minLength={12} maxLength={256} className="mt-1 w-full px-3 py-2 border rounded-lg dark:bg-slate-800" /></label>
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    <p className="text-xs text-slate-500">Após salvar, entre novamente com a nova senha.</p>
    <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg disabled:opacity-50">{busy ? 'Salvando...' : 'Alterar senha'}</button>
  </form>;
}
