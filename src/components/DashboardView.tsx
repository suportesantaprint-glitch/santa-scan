import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Clock3, FileText, FolderOpen, Plus, ScanLine, Search, UploadCloud } from 'lucide-react';
import { DocumentRecord, Folder, SignatureRequest, WorkflowInstance, UserRole, WorkspaceNotification } from '../types/santaScan';
import { formatTimestamp } from '../utils/blobStore';
import { DocStatusText } from './StatusLabel';
import { PageHeading } from './WorkspaceUi';

interface Props {
  documents: DocumentRecord[]; folders: Folder[]; workflowInstances: WorkflowInstance[]; signatureRequests: SignatureRequest[];
  currentUserId: string; currentRole: UserRole; isAdmin: boolean; displayName: string;
  receivedScans: WorkspaceNotification[];
  onOpenScan: (notification: WorkspaceNotification) => Promise<void>;
  onNavigate: (tab: 'ged' | 'capture' | 'bpm' | 'sign' | 'governance') => void;
  onSelectDocument: (doc: DocumentRecord) => void; onSearch: (query: string) => void;
}
function ReceivedScans({ receivedScans, onOpenScan }: Pick<Props, 'receivedScans' | 'onOpenScan'>) {
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  async function open(notification: WorkspaceNotification) {
    if (opening) return;
    setError('');
    setOpening(notification.id);
    try {
      await onOpenScan(notification);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível abrir a digitalização.');
    } finally { setOpening(null); }
  }
  if (!receivedScans.length) return null;
  const visible = expanded ? receivedScans : receivedScans.slice(0, 3);
  return (
    <section className="surface overflow-hidden" aria-labelledby="received-scans-title">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <ScanLine size={20} className="text-blue-700 dark:text-blue-400" aria-hidden="true" />
        <h3 id="received-scans-title" className="font-semibold">Digitalizações recebidas</h3>
        <span className="count-pill" role="status">{receivedScans.length} <span className="sr-only">por abrir</span></span>
        {receivedScans.length > 3 && (
          <button type="button" className="btn-text ml-auto" aria-expanded={expanded} aria-controls="received-scans-list" onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Mostrar menos' : 'Ver todas'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="feedback-error mx-5 mb-4">{error}</p>}
      <ul id="received-scans-list" className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
        {visible.map(item => (
          <li key={item.id}>
            <button type="button" disabled={opening !== null} aria-busy={opening === item.id}
              className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:cursor-wait"
              onClick={() => void open(item)}>
              <span className="size-2 shrink-0 rounded-full bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
              <span className="flex-1 min-w-0">
                <span className="block break-words text-sm font-semibold">{item.title}</span>
                {item.message && item.message !== item.title && <span className="block break-words mt-1 text-sm">{item.message}</span>}
                <span className="block mt-1 text-xs text-slate-500 dark:text-slate-400">{formatTimestamp(item.createdAt)}</span>
              </span>
              <span className="text-sm font-semibold text-blue-700 dark:text-blue-400">{opening === item.id ? 'Abrindo…' : 'Abrir'}</span>
              <ArrowRight size={16} aria-hidden="true" className="shrink-0 text-blue-700 dark:text-blue-400" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const DashboardView: React.FC<Props> = ({ documents, folders, workflowInstances, signatureRequests, currentUserId, currentRole, isAdmin, displayName, onNavigate, onSelectDocument, onSearch, receivedScans, onOpenScan }) => {
  const [query, setQuery] = useState('');
  const tasks = workflowInstances.filter(w => w.status === 'em_andamento' && (isAdmin || (w.currentAssigneeId ? w.currentAssigneeId === currentUserId : w.currentAssigneeRole === currentRole)));
  const signatures = signatureRequests.filter(s => s.status === 'pendente');
  const recent = [...documents].sort((a, b) => {
    const date = (v: unknown) => typeof v === 'string' ? Date.parse(v) || 0 : typeof (v as any)?.toMillis === 'function' ? (v as any).toMillis() : 0;
    return date(b.updatedAt || b.createdAt) - date(a.updatedAt || a.createdAt);
  }).slice(0, 5);
  return <div className="space-y-7">
    <PageHeading eyebrow="Seu espaço de trabalho" title={`Olá, ${displayName.split(' ')[0]}.`} description="Guarde os documentos da empresa, encontre o que precisa e acompanhe as aprovações." />
    <ReceivedScans receivedScans={receivedScans} onOpenScan={onOpenScan} />
    <section className="surface p-6 sm:p-8">
      <div className="flex items-center gap-3 mb-5"><span className="rounded-xl p-3 bg-blue-50 dark:bg-blue-950 text-blue-700"><Search size={24} /></span><div><h3 className="text-lg font-semibold">Qual documento você procura?</h3><p className="text-sm text-slate-500 mt-1">Busque pelo nome, número ou por um trecho do conteúdo.</p></div></div>
      <form className="flex flex-col sm:flex-row gap-3" onSubmit={e => { e.preventDefault(); onSearch(query.trim()); }}><label className="search-field flex-1"><Search size={19} /><input aria-label="Buscar documentos" value={query} onChange={e => setQuery(e.target.value)} placeholder="Ex.: contrato, nota fiscal ou nome do cliente" /></label><button className="btn-primary">Buscar documentos<ArrowRight size={16} /></button></form>
    </section>
    <div className="grid sm:grid-cols-3 gap-4">
      {[
        { title: 'Adicionar documento', description: 'Envie arquivos ou digitalize pelo scanner.', icon: UploadCloud, tab: 'capture' as const, count: null },
        { title: 'Meus documentos', description: `${documents.length} documentos organizados em ${folders.length} pastas.`, icon: FolderOpen, tab: 'ged' as const, count: documents.length },
        { title: 'Pendências', description: tasks.length ? 'Veja os documentos que aguardam uma decisão.' : 'Suas tarefas de aprovação aparecem aqui.', icon: Clock3, tab: 'bpm' as const, count: tasks.length },
      ].map(item => <button key={item.tab} onClick={() => onNavigate(item.tab)} className="surface p-6 text-left hover:border-blue-400 transition-colors group"><div className="flex justify-between items-center mb-5"><item.icon size={24} className="text-blue-700 dark:text-blue-400" />{item.count !== null ? <span className="text-2xl font-semibold tabular-nums">{item.count}</span> : <Plus size={20} className="text-slate-400" />}</div><h3 className="font-semibold flex items-center justify-between gap-2">{item.title}<ArrowRight size={17} className="text-slate-400 group-hover:text-blue-700" /></h3><p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed mt-2">{item.description}</p></button>)}
    </div>
    <div className="grid xl:grid-cols-3 gap-6 items-start">
      <section className="surface xl:col-span-2 overflow-hidden">
        <div className="table-toolbar"><div><h3 className="font-semibold">Documentos recentes</h3><p className="text-sm text-slate-500 mt-1">Abra um documento para visualizar, baixar ou ver seu histórico.</p></div><button className="btn-text" onClick={() => onNavigate('ged')}>Ver todos<ArrowRight size={16} /></button></div>
        {recent.length ? <div className="divide-y divide-slate-100 dark:divide-slate-800">{recent.map(doc => <button key={doc.id} onClick={() => onSelectDocument(doc)} className="w-full flex items-center gap-4 p-5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"><span className="bg-slate-100 dark:bg-slate-800 rounded-lg p-3 text-slate-500"><FileText size={20} /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold truncate">{doc.title}</p><p className="text-xs text-slate-500 mt-1 truncate">{folders.find(f => f.id === doc.folderId)?.name || 'Documentos'} · {formatTimestamp(doc.updatedAt || doc.createdAt)}</p></div><span className="hidden sm:inline"><DocStatusText status={doc.status} /></span><ArrowRight size={17} className="text-slate-400 shrink-0" /></button>)}</div> : <div className="text-center px-6 py-12"><FileText size={32} className="mx-auto text-slate-300 mb-4" /><h4 className="font-semibold">Seu primeiro documento começa aqui</h4><p className="text-sm text-slate-500 mt-2 mb-5">Envie um PDF, uma imagem ou um arquivo digitalizado.</p><button className="btn-primary" onClick={() => onNavigate('capture')}><Plus size={17} />Adicionar documento</button></div>}
      </section>
      <section className="surface p-6 space-y-5">
        <div><h3 className="font-semibold">O que precisa de atenção</h3><p className="text-sm text-slate-500 mt-1">Acompanhe o próximo passo de cada documento.</p></div>
        {tasks.length ? tasks.slice(0, 3).map(task => <button key={task.id} onClick={() => onNavigate('bpm')} className="block w-full text-left border-l-2 border-amber-400 pl-3"><p className="text-sm font-semibold">{task.docTitle}</p><p className="text-xs text-slate-500 mt-1">{task.currentStepName} · prazo de {task.slaHours}h</p></button>) : <p className="flex gap-2 text-sm text-slate-500"><CheckCircle2 size={18} className="text-emerald-600 shrink-0" />Nenhuma aprovação pendente para seu acesso.</p>}
        <button className="flex items-center justify-between gap-3 w-full text-left rounded-lg bg-slate-50 dark:bg-slate-800 p-3" onClick={() => onNavigate('sign')}><div><p className="text-sm font-medium">Solicitações de assinatura</p><p className="text-xs text-slate-500 mt-1">{signatures.length} pendentes no acervo da empresa</p></div><ArrowRight size={17} className="shrink-0 text-slate-400" /></button>
      </section>
    </div>
    <div className="flex flex-col sm:flex-row gap-3 text-sm text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-5"><span className="font-medium text-slate-700 dark:text-slate-300">Como funciona</span><span>1. Adicione o arquivo</span><span aria-hidden="true" className="hidden sm:inline">→</span><span>2. Confira os dados e salve</span><span aria-hidden="true" className="hidden sm:inline">→</span><span>3. Encontre, compartilhe e acompanhe</span></div>
  </div>;
};
