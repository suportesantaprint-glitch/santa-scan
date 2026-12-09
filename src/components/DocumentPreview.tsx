import { useState } from 'react';
import { getDocumentFileUrl } from '../services/fileService';
import { adjustZoom, adjustRotation, isSafeFileUrl } from '../utils/documentPreview';

export function OpenVersionFile({ workspaceId, docId, versionNumber, disabled = false }: {
  workspaceId: string; docId: string; versionNumber: number; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    if (busy || disabled) return;
    setError('');
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setError('Permita a abertura de uma nova aba e tente novamente.'); return; }
    tab.opener = null;
    setBusy(true);
    try {
      const url = await getDocumentFileUrl({ workspaceId, docId, versionNumber });
      if (!isSafeFileUrl(url)) throw new Error('Endereço temporário inválido.');
      if (tab.closed) return;
      tab.location.replace(url);
    } catch (err) {
      tab.close();
      setError(err instanceof Error ? err.message : 'Não foi possível abrir esta revisão.');
    } finally { setBusy(false); }
  }
  return <div className="space-y-1">
    <button type="button" disabled={busy || disabled} onClick={() => void open()} className="px-2 py-1 text-xs border rounded disabled:opacity-50">
      {busy ? 'Carregando...' : 'Abrir arquivo v' + versionNumber}
    </button>
    {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
  </div>;
}

export function ImagePreview({ src, title }: { src: string; title: string }) {
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const swapped = rotation === 90 || rotation === 270;
  const scale = zoom / 100;
  return <section className="flex flex-col gap-2 min-w-0 h-full">
    <div className="flex flex-wrap items-center gap-1 text-xs" aria-label="Controles de imagem">
      <button type="button" aria-label="Diminuir zoom" disabled={zoom <= 25 || failed} onClick={() => setZoom(v => adjustZoom(v, -25))} className="px-2 py-1 border rounded disabled:opacity-50">−</button>
      <span aria-live="polite" className="tabular-nums w-12 text-center">{zoom}%</span>
      <button type="button" aria-label="Aumentar zoom" disabled={zoom >= 400 || failed} onClick={() => setZoom(v => adjustZoom(v, 25))} className="px-2 py-1 border rounded disabled:opacity-50">+</button>
      <button type="button" aria-label="Girar à esquerda" disabled={failed} onClick={() => setRotation(v => adjustRotation(v, -90))} className="px-2 py-1 border rounded">↶</button>
      <button type="button" aria-label="Girar à direita" disabled={failed} onClick={() => setRotation(v => adjustRotation(v, 90))} className="px-2 py-1 border rounded">↷</button>
      <button type="button" onClick={() => { setZoom(100); setRotation(0); }} className="px-2 py-1 border rounded">Restaurar</button>
    </div>
    {failed ? <p role="alert" className="text-xs text-red-600">Não foi possível carregar a imagem.</p> :
      <div className="flex-1 min-h-48 overflow-auto rounded-lg border p-2 bg-slate-100 dark:bg-slate-950">
        <div className="relative mx-auto" style={size.width ? { width: (swapped ? size.height : size.width) * scale, height: (swapped ? size.width : size.height) * scale } : undefined}>
          <img src={src} alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)}
            onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
            style={size.width ? { position: 'absolute', left: '50%', top: '50%', width: size.width * scale, height: size.height * scale, maxWidth: 'none', transform: 'translate(-50%, -50%) rotate(' + rotation + 'deg)' } : { maxWidth: '100%' }} />
        </div>
      </div>}
  </section>;
}
