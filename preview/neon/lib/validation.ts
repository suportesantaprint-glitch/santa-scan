export const MAX_BYTES = 1048576;
export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function cleanName(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  return s && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s) ? s : null;
}
export function fileMime(bytes: Uint8Array): string | null {
  if (!bytes.length || bytes.length > MAX_BYTES) return null;
  if (bytes.length >= 5 && bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70 && bytes[4] === 45) return 'application/pdf';
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((n,i) => bytes[i] === n)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  return null;
}
export function safeFileName(name: string, mime: string): string {
  const extension = mime === 'application/pdf' ? '.pdf' : mime === 'image/png' ? '.png' : '.jpg';
  return (name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0,150) || 'documento') + extension;
}

export const MAX_INDEX_TEXT = 20000;
export function indexText(value: unknown): string | null {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' || value.length > MAX_INDEX_TEXT || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return null;
  return value.trim();
}
export function searchText(value: string | null): string | null {
  if (value === null || value.trim() === '') return '';
  return cleanName(value, 160);
}
