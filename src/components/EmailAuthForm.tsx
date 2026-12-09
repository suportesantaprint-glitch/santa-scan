import { useState, type FormEvent } from 'react';
import { createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../firebase';
import { authErrorMessage } from '../utils/authErrors';

export function EmailAuthForm({ disabled, onBegin, onFinish }: { disabled: boolean; onBegin: () => boolean; onFinish: () => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled || !onBegin()) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (mode === 'reset') {
        try { await sendPasswordResetEmail(auth, email.trim()); }
        catch (err) {
          // Do not reveal whether an account exists.
          if (!(err && typeof err === 'object' && 'code' in err && err.code === 'auth/user-not-found')) throw err;
        }
        setMessage('Se houver uma conta vinculada a este e-mail, você receberá instruções para redefinir a senha.');
      } else if (mode === 'register') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        try { await sendEmailVerification(credential.user); } catch { /* The verification screen offers explicit resend. */ }
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      setPassword('');
    } catch (err) { setError(authErrorMessage(err)); }
    finally { setBusy(false); onFinish(); }
  }
  function changeMode(next: typeof mode) { setMode(next); setPassword(''); setError(''); setMessage(''); }
  return <form onSubmit={event => void submit(event)} className="space-y-3">
    <label className="block text-xs font-medium">E-mail
      <input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} disabled={busy || disabled} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-800" />
    </label>
    {mode !== 'reset' && <label className="block text-xs font-medium">Senha
      <input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={mode === 'register' ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} disabled={busy || disabled} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-800" />
    </label>}
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    {message && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p>}
    <button type="submit" disabled={busy || disabled} className="w-full px-4 py-3 rounded-lg bg-blue-700 text-white text-sm font-semibold disabled:opacity-50">{busy ? 'Processando...' : mode === 'register' ? 'Criar conta' : mode === 'reset' ? 'Recuperar senha' : 'Entrar com e-mail'}</button>
    <div className="flex flex-wrap justify-between gap-2 text-xs text-blue-700 dark:text-blue-300">
      {mode !== 'login' && <button type="button" disabled={busy || disabled} onClick={() => changeMode('login')}>Voltar ao login</button>}
      {mode !== 'register' && <button type="button" disabled={busy || disabled} onClick={() => changeMode('register')}>Criar conta</button>}
      {mode !== 'reset' && <button type="button" disabled={busy || disabled} onClick={() => changeMode('reset')}>Esqueci minha senha</button>}
    </div>
  </form>;
}
