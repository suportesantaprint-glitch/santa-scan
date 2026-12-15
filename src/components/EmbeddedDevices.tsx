import React, { useState } from 'react';
import { auth } from '../firebase';

const vendors = ['kyocera', 'ricoh', 'hp', 'konica', 'canon', 'xerox', 'generic'] as const;
type Vendor = typeof vendors[number];
interface Device { id: string; name: string; vendor: Vendor; model: string; status: 'active' | 'revoked' }
interface Props { workspaceId: string; isAdmin: boolean; onPair: (deviceId: string) => Promise<void>; busy: boolean }

export function EmbeddedDevices({ workspaceId, isAdmin, onPair, busy }: Props) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState<Vendor>('kyocera');
  const [model, setModel] = useState('');
  const [credential, setCredential] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const base = '/api/embedded/' + encodeURIComponent(workspaceId) + '/devices';
  async function request(path = '', init?: RequestInit) {
    const user = auth.currentUser;
    if (!user) throw new Error('Sessão expirada.');
    const response = await fetch(base + path, { ...init, cache: 'no-store', headers: {
      Authorization: 'Bearer ' + await user.getIdToken(),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    } });
    if (!response.ok) throw new Error('Operação recusada (HTTP ' + response.status + ').');
    return response;
  }
  async function refresh() {
    const result = await (await request()).json() as { devices: Device[] };
    setDevices(result.devices);
  }
  async function run(action: () => Promise<void>) {
    setLoading(true); setMessage('');
    try { await action(); } catch (err) { setMessage(err instanceof Error ? err.message : 'Falha na operação.'); }
    finally { setLoading(false); }
  }
  const disabled = busy || loading;
  return <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
    <h3 className="text-sm font-semibold">Aplicativos para multifuncionais</h3>
    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-5 dark:border-blue-900 dark:bg-blue-950/20 space-y-3">
      <h4 className="font-semibold">Konica Minolta bizhub</h4>
      <p className="text-sm text-slate-500">Abra o Santa Scan no navegador do painel: entre com CNPJ, usuário e senha, escolha a pasta e digitalize. Requer navegador e envio digitalizado habilitados na máquina.</p>
      <a href="/konica" target="_blank" rel="noopener noreferrer" className="btn-primary">Abrir app para bizhub</a>
    </div>
    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-5 dark:border-blue-900 dark:bg-blue-950/20 space-y-3">
      <h4 className="font-semibold">Ricoh MP 501</h4>
      <p className="text-sm text-slate-500">Inicie a digitalização pelo sistema com TWAIN de rede ou receba um PDF por pasta de rede. Escolha a pasta e, se quiser, envie o documento também para outra conta da empresa. As opções dependem da configuração do servidor.</p>
      <a href="/ricoh" target="_blank" rel="noopener noreferrer" className="btn-primary">Digitalizar com a Ricoh</a>
    </div>
    <details className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3"><summary className="text-sm font-medium cursor-pointer">Equipamentos com adaptador dedicado</summary>
    <p className="text-xs text-slate-500 mt-3">Cadastro e pareamento para integrações que usam adaptador homologado do fabricante.</p>
    <button type="button" disabled={disabled} onClick={() => void run(refresh)} className="border rounded-lg px-3 py-2 text-xs">Atualizar equipamentos</button>
    {isAdmin && <form className="flex flex-wrap gap-2 items-end" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        setCredential('');
        const data = await (await request('', { method: 'POST', body: JSON.stringify({ name, vendor, model }) })).json() as { id: string; secret: string };
        setCredential(data.id + '|' + data.secret);
        setName(''); setModel('');
        setMessage('Equipamento cadastrado. Guarde a credencial em local seguro; ela não será exibida novamente.');
        await refresh();
      });
    }}>
      <label className="text-xs">Nome<input required maxLength={100} value={name} disabled={disabled} onChange={e => setName(e.target.value)} className="block border rounded p-2" /></label>
      <label className="text-xs">Fabricante<select value={vendor} disabled={disabled} onChange={e => setVendor(e.target.value as Vendor)} className="block border rounded p-2">{vendors.map(v => <option key={v}>{v}</option>)}</select></label>
      <label className="text-xs">Modelo<input required maxLength={100} value={model} disabled={disabled} onChange={e => setModel(e.target.value)} className="block border rounded p-2" /></label>
      <button disabled={disabled} className="bg-blue-700 text-white rounded-lg px-3 py-2 text-xs">Cadastrar</button>
    </form>}
    {credential && <div className="space-y-2">
      <input type="password" aria-label="Credencial individual do equipamento" readOnly value={credential} className="w-full border rounded p-2" />
      <button type="button" className="border rounded p-2 text-xs" onClick={() => void run(async () => { await navigator.clipboard.writeText(credential); setMessage('Credencial copiada.'); })}>Copiar credencial</button>
      <button type="button" className="border rounded p-2 text-xs ml-2" onClick={() => setCredential('')}>Ocultar definitivamente</button>
    </div>}
    {devices.map(device => <div key={device.id} className="border rounded p-3 flex flex-wrap items-center gap-2 text-xs">
      <div className="flex-1 min-w-0"><strong>{device.name}</strong> — {device.vendor} {device.model} · {device.status === 'active' ? 'Ativo' : 'Revogado'}</div>
      <button type="button" disabled={disabled || device.status !== 'active'} className="border rounded p-2" onClick={() => void run(() => onPair(device.id))}>Parear captura</button>
      {isAdmin && device.status === 'active' && <button type="button" disabled={disabled} className="border rounded p-2 text-red-600" onClick={() => {
        if (window.confirm('Revogar a credencial deste equipamento?')) void run(async () => {
          await request('/' + device.id + '/revoke', { method: 'POST' }); await refresh();
        });
      }}>Revogar</button>}
    </div>)}
    <p role="status" className="text-xs text-slate-500">{message}</p>
    </details>
  </section>;
}
