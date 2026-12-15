import { useState } from 'react';
import { sendEmailVerification, reload, signOut, type User } from 'firebase/auth';
import { auth } from '../firebase';
import { authErrorMessage } from '../utils/authErrors';

export function VerifyEmailScreen({ user }: { user: User }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function action(kind: 'resend' | 'check' | 'logout') {
    if (busy || auth.currentUser?.uid !== user.uid) return;
    setBusy(true); setMessage(''); setError('');
    try {
      if (kind === 'logout') { await signOut(auth); return; }
      if (kind === 'resend') { await sendEmailVerification(user); setMessage('E-mail de confirmação solicitado. Confira sua caixa de entrada.'); return; }
      await reload(user);
      if (auth.currentUser?.uid !== user.uid) return;
      if (!user.emailVerified) { setMessage('E-mail ainda não confirmado. Abra o link recebido e tente novamente.'); return; }
      await user.getIdToken(true);
      if (auth.currentUser?.uid === user.uid) window.location.reload();
    } catch (err) { setError(authErrorMessage(err)); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950">
    <section className="w-full max-w-md p-6 border rounded-xl bg-white dark:bg-slate-900 space-y-4">
      <h1 className="text-xl font-bold">Confirme seu e-mail</h1>
      <p className="text-sm break-all">Acesse o link de verificação enviado para {user.email}. O repositório só será liberado após a confirmação.</p>
      {message && <p role="status" className="text-xs">{message}</p>}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <button type="button" disabled={busy} onClick={() => void action('check')} className="w-full p-3 bg-blue-700 text-white rounded-lg disabled:opacity-50">Já confirmei meu e-mail</button>
      <button type="button" disabled={busy} onClick={() => void action('resend')} className="w-full p-2 border rounded-lg">Reenviar confirmação</button>
      <button type="button" disabled={busy} onClick={() => void action('logout')} className="w-full p-2 text-sm">Sair</button>
    </section>
  </main>;
}
