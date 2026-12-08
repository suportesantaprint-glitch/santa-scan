import React, { useState } from 'react';
import {
  Clock,
  Download,
  FileCode,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import {
  AuditLog,
  DocTypeField,
  DocumentRecord,
  DocumentType,
  RetentionPolicy,
  UserRole,
  Workspace,
  WorkspaceMember,
} from '../types/santaScan';
import {
  createDocumentType,
  createRetentionPolicy,
  updateWorkspaceSettings,
  upsertWorkspaceMember,
  deleteDocumentRecord,
  reindexWorkspaceDocuments,
} from '../services/santaScanService';
import { formatTimestamp } from '../utils/blobStore';

interface GovernanceViewProps {
  workspace: Workspace;
  docTypes: DocumentType[];
  retentionPolicies: RetentionPolicy[];
  members: WorkspaceMember[];
  documents: DocumentRecord[];
  auditLogs: AuditLog[];
  currentUserId: string;
  currentUserName: string;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
}

export const GovernanceView: React.FC<GovernanceViewProps> = ({
  workspace,
  docTypes,
  retentionPolicies,
  members,
  documents,
  auditLogs,
  currentUserId,
  currentUserName,
  isAdmin,
  onRefresh,
}) => {
  const [subTab, setSubTab] = useState<'doctypes' | 'retention' | 'rbac' | 'audit'>('doctypes');
  const [busy, setBusy] = useState(false);
  const [expungeError, setExpungeError] = useState<string | null>(null);
  const [reindexMessage, setReindexMessage] = useState<string | null>(null);

  // DocType form
  const [dtCode, setDtCode] = useState('OC');
  const [dtName, setDtName] = useState('');
  const [dtDesc, setDtDesc] = useState('');
  const [dtRetentionId, setDtRetentionId] = useState('');
  const [dtFields, setDtFields] = useState<DocTypeField[]>([
    { key: 'numero_oc', label: 'Número da OC', type: 'text', required: true },
    { key: 'fornecedor', label: 'Fornecedor', type: 'text', required: true },
  ]);

  // Retention form
  const [retCode, setRetCode] = useState('TMP-04');
  const [retName, setRetName] = useState('');
  const [retCurrent, setRetCurrent] = useState(2);
  const [retInter, setRetInter] = useState(3);
  const [retDest, setRetDest] = useState<'eliminacao' | 'guarda_permanente'>('eliminacao');
  const [retBasis, setRetBasis] = useState('');

  // Member RBAC form
  const [memUid, setMemUid] = useState('');
  const [memName, setMemName] = useState('');
  const [memRole, setMemRole] = useState<UserRole>('operador');
  const [memDept, setMemDept] = useState('Financeiro');

  // Workspace Settings
  const [wsName, setWsName] = useState(workspace.name);
  const [wsCnpj, setWsCnpj] = useState(workspace.cnpj);

  // Audit search
  const [auditSearch, setAuditSearch] = useState('');

  const handleCreateDocType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dtName.trim()) return;
    setBusy(true);
    try {
      await createDocumentType({
        workspaceId: workspace.id,
        code: dtCode.trim() || 'DOC',
        name: dtName.trim(),
        description: dtDesc.trim(),
        retentionPolicyId: dtRetentionId,
        fields: dtFields,
        ownerId: currentUserId,
        ownerName: currentUserName,
      });
      setDtName('');
      setDtDesc('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retName.trim()) return;
    setBusy(true);
    try {
      await createRetentionPolicy({
        workspaceId: workspace.id,
        code: retCode.trim() || 'TMP',
        name: retName.trim(),
        currentYears: retCurrent,
        intermediateYears: retInter,
        finalDestination: retDest,
        legalBasis: retBasis.trim(),
        ownerId: currentUserId,
        ownerName: currentUserName,
      });
      setRetName('');
      setRetBasis('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memUid.trim() || !memName.trim()) return;
    setBusy(true);
    try {
      await upsertWorkspaceMember({
        workspaceId: workspace.id,
        memberId: memUid.trim(),
        displayName: memName.trim(),
        role: memRole,
        department: memDept.trim() || 'Geral',
        status: 'ativo',
        isNew: true,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      setMemUid('');
      setMemName('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateRole = async (m: WorkspaceMember, role: UserRole) => {
    setBusy(true);
    try {
      await upsertWorkspaceMember({
        workspaceId: workspace.id,
        memberId: m.userId,
        displayName: m.displayName,
        role,
        department: m.department,
        status: m.status,
        isNew: false,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await updateWorkspaceSettings({
        workspaceId: workspace.id,
        name: wsName,
        cnpj: wsCnpj,
        plan: workspace.plan,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleApproveExpunge = async (document: DocumentRecord) => {
    if (!isAdmin || document.status !== 'expurgo_pendente') return;
    if (!window.confirm(`Aprovar exclusão permanente de "${document.title}" e todas as versões?`)) {
      return;
    }
    setBusy(true);
    setExpungeError(null);
    try {
      await deleteDocumentRecord({
        workspaceId: workspace.id,
        docId: document.id,
        docTitle: document.title,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      await onRefresh();
    } catch (error) {
      setExpungeError(error instanceof Error ? error.message : 'Falha ao executar o expurgo aprovado.');
    } finally {
      setBusy(false);
    }
  };

  const handleReindex = async () => {
    setBusy(true);
    setReindexMessage(null);
    try {
      const count = await reindexWorkspaceDocuments(workspace.id);
      setReindexMessage(`${count} documento(s) enviados ao índice central.`);
    } catch (error) {
      setReindexMessage(error instanceof Error ? error.message : 'Falha ao reindexar documentos.');
    } finally {
      setBusy(false);
    }
  };

  const filteredLogs = auditLogs.filter((l) => {
    if (!auditSearch.trim()) return true;
    const q = auditSearch.toLowerCase();
    return `${l.action} ${l.entityTitle} ${l.actorName} ${l.details}`.toLowerCase().includes(q);
  });

  const handleExportAuditCsv = () => {
    const header = 'Data,Acao,Entidade,Titulo,Responsavel,Detalhes\n';
    const rows = filteredLogs
      .map((l) =>
        [
          formatTimestamp(l.createdAt),
          l.action,
          l.entityType,
          l.entityTitle,
          l.actorName,
          l.details,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SantaScan_Auditoria_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center gap-2">
        {[
          { id: 'doctypes', label: 'Tipos Documentais & Índices', icon: FileCode },
          { id: 'retention', label: 'Tabela de Temporalidade', icon: Clock },
          { id: 'rbac', label: 'Perfis RBAC & Organização', icon: Users },
          { id: 'audit', label: `Trilha de Auditoria (${auditLogs.length})`, icon: Shield },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
        {isAdmin && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReindex()}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {busy ? 'Processando...' : 'Reindexar busca'}
          </button>
        )}
      </div>
      {reindexMessage && (
        <p role="status" className="text-xs text-slate-600 dark:text-slate-300">
          {reindexMessage}
        </p>
      )}

      {subTab === 'doctypes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Tipos Documentais Cadastrados ({docTypes.length})
            </h3>
            <div className="space-y-3">
              {docTypes.map((dt) => (
                <div
                  key={dt.id}
                  className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {dt.code}
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      {dt.fields.length} índice(s)
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {dt.name}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {dt.description}
                  </p>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                    Índices: {dt.fields.map((f) => f.label).join(' · ')}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCreateDocType}
            className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Novo Tipo Documental &amp; Esquema de Índices
            </h3>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Código</label>
                <input
                  type="text"
                  required
                  value={dtCode}
                  onChange={(e) => setDtCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs text-slate-500 mb-1">Nome</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Ordem de Compra"
                  value={dtName}
                  onChange={(e) => setDtName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                Temporalidade Associada
              </label>
              <select
                value={dtRetentionId}
                onChange={(e) => setDtRetentionId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                <option value="">Sem regra vinculada</option>
                {retentionPolicies.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Descrição</label>
              <input
                type="text"
                value={dtDesc}
                onChange={(e) => setDtDesc(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Campos de Indexação
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDtFields((prev) => [
                      ...prev,
                      {
                        key: `campo_${prev.length + 1}`,
                        label: `Campo ${prev.length + 1}`,
                        type: 'text',
                        required: false,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs text-blue-700 dark:text-blue-400 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar Índice
                </button>
              </div>
              {dtFields.map((f, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    placeholder="chave"
                    value={f.key}
                    onChange={(e) =>
                      setDtFields((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x))
                      )
                    }
                    className="col-span-4 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    placeholder="Rótulo"
                    value={f.label}
                    onChange={(e) =>
                      setDtFields((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                      )
                    }
                    className="col-span-5 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  />
                  <select
                    value={f.type}
                    onChange={(e) =>
                      setDtFields((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? { ...x, type: e.target.value as DocTypeField['type'] }
                            : x
                        )
                      )
                    }
                    className="col-span-2 px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  >
                    <option value="text">Texto</option>
                    <option value="currency">R$</option>
                    <option value="date">Data</option>
                    <option value="number">Num</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setDtFields((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              {busy ? 'Salvando...' : 'Cadastrar Tipo Documental'}
            </button>
          </form>
        </div>
      )}

      {subTab === 'retention' && (
        <>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Tabela de Temporalidade Documental
              </h3>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-4">Código / Série</th>
                  <th className="py-2.5 px-4">Corrente</th>
                  <th className="py-2.5 px-4">Intermediária</th>
                  <th className="py-2.5 px-4">Destinação Final</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {retentionPolicies.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {r.code} — {r.name}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{r.legalBasis}</div>
                    </td>
                    <td className="py-3 px-4 tabular-nums">{r.currentYears} anos</td>
                    <td className="py-3 px-4 tabular-nums">{r.intermediateYears} anos</td>
                    <td className="py-3 px-4">
                      {r.finalDestination === 'guarda_permanente'
                        ? 'Guarda Permanente'
                        : 'Eliminação Segura'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreateRetention}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Nova Regra de Temporalidade
            </h3>
            <div className="grid grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Código"
                value={retCode}
                onChange={(e) => setRetCode(e.target.value)}
                className="px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
              <input
                type="text"
                required
                placeholder="Nome da Série Documental"
                value={retName}
                onChange={(e) => setRetName(e.target.value)}
                className="col-span-2 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  Guarda Corrente (anos)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={retCurrent}
                  onChange={(e) => setRetCurrent(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  Intermediária (anos)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={retInter}
                  onChange={(e) => setRetInter(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Destinação Final</label>
              <select
                value={retDest}
                onChange={(e) =>
                  setRetDest(e.target.value as 'eliminacao' | 'guarda_permanente')
                }
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                <option value="eliminacao">Eliminação Segura</option>
                <option value="guarda_permanente">Guarda Permanente</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                Base Legal / Norma
              </label>
              <input
                type="text"
                placeholder="Ex: LGPD Art. 16 / Lei 8.159/91"
                value={retBasis}
                onChange={(e) => setRetBasis(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              {busy ? 'Salvando...' : 'Adicionar Regra'}
            </button>
          </form>
        </div>
        {isAdmin && (
          <section className="mt-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Aprovação de Expurgo ({documents.filter((document) => document.status === 'expurgo_pendente').length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                A exclusão dos binários e metadados só ocorre após aprovação explícita.
              </p>
            </div>
            {expungeError && (
              <p role="alert" className="px-5 py-3 text-xs text-red-700 dark:text-red-300">
                {expungeError}
              </p>
            )}
            {documents.filter((document) => document.status === 'expurgo_pendente').length === 0 ? (
              <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
                Nenhum documento aguarda aprovação.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {documents.filter((document) => document.status === 'expurgo_pendente').map((document) => (
                  <div key={document.id} className="flex items-center justify-between gap-4 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-900 dark:text-white">
                        {document.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {document.code} · prazo {document.retentionUntil}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApproveExpunge(document)}
                      className="shrink-0 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:bg-red-950/40 dark:text-red-300"
                    >
                      {busy ? 'Processando...' : 'Aprovar exclusão'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </>
      )}

      {subTab === 'rbac' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Controle de Acesso &amp; Perfis RBAC ({members.length})
              </h3>
              <span className="text-xs font-mono text-slate-400">
                Tenant: {workspace.id}
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-4">Colaborador</th>
                  <th className="py-2.5 px-4">Departamento</th>
                  <th className="py-2.5 px-4">Perfil RBAC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {m.displayName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">{m.userId}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {m.department}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        disabled={!isAdmin || busy}
                        value={m.role}
                        onChange={(e) => handleUpdateRole(m, e.target.value as UserRole)}
                        className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                      >
                        <option value="admin">Administrador</option>
                        <option value="gestor">Gestor Aprovador</option>
                        <option value="operador">Operador GED</option>
                        <option value="auditor">Auditor (Somente Leitura)</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleSaveOrg}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Dados da Organização
              </h3>
              <input
                type="text"
                required
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                placeholder="Nome da Organização"
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={wsCnpj}
                onChange={(e) => setWsCnpj(e.target.value)}
                placeholder="CNPJ"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
              {isAdmin && (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  Atualizar Organização
                </button>
              )}
            </form>

            {isAdmin && (
              <form
                onSubmit={handleAddMember}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Vincular Usuário ao Workspace
                </h3>
                <input
                  type="text"
                  required
                  placeholder="UID do Usuário"
                  value={memUid}
                  onChange={(e) => setMemUid(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Nome Completo"
                  value={memName}
                  onChange={(e) => setMemName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={memRole}
                    onChange={(e) => setMemRole(e.target.value as UserRole)}
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  >
                    <option value="operador">Operador GED</option>
                    <option value="gestor">Gestor Aprovador</option>
                    <option value="auditor">Auditor</option>
                    <option value="admin">Administrador</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Departamento"
                    value={memDept}
                    onChange={(e) => setMemDept(e.target.value)}
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  Adicionar Membro
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="text"
              placeholder="Filtrar eventos por ação, documento ou usuário..."
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
            <button
              type="button"
              onClick={handleExportAuditCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-4">Data / Hora</th>
                  <th className="py-2.5 px-4">Evento</th>
                  <th className="py-2.5 px-4">Registro</th>
                  <th className="py-2.5 px-4">Responsável</th>
                  <th className="py-2.5 px-4">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                      {log.entityTitle}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                      {log.actorName}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                      {log.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
