export const MAX_FILE_SIZE = 100 * 1024 * 1024;
export const MAX_OCR_SIZE = 18 * 1024 * 1024;
export const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
export const STORAGE_PATH = /^workspaces\/([a-zA-Z0-9_-]{1,128})\/documents\/([a-zA-Z0-9_-]{1,128})\/versions\/([1-9]\d{0,2})\/[^/]+$/;

export function validFileTarget(workspaceId: string, docId: string, version: number) {
  return SAFE_ID.test(workspaceId) && SAFE_ID.test(docId) &&
    Number.isSafeInteger(version) && version >= 1 && version <= 999;
}

// Metadata-only revisions retain the last binary's path across document versions.
export function isDocumentStoragePath(value: unknown, workspaceId: string, docId: string): value is string {
  if (typeof value !== 'string') return false;
  const match = STORAGE_PATH.exec(value);
  return Boolean(match && match[1] === workspaceId && match[2] === docId);
}

export function normalizeOcrResult(value: Record<string, unknown>) {
  const str = (input: unknown, limit: number) => typeof input === 'string' ? input.slice(0, limit) : '';
  return {
    suggestedTitle: str(value.suggestedTitle, 200),
    suggestedDocTypeId: str(value.suggestedDocTypeId, 128),
    suggestedDocTypeName: str(value.suggestedDocTypeName, 120),
    ocrText: str(value.ocrText, 20000), summary: str(value.summary, 1000),
    tags: Array.isArray(value.tags) ? value.tags.filter((v) => typeof v === 'string').slice(0, 10).map((v) => v.slice(0, 40)) : [],
    extractedFields: Array.isArray(value.extractedFields) ? value.extractedFields.slice(0, 30).filter((f) => f && typeof f === 'object').map((f) => ({
      key: str(f.key, 80), label: str(f.label, 120), value: str(f.value, 2000),
    })).filter((f) => f.key && !['__proto__', 'constructor', 'prototype'].includes(f.key)) : [],
  };
}
