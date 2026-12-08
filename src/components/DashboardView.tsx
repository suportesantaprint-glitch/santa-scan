import React from 'react';
import {
  ArrowRight,
  Database,
  FileText,
  GitBranch,
  PenTool,
  ScanLine,
  Shield,
} from 'lucide-react';
import {
  AuditLog,
  DocumentRecord,
  Folder,
  SignatureRequest,
  WorkflowInstance,
} from '../types/santaScan';
import { formatBytes, formatTimestamp } from '../utils/blobStore';
import { DocStatusText, WorkflowStatusText } from './StatusLabel';

interface DashboardViewProps {
  documents: DocumentRecord[];
  folders: Folder[];
  workflowInstances: WorkflowInstance[];
  signatureRequests: SignatureRequest[];
  auditLogs: AuditLog[];
  seeding: boolean;
  onSeedWorkspace: () => Promise<void>;
  onNavigate: (tab: 'ged' | 'capture' | 'bpm' | 'sign' | 'governance') => void;
  onSelectDocument: (doc: DocumentRecord) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  documents,
  folders,
  workflowInstances,
  signatureRequests,
  auditLogs,
  seeding,
  onSeedWorkspace,
  onNavigate,
  onSelectDocument,
}) => {
  const activeFlows = workflowInstances.filter((w) => w.status === 'em_andamento');
  const pendingSigs = signatureRequests.filter((s) => s.status === 'pendente');
  const totalBytes = documents.reduce((acc, d) => acc + (d.fileSize || 0), 0);
  const checkedOutCount = documents.filter((d) => Boolean(d.checkedOutBy)).length;

  const isEmpty = documents.length === 0 && folders.length === 0;

  // Group documents by folder department
  const deptCounts = folders.map((f) => {
    const count = documents.filter((d) => d.folderId === f.id).length;
    return { name: f.name, department: f.department, count };
  });

  const kpis = [
    {
      label: 'Documentos no GED',
      value: documents.length,
      detail: `${checkedOutCount} em check-out ativo`,
      icon: FileText,
      action: () => onNavigate('ged'),
    },
    {
      label: 'Processos BPM Ativos',
      value: activeFlows.length,
      detail: `${workflowInstances.length} protocolos totais`,
      icon: GitBranch,
      action: () => onNavigate('bpm'),
    },
    {
      label: 'Assinaturas Pendentes',
      value: pendingSigs.length,
      detail: `${signatureRequests.filter((s) => s.status === 'assinado').length} concluídas`,
      icon: PenTool,
      action: () => onNavigate('sign'),
    },
    {
      label: 'Volume Indexado',
      value: formatBytes(totalBytes),
      detail: `${folders.length} armários departamentais`,
      icon: Database,
      action: () => onNavigate('governance'),
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header / Empty Seed Callout */}
      {isEmpty && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Ambiente corporativo pronto para inicialização
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Carregue a estrutura modelo do Santa Scan (armários Financeiro, Jurídico e RH,
              tipos documentais com índices, fluxos BPM, tabela de temporalidade e
              envelopes de assinatura) ou inicie capturando seu primeiro documento.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={seeding}
              onClick={onSeedWorkspace}
              className="px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {seeding ? 'Carregando estrutura...' : 'Carregar Base Modelo Corporativa'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('capture')}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Capturar Documento
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.action}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-600/50 dark:hover:border-blue-500/50 rounded-xl p-5 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {kpi.label}
                </span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
                {kpi.value}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {kpi.detail}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Split: Active BPM Tasks + Recent Documents */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Documentos Recentes no Repositório GED
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Clique para abrir visualizador, metadados, versões e check-out
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('ged')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              Abrir GED
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {documents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhum documento publicado ainda. Utilize Captura &amp; OCR ou carregue a
              base modelo.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {documents.slice(0, 6).map((docItem) => (
                <button
                  key={docItem.id}
                  type="button"
                  onClick={() => onSelectDocument(docItem)}
                  className="w-full text-left px-6 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {docItem.title}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      <span className="font-mono">{docItem.code}</span>
                      <span aria-hidden="true">·</span>
                      <span>{docItem.docTypeName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">v{docItem.version}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatBytes(docItem.fileSize)}</span>
                    </div>
                  </div>
                  <DocStatusText status={docItem.status} />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Central de Tarefas BPM
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Processos aguardando parecer ou tramitação
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('bpm')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              Ver Fluxos
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {workflowInstances.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhum processo em andamento.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1">
              {workflowInstances.slice(0, 5).map((wf) => (
                <div
                  key={wf.id}
                  className="px-6 py-3.5 flex items-start justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {wf.docTitle}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                      <span className="font-mono">{wf.protocol}</span>
                      <span aria-hidden="true">·</span>
                      <span>Etapa: {wf.currentStepName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">SLA {wf.slaHours}h</span>
                    </div>
                  </div>
                  <WorkflowStatusText status={wf.status} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Split: Department Distribution + Audit Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Acervo por Armário Departamental
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('capture')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5" />
              Nova Captura
            </button>
          </div>
          {deptCounts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nenhuma pasta criada ainda.
            </p>
          ) : (
            <div className="space-y-3">
              {deptCounts.map((item) => {
                const pct =
                  documents.length > 0
                    ? Math.round((item.count / documents.length) * 100)
                    : 0;
                return (
                  <div key={item.name} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                        {item.name}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        {item.count} docs ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-700 dark:bg-blue-500 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Trilha de Auditoria Recente
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('governance')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Auditoria Completa
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
              Sem eventos registrados até o momento.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="px-6 py-3 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-slate-700 dark:text-slate-200 font-medium">
                      {log.action}
                    </span>
                    <span className="mx-2 text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-700 dark:text-slate-300 truncate">
                      {log.entityTitle}
                    </span>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {log.actorName} — {log.details}
                    </div>
                  </div>
                  <span className="text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums shrink-0">
                    {formatTimestamp(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
