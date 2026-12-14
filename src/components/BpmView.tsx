import { PageHeading } from './WorkspaceUi';
import React, { useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  DocumentRecord,
  DocumentType,
  PriorityLevel,
  UserRole,
  WorkflowDefinition,
  WorkflowInstance,
  WorkflowStatus,
  WorkflowStep,
  WorkspaceMember,
  WorkspaceNotification,
} from '../types/santaScan';
import {
  advanceWorkflowInstance,
  createWorkflowDefinition,
  markWorkspaceNotificationRead,
  startWorkflowInstance,
} from '../services/santaScanService';
import { formatTimestamp } from '../utils/blobStore';
import { WorkflowStatusText } from './StatusLabel';

interface BpmViewProps {
  workspaceId: string;
  workflows: WorkflowDefinition[];
  instances: WorkflowInstance[];
  documents: DocumentRecord[];
  docTypes: DocumentType[];
  currentUserId: string;
  currentUserName: string;
  currentUserRole: UserRole;
  isAdmin: boolean;
  members: WorkspaceMember[];
  notifications: WorkspaceNotification[];
  onRefresh: () => Promise<void>;
  onSelectDocument: (doc: DocumentRecord) => void;
}

export const BpmView: React.FC<BpmViewProps> = ({
  workspaceId,
  workflows,
  instances,
  documents,
  docTypes,
  currentUserId,
  currentUserName,
  currentUserRole,
  isAdmin,
  members,
  notifications,
  onRefresh,
  onSelectDocument,
}) => {
  const [subTab, setSubTab] = useState<'inbox' | 'designer'>('inbox');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkflowStatus>('all');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(
    instances[0]?.id || null
  );
  const [decisionComment, setDecisionComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [notificationError, setNotificationError] = useState<string | null>(null);

  // Start Process modal
  const [showStartModal, setShowStartModal] = useState(false);
  const [startWfId, setStartWfId] = useState(workflows[0]?.id || '');
  const [startDocId, setStartDocId] = useState(documents[0]?.id || '');
  const [startPriority, setStartPriority] = useState<PriorityLevel>('normal');
  const [startComment, setStartComment] = useState('');

  // Designer state
  const [wfCode, setWfCode] = useState('BPM-03');
  const [wfName, setWfName] = useState('');
  const [wfDesc, setWfDesc] = useState('');
  const [wfDocTypeId, setWfDocTypeId] = useState('');
  const [steps, setSteps] = useState<WorkflowStep[]>([
    { order: 1, name: 'Triagem & Conferência', assigneeRole: 'operador', slaHours: 12, requireComment: false },
    { order: 2, name: 'Aprovação Gerencial', assigneeRole: 'gestor', slaHours: 24, requireComment: true },
  ]);

  const filteredInstances = instances.filter((i) =>
    (statusFilter === 'all' || i.status === statusFilter) &&
    (i.status !== 'em_andamento' ||
      isAdmin ||
      (i.currentAssigneeId
        ? i.currentAssigneeId === currentUserId
        : i.currentAssigneeRole === currentUserRole))
  );

  const selectedInstance =
    filteredInstances.find((i) => i.id === selectedInstanceId) ||
    filteredInstances[0] ||
    null;

  const selectedTemplate = workflows.find((w) => w.id === selectedInstance?.workflowId);
  const canDecide = Boolean(selectedInstance) && (
    isAdmin ||
    (selectedInstance?.currentAssigneeId
      ? selectedInstance.currentAssigneeId === currentUserId
      : selectedInstance?.currentAssigneeRole === currentUserRole)
  );

  const handleDecision = async (decision: 'aprovado' | 'reprovado' | 'devolvido') => {
    if (!selectedInstance) return;
    setBusy(true);
    try {
      await advanceWorkflowInstance({
        workspaceId,
        instance: selectedInstance,
        workflow: selectedTemplate,
        decision,
        comment:
          decisionComment.trim() ||
          (decision === 'aprovado'
            ? 'Aprovado e encaminhado para próxima etapa.'
            : decision === 'devolvido'
            ? 'Devolvido para ajustes.'
            : 'Reprovado.'),
        actorId: currentUserId,
        actorName: currentUserName,
      });
      setDecisionComment('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleStartProcess = async (e: React.FormEvent) => {
    e.preventDefault();
    const wf = workflows.find((w) => w.id === (startWfId || workflows[0]?.id));
    const doc = documents.find((d) => d.id === (startDocId || documents[0]?.id));
    if (!wf || !doc) return;
    setBusy(true);
    try {
      const id = await startWorkflowInstance({
        workspaceId,
        workflow: wf,
        docRecord: doc,
        priority: startPriority,
        initialComment: startComment,
        requesterId: currentUserId,
        requesterName: currentUserName,
      });
      setShowStartModal(false);
      setStartComment('');
      setSelectedInstanceId(id);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim() || steps.length === 0) return;
    setBusy(true);
    try {
      await createWorkflowDefinition({
        workspaceId,
        code: wfCode.trim() || 'BPM',
        name: wfName.trim(),
        description: wfDesc.trim(),
        docTypeId: wfDocTypeId,
        steps: steps.map((s, idx) => ({ ...s, order: idx + 1 })),
        ownerId: currentUserId,
        ownerName: currentUserName,
      });
      setWfName('');
      setWfDesc('');
      setSubTab('inbox');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    setNotificationError(null);
    try {
      await markWorkspaceNotificationRead({ workspaceId, notificationId });
      await onRefresh();
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : 'Falha ao atualizar a notificação.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeading title="Pendências e aprovações" description="Veja o que aguarda uma decisão, acompanhe as etapas e encaminhe documentos aos responsáveis." />
      {/* Sub-navigation bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setSubTab('inbox')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'inbox'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Minhas tarefas ({instances.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('designer')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'designer'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Modelos de aprovação ({workflows.length})
          </button>
        </div>

        {notifications.some((notification) => !notification.read) && (
          <section
            aria-label="Notificações de tarefas e prazos"
            className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-4 space-y-2"
          >
            <h3 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              Avisos de tarefas e prazos
            </h3>
            {notifications.filter((notification) => !notification.read).slice(0, 5).map((notification) => (
              <div key={notification.id} className="flex items-start justify-between gap-3 text-xs">
                <div>
                  <p className="font-medium text-slate-900 dark:text-white">{notification.title}</p>
                  <p className="text-slate-600 dark:text-slate-300">{notification.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleMarkNotificationRead(notification.id)}
                  className="shrink-0 text-amber-800 dark:text-amber-200 underline"
                >
                  Marcar como lido
                </button>
              </div>
            ))}
          </section>
        )}
        {notificationError && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {notificationError}
          </p>
        )}

        <button
          type="button"
          disabled={workflows.length === 0 || documents.length === 0}
          onClick={() => {
            setStartWfId(workflows[0]?.id || '');
            setStartDocId(documents[0]?.id || '');
            setShowStartModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          Enviar para aprovação
        </button>
      </div>

      {subTab === 'inbox' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Process Inbox */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Documentos em aprovação
              </span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | WorkflowStatus)}
                className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200"
              >
                <option value="all">Todos</option>
                <option value="em_andamento">Em Andamento</option>
                <option value="aprovado">Aprovados</option>
                <option value="devolvido">Devolvidos</option>
                <option value="reprovado">Reprovados</option>
              </select>
            </div>

            {filteredInstances.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum processo encontrado nesta fila.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredInstances.map((inst) => {
                  const active = selectedInstance?.id === inst.id;
                  return (
                    <button
                      key={inst.id}
                      type="button"
                      onClick={() => setSelectedInstanceId(inst.id)}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                          {inst.protocol}
                        </span>
                        <WorkflowStatusText status={inst.status} />
                      </div>
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate mt-1">
                        {inst.docTitle}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-2">
                        <span>{inst.workflowName}</span>
                        <span aria-hidden="true">·</span>
                        <span>Etapa: {inst.currentStepName}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Active Process Detail & Tramitação */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
            {!selectedInstance ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Selecione um documento na lista para ver a etapa atual e decidir o próximo passo.
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold">{selectedInstance.protocol}</span>
                      <span aria-hidden="true">·</span>
                      <span>Prioridade: {selectedInstance.priority}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Prazo: {selectedInstance.slaHours}h</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Responsável: {members.find((member) => member.userId === selectedInstance.currentAssigneeId)?.displayName || selectedInstance.currentAssigneeRole}
                      {selectedInstance.slaDueAt
                        ? ` · Prazo: ${formatTimestamp(selectedInstance.slaDueAt)}`
                        : ''}
                    </p>
                    <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white mt-1">
                      {selectedInstance.workflowName}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        const doc = documents.find((d) => d.id === selectedInstance.docId);
                        if (doc) onSelectDocument(doc);
                      }}
                      className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline mt-1 cursor-pointer"
                    >
                      Documento vinculado: {selectedInstance.docCode} — {selectedInstance.docTitle}
                    </button>
                  </div>
                  <WorkflowStatusText status={selectedInstance.status} />
                </div>

                {/* Stage Stepper */}
                {selectedTemplate && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Esteira de Etapas
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {selectedTemplate.steps.map((step, idx) => {
                        const isCurrent =
                          selectedInstance.status === 'em_andamento' &&
                          idx === selectedInstance.currentStepIndex;
                        const isDone =
                          selectedInstance.status === 'aprovado' ||
                          idx < selectedInstance.currentStepIndex;
                        return (
                          <div
                            key={step.order}
                            className={`p-3 rounded-lg border text-xs ${
                              isCurrent
                                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                                : isDone
                                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40'
                            }`}
                          >
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {idx + 1}. {step.name}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                              Perfil: {step.assigneeRole} · Prazo: {step.slaHours}h
                              {step.assigneeId
                                ? ` · ${members.find((member) => member.userId === step.assigneeId)?.displayName || 'Responsável definido'}`
                                : ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Decision Box */}
                {(selectedInstance.status === 'em_andamento' ||
                  selectedInstance.status === 'devolvido') && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-3">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Registrar Parecer — Etapa Atual: {selectedInstance.currentStepName}
                    </h4>
                    <textarea
                      rows={3}
                      disabled={!canDecide}
                      value={decisionComment}
                      onChange={(e) => setDecisionComment(e.target.value)}
                      placeholder="Descreva seu parecer técnico, conferência ou justificativa..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white resize-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || !canDecide}
                        onClick={() => handleDecision('aprovado')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Aprovar &amp; Avançar
                      </button>
                      <button
                        type="button"
                        disabled={busy || !canDecide}
                        onClick={() => handleDecision('devolvido')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-900/50 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Devolver p/ Correção
                      </button>
                      <button
                        type="button"
                        disabled={busy || !canDecide}
                        onClick={() => handleDecision('reprovado')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 dark:text-red-200 bg-red-100 dark:bg-red-900/50 hover:bg-red-200 rounded-lg transition-colors cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reprovar
                      </button>
                    </div>
                    {!canDecide && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Esta etapa está atribuída a outro responsável ou perfil.
                      </p>
                    )}
                  </div>
                )}

                {/* Timeline History */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Histórico de Tramitação
                  </h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {selectedInstance.history.map((entry, idx) => (
                      <div key={idx} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {entry.stepName} · {entry.decision.toUpperCase()}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            {formatTimestamp(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{entry.comment}</p>
                        <div className="text-[11px] text-slate-400">
                          Responsável: {entry.actorName}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Designer View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Fluxos Configurados
            </h3>
            {workflows.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhum fluxo criado ainda.</p>
            ) : (
              <div className="space-y-3">
                {workflows.map((wf) => (
                  <div
                    key={wf.id}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs text-blue-700 dark:text-blue-400 font-semibold">
                        {wf.code}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {wf.steps.length} etapas
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {wf.name}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {wf.description}
                    </p>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      {wf.steps.map((s) => s.name).join(' → ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSaveTemplate}
            className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <GitBranch className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Modelar Novo Fluxo BPM
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Código
                </label>
                <input
                  type="text"
                  required
                  value={wfCode}
                  onChange={(e) => setWfCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nome do Fluxo
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Aprovação de Ordem de Compra"
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tipo Documental Associado
                </label>
                <select
                  value={wfDocTypeId}
                  onChange={(e) => setWfDocTypeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  <option value="">Qualquer documento</option>
                  {docTypes.map((dt) => (
                    <option key={dt.id} value={dt.id}>
                      {dt.code} — {dt.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  placeholder="Objetivo do processo..."
                  value={wfDesc}
                  onChange={(e) => setWfDesc(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Etapas Sequenciais &amp; SLAs
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSteps((prev) => [
                      ...prev,
                      {
                        order: prev.length + 1,
                        name: `Etapa ${prev.length + 1}`,
                        assigneeRole: 'gestor',
                        slaHours: 24,
                        requireComment: false,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar Etapa
                </button>
              </div>

              <div className="space-y-2">
                {steps.map((step, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800"
                  >
                    <input
                      type="text"
                      value={step.name}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s))
                        )
                      }
                      className="col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                    />
                    <select
                      value={step.assigneeRole}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) => {
                            if (i !== idx) return s;
                            const assigneeRole = e.target.value as UserRole;
                            const assignee = members.find((member) => member.userId === s.assigneeId);
                            return {
                              ...s,
                              assigneeRole,
                              assigneeId: assignee?.role === assigneeRole ? s.assigneeId : '',
                            };
                          })
                        )
                      }
                      className="col-span-2 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                    >
                      <option value="operador">Operador</option>
                      <option value="gestor">Gestor</option>
                      <option value="admin">Admin</option>
                      <option value="auditor">Auditor</option>
                    </select>
                    <select
                      value={step.assigneeId || ''}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, assigneeId: e.target.value } : s
                          )
                        )
                      }
                      className="col-span-3 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                    >
                      <option value="">Qualquer pessoa do perfil</option>
                      {members
                        .filter((member) => member.status === 'ativo' && member.role === step.assigneeRole)
                        .map((member) => (
                          <option key={member.userId} value={member.userId}>
                            {member.displayName}
                          </option>
                        ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={step.slaHours}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, slaHours: Number(e.target.value) || 24 } : s
                          )
                        )
                      }
                      className="col-span-2 px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={steps.length <= 1}
                      onClick={() =>
                        setSteps((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="col-span-1 p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              {busy ? 'Salvando...' : 'Publicar Modelo BPM'}
            </button>
          </form>
        </div>
      )}

      {/* Start Process Modal */}
      {showStartModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleStartProcess}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
              Iniciar Processo BPM
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Fluxo de Trabalho
              </label>
              <select
                value={startWfId}
                onChange={(e) => setStartWfId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Documento GED
              </label>
              <select
                value={startDocId}
                onChange={(e) => setStartDocId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Prioridade
              </label>
              <select
                value={startPriority}
                onChange={(e) => setStartPriority(e.target.value as PriorityLevel)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                <option value="baixa">Baixa</option>
                <option value="normal">Normal</option>
                <option value="alta">Alta</option>
                <option value="urgente">Urgente</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Observação Inicial
              </label>
              <input
                type="text"
                value={startComment}
                onChange={(e) => setStartComment(e.target.value)}
                placeholder="Despacho de abertura..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowStartModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                {busy ? 'Iniciando...' : 'Abrir Protocolo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
