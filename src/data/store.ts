import { auth, setSession } from '../auth';
export const db = {}, functions = {};
type Reference = { path: string; id: string };
type Filter = { field: string; op: string; value: unknown };
type Constraint = { filter?: Filter; limit?: number };
type Query = Reference & { filters: Filter[]; limit: number };
export const doc = (_db: unknown, ...parts: string[]): Reference => { const path = parts.join('/'); return { path, id: path.split('/').at(-1)! }; };
export const collection = doc;
export const where = (field: string, op: string, value: unknown): Constraint => ({ filter: { field, op, value } });
export const limit = (count: number): Constraint => ({ limit: count });
export const query = (ref: Reference, ...constraints: Constraint[]): Query => ({ ...ref, filters: constraints.flatMap((c) => c.filter ? [c.filter] : []), limit: constraints.find((c) => c.limit)?.limit || 100 });
export const serverTimestamp = () => ({ __santaServerTime: true });
export class Timestamp {
  private constructor(private date: Date) {}
  static fromDate(date: Date) { return new Timestamp(date); }
  static now() { return new Timestamp(new Date()); }
  static fromMillis(value: number) { return new Timestamp(new Date(value)); }
  toDate() { return this.date; }
  toMillis() { return this.date.getTime(); }
  toJSON() { return this.date.toISOString(); }
}
async function request(path: string, body: unknown) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('É necessário entrar na empresa.');
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(30000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) { if (response.status === 401) setSession(null); throw new Error(payload.error || 'Não foi possível acessar o servidor.'); }
  return payload;
}
const snapshot = (id: string, data: any, exists = true) => ({ id, exists: () => exists, data: () => data });
export async function getDoc(ref: Reference) { const result = await request('/api/data/get', { path: ref.path }); return snapshot(ref.id, result.data, result.exists); }
export async function getDocs(q: Query) { const result = await request('/api/data/query', q); return { docs: result.documents.map((d: any) => snapshot(d.id, d.data)), empty: !result.documents.length }; }
export function writeBatch(_db: unknown) {
  const operations: any[] = [];
  return {
    set: (ref: Reference, data: unknown) => { operations.push({ type: 'set', path: ref.path, data }); },
    update: (ref: Reference, data: unknown) => { operations.push({ type: 'update', path: ref.path, data }); },
    delete: (ref: Reference) => { operations.push({ type: 'delete', path: ref.path }); },
    commit: () => request('/api/data/commit', { operations }),
  };
}
export async function setDoc(ref: Reference, data: unknown) { const batch = writeBatch(db); batch.set(ref, data); await batch.commit(); }
export async function updateDoc(ref: Reference, data: unknown) { const batch = writeBatch(db); batch.update(ref, data); await batch.commit(); }
export function httpsCallable<Input = any, Output = any>(_functions: unknown, name: string) {
  if (!['reindexWorkspaceDocuments', 'approveRetentionExpunge'].includes(name)) throw new Error('Operação inválida.');
  return async (data: Input): Promise<{ data: Output }> => request(`/api/functions/${name}`, data);
}
