export const rasterMimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif'] as const;

export function isRasterMime(mime: string): boolean {
  return rasterMimeTypes.some(type => type === mime.toLowerCase().trim());
}
export function adjustZoom(current: number, delta: number): number {
  return Number.isFinite(current) && Number.isFinite(delta) ? Math.max(25, Math.min(400, Math.round(current + delta))) : 100;
}
export function adjustRotation(current: number, delta: number): number {
  return Number.isFinite(current) && Number.isFinite(delta) ? ((Math.round((current + delta) / 90) * 90) % 360 + 360) % 360 : 0;
}
export function isSafeFileUrl(value: string, currentOrigin = globalThis.location?.origin): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    // The standalone Windows server is served over loopback HTTP, never arbitrary LAN HTTP.
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      currentOrigin === url.origin;
  } catch { return false; }
}
export function isSafePreviewUrl(value: string, mime: string): boolean {
  if (isSafeFileUrl(value)) return true;
  if (mime !== 'application/pdf' && !isRasterMime(mime)) return false;
  return value.toLowerCase().startsWith('data:' + mime.toLowerCase() + ';base64,');
}
