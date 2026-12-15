import { useState } from 'react';
import { auth } from '../firebase';

interface Report {
  folders: number; documents: number; invalidFolders: number; invalidRoles: number;
  invalidHierarchy: number; orphanDocuments: number; legacyLocalDocuments: number;
  invalidDocumentPaths: number; ownerWithoutActiveAdminMembership: number;
  folderLimitExceeded: boolean; documentScanIncomplete: boolean; compatible: boolean;
}
const checks: Array<{ key: keyof Report; label: string }> = [
  { key: 'invalidFolders', label: 'Pastas inválidas' },
  { key: 'invalidRoles', label: 'Permissões inválidas' },
  { key: 'invalidHierarchy', label: 'Hierarquias incompatíveis' },
  { key: 'orphanDocuments', label: 'Documentos órfãos' },
  { key: 'legacyLocalDocuments', label: 'Documentos sem arquivo central' },
  { key: 'invalidDocumentPaths', label: 'Caminhos de arquivo inválidos' },
  { key: 'ownerWithoutActiveAdminMembership', label: 'Proprietário sem vínculo administrativo ativo' },
  { key: 'folderLimitExceeded', label: 'Limite de pastas excedido' },
  { key: 'documentScanIncomplete', label: 'Inventário documental incompleto' },
];
export function GedAclPreflight({ workspaceId }: { workspaceId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    if (busy) return;
    setBusy(true); setError(''); setReport(null);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Sessão expirada.');
      const response = await fetch('/api/ged/' + encodeURIComponent(workspaceId) + '/preflight', {
        headers: { Authorization: 'Bearer ' + await user.getIdToken() }, cache: 'no-store',
      });
      if (!response.ok) throw new Error('Não foi possível executar a pré-validação.');
      setReport(await response.json() as Report);
    } catch (err) { setError(err instanceof Error ? err.message : 'Falha na consulta.'); }
    finally { setBusy(false); }
  }
  return <section className="border-t pt-4 space-y-2 text-xs">
    <h3 className="font-semibold">Compatibilidade das permissões</h3>
    <p className="text-slate-500">Inventário somente leitura, sem alterações nos documentos.</p>
    <button type="button" disabled={busy} onClick={() => void run()} className="w-full border rounded-lg px-3 py-2 font-medium disabled:opacity-50">{busy ? 'Verificando...' : 'Verificar compatibilidade'}</button>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {report && <div role="status" className="space-y-2">
      <strong className={report.compatible ? 'text-emerald-700' : 'text-amber-700'}>{report.compatible ? 'Inventário compatível' : 'Pendências encontradas'}</strong>
      <p>{report.folders} pastas · {report.documents} documentos verificados</p>
      {checks.map(check => <div key={check.key} className="flex justify-between gap-2"><span>{check.label}</span><span className={report[check.key] ? 'text-red-600 font-semibold' : 'text-slate-500'}>{typeof report[check.key] === 'boolean' ? (report[check.key] ? 'Sim' : 'Não') : String(report[check.key])}</span></div>)}
      <p className="text-slate-500">Este inventário não substitui backup, homologação nem validação do ambiente de produção.</p>
    </div>}
  </section>;
}
