import { useEffect, useState } from 'react';
import { auth } from '../firebase';

interface Receipt { uid: string; name: string; version: number; sha256: string; acknowledgedAt: string | null }
interface Report { version: number; sha256: string; own: Receipt | null; canReport: boolean; receipts: Receipt[]; truncated: boolean }

export function ReadingReceipts({ workspaceId, docId, version, sha256, blocked }: { workspaceId: string; docId: string; version: number; sha256: string; blocked: boolean }) {
  const [report, setReport] = useState<Report | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const url = '/api/ged/' + encodeURIComponent(workspaceId) + '/documents/' + encodeURIComponent(docId) + '/reading-receipts';
  async function request(signal?: AbortSignal, post = false) {
    const user = auth.currentUser;
    if (!user) throw new Error('Sessão expirada.');
    const response = await fetch(url, { signal, cache: 'no-store', method: post ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + await user.getIdToken(), ...(post ? { 'Content-Type': 'application/json' } : {}) },
      ...(post ? { body: JSON.stringify({ version, sha256, confirmed: true }) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível consultar confirmação.');
    return data;
  }
  useEffect(() => {
    const controller = new AbortController();
    setReport(null); setConfirmed(false); setMessage('Carregando confirmações...');
    void request(controller.signal).then(data => {
      if (!controller.signal.aborted) { setReport(data); setMessage(''); }
    }).catch(err => { if (!controller.signal.aborted) setMessage(err instanceof Error ? err.message : 'Falha na consulta.'); });
    return () => controller.abort();
  }, [url, version, sha256]);
  const current = report?.version === version && report.sha256.toLowerCase() === sha256.toLowerCase();
  async function acknowledge() {
    if (busy || blocked || !confirmed || !current) return;
    setBusy(true);
    try { await request(undefined, true); setReport(await request()); setConfirmed(false); setMessage('Confirmação registrada.'); }
    catch (err) { setMessage(err instanceof Error ? err.message : 'Falha ao confirmar leitura.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3 text-xs">
    <h3 className="font-semibold text-sm">Confirmação de leitura — versão {version}</h3>
    <p className="text-slate-500">Registro explícito de ciência desta versão. Não equivale a assinatura digital nem comprova compreensão do conteúdo.</p>
    {current && report.own ? <p className="text-emerald-700 dark:text-emerald-400">Leitura confirmada em {report.own.acknowledgedAt ? new Date(report.own.acknowledgedAt).toLocaleString('pt-BR') : 'registro pendente de data'}.</p> :
      <><label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={busy || blocked || !current} onChange={e => setConfirmed(e.target.checked)} /> Declaro que li esta versão do documento.</label>
      <button type="button" className="bg-blue-700 text-white rounded px-3 py-2 disabled:opacity-50" disabled={busy || blocked || !current || !confirmed} onClick={() => void acknowledge()}>Confirmar leitura</button></>}
    {current && report.canReport && <div className="space-y-2">
      <h4 className="font-semibold">Confirmações registradas nesta versão</h4>
      {report.receipts.length === 0 && <p>Nenhuma confirmação registrada.</p>}
      {report.receipts.map(r => <div key={r.uid} className="border rounded p-2"><strong>{r.name}</strong><p>{r.acknowledgedAt ? new Date(r.acknowledgedAt).toLocaleString('pt-BR') : 'Sem data'}</p></div>)}
      {report.truncated && <p>Exibindo até 100 registros; existem outras confirmações.</p>}
    </div>}
    <p role="status">{message}</p>
  </section>;
}
