import { setSession, signOut } from '../auth';
import { auth } from '../platform';

export async function loginWithCompany(credentials: { cnpj: string; username: string; password: string }) {
  const response = await fetch('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials), signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.token !== 'string') {
    throw new Error(payload.error || 'Serviço de acesso indisponível. Contate o administrador.');
  }
  setSession(payload);
}

async function accountRequest(path: string, data: unknown) {
  if (!auth.currentUser) throw new Error('Entre para gerenciar o acesso.');
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify(data), signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Falha ao gerenciar o acesso.');
  return payload;
}

export async function createCompanyAccount(workspaceId: string, data: {
  username: string; password: string; displayName: string; department: string; role: string;
}) {
  return accountRequest(`/api/auth/accounts/${encodeURIComponent(workspaceId)}`, data);
}

export async function changePassword(workspaceId: string, currentPassword: string, newPassword: string) {
  await accountRequest('/api/auth/password', { workspaceId, currentPassword, newPassword });
  await signOut(auth);
}

export async function resetCompanyPassword(workspaceId: string, userId: string, password: string) {
  return accountRequest(`/api/auth/accounts/${encodeURIComponent(workspaceId)}/${encodeURIComponent(userId)}/reset-password`, { password });
}
