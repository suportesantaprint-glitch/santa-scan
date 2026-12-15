export interface SessionData { uid: string; workspaceId: string; cnpj: string; username: string; displayName: string; role: string; department: string; }
export class User {
  uid: string; displayName: string; email = null; emailVerified = false; isAnonymous = false; tenantId: string; providerData = [];
  constructor(public data: SessionData, private token: string) { this.uid = data.uid; this.displayName = data.displayName; this.tenantId = data.workspaceId; }
  async getIdToken() { return this.token; }
  async getIdTokenResult() { return { claims: { santa_scan: true, workspaceId: this.data.workspaceId, cnpj: this.data.cnpj } }; }
}
const key = 'santa_scan_session';
const listeners = new Set<(user: User | null) => unknown>();
export const auth: { currentUser: User | null } = { currentUser: null };
let initialization: Promise<void> | undefined;
function emit() { for (const callback of listeners) Promise.resolve(callback(auth.currentUser)).catch(() => {}); }
export function setSession(data: { token: string; user: SessionData } | null) {
  auth.currentUser = data ? new User(data.user, data.token) : null;
  if (data) sessionStorage.setItem(key, JSON.stringify(data)); else sessionStorage.removeItem(key);
  emit();
}
async function restoreSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!saved?.token) return;
    const response = await fetch('/api/auth/session', { headers: { Authorization: `Bearer ${saved.token}` }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) { sessionStorage.removeItem(key); return; }
    const { user } = await response.json(); auth.currentUser = new User(user, saved.token);
  } catch { sessionStorage.removeItem(key); }
}
export function onAuthStateChanged(_auth: typeof auth, callback: (user: User | null) => unknown) {
  listeners.add(callback);
  initialization ||= restoreSession();
  initialization.then(() => { if (listeners.has(callback)) Promise.resolve(callback(auth.currentUser)).catch(() => {}); });
  return () => { listeners.delete(callback); };
}
export async function signOut(_auth: typeof auth) {
  const token = await auth.currentUser?.getIdToken();
  try { if (token) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) }); }
  finally { setSession(null); }
}
