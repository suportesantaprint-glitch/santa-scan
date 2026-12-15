import { auth } from '../platform';
import type { DocumentRecord } from '../types/santaScan';

export async function getAuthHeaders(): Promise<HeadersInit> {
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
  folderId?: string;
  file: Blob;
  fileName: string;
}): Promise<string> {
  if (params.file.size < 1 || params.file.size > 100 * 1024 * 1024) {
    throw new Error('O arquivo deve ter entre 1 byte e 100 MB.');
  }
  const headers = await getAuthHeaders();
  const mimeType = params.file.type.split(';')[0] || 'application/octet-stream';
  const url = `/api/uploads/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(params.docId)}/${params.versionNumber}`;
  const authorization = await fetch(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: params.fileName, fileSize: params.file.size, mimeType, folderId: params.folderId }),
    signal: AbortSignal.timeout(30000),
  });
  const policy = await parseResponse<{ url: string; fields: Record<string, string>; storagePath: string }>(authorization);
  const form = new FormData();
  Object.entries(policy.fields).forEach(([key, value]) => form.append(key, value));
  form.append('file', params.file, params.fileName);
  try {
    const response = await fetch(policy.url, { method: 'POST', body: form, signal: AbortSignal.timeout(300000) });
    if (!response.ok) throw new Error('Falha ao enviar o arquivo. Verifique as permissões de acesso e a conexão com o servidor.');
    return policy.storagePath;
  } catch (error) {
    await deleteUnreferencedUpload(policy.storagePath).catch(() => {});
    throw error;
  }
}

export async function getDocumentFileUrl(params: {
  workspaceId: string;
  docId: string;
  versionNumber: number;
}): Promise<string> {
  const headers = await getAuthHeaders();
  const url = `/api/files/${encodeURIComponent(params.workspaceId)}/${encodeURIComponent(params.docId)}/${params.versionNumber}`;
  const response = await fetch(url, { headers, cache: 'no-store' });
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
    { headers, cache: 'no-store' }
  );
  return parseResponse<{ found: number; documents: DocumentRecord[] }>(response);
}
