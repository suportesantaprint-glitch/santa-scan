import { auth } from '../firebase';
import type { DocumentRecord } from '../types/santaScan';

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) throw new Error('É necessário entrar para acessar arquivos.');
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error || `Falha no serviço de arquivos (${response.status}).`);
  }
  return payload as T;
}

export async function uploadDocumentFile(params: {
  workspaceId: string;
  docId: string;
  versionNumber: number;
  folderId: string;
  file: Blob;
  fileName: string;
}): Promise<string> {
  const headers = await getAuthHeaders();
  const form = new FormData();
  form.append('file', params.file, params.fileName);
  const url = `/api/files/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(params.docId)}/${params.versionNumber}`;
  const response = await fetch(url, { method: 'POST', headers: { ...headers, 'X-Folder-Id': params.folderId }, body: form });
  const result = await parseResponse<{ storagePath: string }>(response);
  return result.storagePath;
}

export async function getDocumentFileUrl(params: {
  workspaceId: string;
  docId: string;
  versionNumber: number;
}): Promise<string> {
  const headers = await getAuthHeaders();
  const url = `/api/files/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(params.docId)}/${params.versionNumber}`;
  const response = await fetch(url, { headers });
  const result = await parseResponse<{ url: string }>(response);
  return result.url;
}

export async function deleteUnreferencedUpload(storagePath: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch('/api/files/unreferenced', {
    method: 'DELETE',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ storagePath }),
  });
  await parseResponse<{ deleted: boolean }>(response);
}

export async function searchWorkspaceDocuments(params: {
  workspaceId: string;
  query: string;
  page: number;
  perPage: number;
  status?: string;
  docTypeId?: string;
  folderId?: string;
  onlyCheckedOut?: boolean;
}): Promise<{ found: number; documents: DocumentRecord[] }> {
  const headers = await getAuthHeaders();
  const queryParams = new URLSearchParams({
    q: params.query.trim() || '*',
    page: String(params.page),
    perPage: String(params.perPage),
  });
  if (params.status) queryParams.set('status', params.status);
  if (params.docTypeId) queryParams.set('docTypeId', params.docTypeId);
  if (params.folderId) queryParams.set('folderId', params.folderId);
  if (params.onlyCheckedOut) queryParams.set('onlyCheckedOut', 'true');

  const response = await fetch(
    `/api/search/${encodeURIComponent(params.workspaceId)}?${queryParams}`,
    { headers }
  );
  return parseResponse<{ found: number; documents: DocumentRecord[] }>(response);
}
