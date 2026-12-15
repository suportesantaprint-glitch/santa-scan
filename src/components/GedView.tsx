import { GedAclPreflight } from './GedAclPreflight';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Folder as FolderIcon,
  FolderPlus,
  Lock,
  Plus,
  Search,
} from 'lucide-react';
import {
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  Folder,
  RetentionPolicy,
  UserRole,
} from '../types/santaScan';
import { createFolder } from '../services/santaScanService';
import { FolderAccessEditor } from './FolderAccessEditor';
import { searchWorkspaceDocuments } from '../services/fileService';
import { formatBytes, formatTimestamp } from '../utils/blobStore';
import { CheckoutLockText, DocStatusText, SignatureStatusText } from './StatusLabel';

interface GedViewProps {
  workspaceId: string;
  isAdmin: boolean;
  folders: Folder[];
  documents: DocumentRecord[];
  docTypes: DocumentType[];
  retentionPolicies: RetentionPolicy[];
  currentUserId: string;
  currentUserName: string;
  onSelectDocument: (doc: DocumentRecord) => void;
  onGoToCapture: () => void;
  onRefresh: () => Promise<void>;
}

export const GedView: React.FC<GedViewProps> = ({
  workspaceId,
  isAdmin,
  folders,
  documents,
  docTypes,
  retentionPolicies,
  currentUserId,
  currentUserName,
  onSelectDocument,
  onGoToCapture,
  onRefresh,
}) => {
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [editingAccess, setEditingAccess] = useState(false);
  const selectedFolder = folders.find(folder => folder.id === selectedFolderId);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DocumentStatus>('all');
  const [docTypeFilter, setDocTypeFilter] = useState<string>('all');
  const [onlyCheckedOut, setOnlyCheckedOut] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const searchScope = useMemo(() => ({workspaceId, currentUserId, folders, documents, searchQuery, searchPage, statusFilter, docTypeFilter, selectedFolderId, onlyCheckedOut}), [workspaceId, currentUserId, folders, documents, searchQuery, searchPage, statusFilter, docTypeFilter, selectedFolderId, onlyCheckedOut]);
  const [centralResult, setCentralResult] = useState<{scope: typeof searchScope; documents: DocumentRecord[]; found: number} | null>(null);
  const currentResult = centralResult?.scope === searchScope ? centralResult : null;
  const searchResults = currentResult?.documents ?? null;
  const searchResultCount = currentResult?.found ?? 0;
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // Create folder modal
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [parentFolderId, setParentFolderId] = useState('');
  const [folderError, setFolderError] = useState('');
  const [folderDept, setFolderDept] = useState('Operações');
  const [folderRetentionId, setFolderRetentionId] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);

  const localFilteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (selectedFolderId !== 'all' && doc.folderId !== selectedFolderId) return false;
      if (statusFilter !== 'all' && doc.status !== statusFilter) return false;
      if (docTypeFilter !== 'all' && doc.docTypeId !== docTypeFilter) return false;
      if (onlyCheckedOut && !doc.checkedOutBy) return false;
      if (q) {
        const metaStr = Object.values(doc.metadata || {}).join(' ').toLowerCase();
        const tagStr = (doc.tags || []).join(' ').toLowerCase();
        const haystack = `${doc.code} ${doc.title} ${doc.fileName} ${doc.docTypeName} ${doc.ocrText} ${metaStr} ${tagStr}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [documents, selectedFolderId, statusFilter, docTypeFilter, onlyCheckedOut, searchQuery]);

  useEffect(() => {
    let active = true;
    setCentralResult(null);
    setSearchLoading(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      void searchWorkspaceDocuments({
        workspaceId: searchScope.workspaceId,
        query: searchScope.searchQuery,
        page: searchScope.searchPage,
        perPage: 20,
        status: searchScope.statusFilter === 'all' ? undefined : searchScope.statusFilter,
        docTypeId: searchScope.docTypeFilter === 'all' ? undefined : searchScope.docTypeFilter,
        folderId: searchScope.selectedFolderId === 'all' ? undefined : searchScope.selectedFolderId,
        onlyCheckedOut: searchScope.onlyCheckedOut,
      })
        .then((result) => {
          if (!active) return;
          const allowedFolders = new Set(searchScope.folders.map(folder => folder.id));
          const authorized = result.documents.filter(doc => doc.workspaceId === searchScope.workspaceId && allowedFolders.has(doc.folderId));
          // If the server result and the current library disagree, do not reveal a stale count.
          setCentralResult({scope: searchScope, documents: authorized, found: authorized.length === result.documents.length ? result.found : authorized.length});
        })
        .catch((error: unknown) => {
          if (!active) return;
          setCentralResult(null);
          setSearchError(error instanceof Error ? error.message : 'Busca central indisponível.');
        })
        .finally(() => {
          if (active) setSearchLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchScope]);

  const displayedDocs = searchResults ?? localFilteredDocs;
  const displayedCount = searchResults ? searchResultCount : localFilteredDocs.length;

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;
    setSavingFolder(true);
    setFolderError('');
    try {
      await createFolder({
        workspaceId,
        name: folderName.trim(),
        parentId: parentFolderId,
        department: folderDept.trim() || 'Geral',
        retentionPolicyId: folderRetentionId,
        accessRoles: ['admin', 'gestor', 'operador', 'auditor'] as UserRole[],
        ownerId: currentUserId,
        ownerName: currentUserName,
      });
      setFolderName('');
      setParentFolderId('');
      setShowNewFolder(false);
      await onRefresh();
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Não foi possível criar a pasta.');
    } finally {
      setSavingFolder(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Armários / Pastas */}
      <aside className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
            Armários &amp; Taxonomia
          </h2>
          <button
            type="button"
            onClick={() => { setParentFolderId(selectedFolder && !selectedFolder.parentId ? selectedFolder.id : ''); setFolderError(''); setShowNewFolder(true); }}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            Nova Pasta
          </button>
        </div>

        <nav className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setSelectedFolderId('all');
              setSearchPage(1);
            }}
            className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-lg transition-colors cursor-pointer ${
              selectedFolderId === 'all'
                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <span className="truncate">Todos os Documentos</span>
            <span className="tabular-nums text-slate-400">{documents.length}</span>
          </button>

          {[...folders].sort((a, b) => (a.parentId || a.id).localeCompare(b.parentId || b.id) || Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)) || a.name.localeCompare(b.name)).map((folder) => {
            const count = documents.filter((d) => d.folderId === folder.id).length;
            const active = selectedFolderId === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  setSelectedFolderId(folder.id);
                  setSearchPage(1);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <FolderIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{folder.parentId ? "↳ " : ""}{folder.name}</span>
                </span>
                <span className="tabular-nums text-slate-400 shrink-0 ml-2">{count}</span>
              </button>
            );
          })}
        </nav>
        {isAdmin && selectedFolder && <button type="button" className="w-full border rounded-lg px-3 py-2 text-xs font-medium" onClick={() => setEditingAccess(true)}>Gerenciar permissões da pasta</button>}
        {isAdmin && selectedFolder && editingAccess && <FolderAccessEditor key={workspaceId + ':' + selectedFolder.id} folder={selectedFolder} onClose={() => setEditingAccess(false)} onRefresh={onRefresh} />}
        {isAdmin && <GedAclPreflight key={workspaceId} workspaceId={workspaceId} />}
      </aside>

      {/* Right: Search & Document Grid */}
      <div className="lg:col-span-9 space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchPage(1);
                }}
                placeholder="Busca Full-Text (OCR), CNPJ, protocolo, título ou metadados..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={onGoToCapture}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Capturar / Upload
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <select
              value={docTypeFilter}
              onChange={(e) => {
                setDocTypeFilter(e.target.value);
                setSearchPage(1);
              }}
              className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">Todos os Tipos Documentais</option>
              {docTypes.map((dt) => (
                <option key={dt.id} value={dt.id}>
                  {dt.code} — {dt.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | DocumentStatus);
                setSearchPage(1);
              }}
              className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">Todos os Status</option>
              <option value="indexado">Indexado</option>
              <option value="em_fluxo">Em Fluxo BPM</option>
              <option value="aprovado">Aprovado</option>
              <option value="assinado">Assinado</option>
              <option value="arquivado">Arquivado</option>
              <option value="expurgo_pendente">Expurgo pendente</option>
              <option value="expurgo">Para Expurgo</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setOnlyCheckedOut((prev) => !prev);
                setSearchPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                onlyCheckedOut
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Somente em Check-out
            </button>

            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {displayedCount} documento(s) {searchResults ? 'verificados' : 'carregados'}
            </span>
          </div>
          {searchResults && <p className="text-xs text-slate-500">Busca limitada a 250 candidatos do índice. Refine os filtros para localizar outros documentos; alterações recentes podem aguardar indexação.</p>}
          {searchError && (
            <p className="text-xs text-amber-700 dark:text-amber-300" role="status">
              Busca central indisponível ({searchError}). Exibindo apenas os documentos já carregados.
            </p>
          )}
        </div>

        {/* Data Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {searchLoading && searchResults === null ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Pesquisando no índice central...
            </div>
          ) : displayedDocs.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Nenhum documento encontrado com os filtros atuais
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ajuste a pesquisa ou envie um novo arquivo pela Captura Inteligente &amp; OCR.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-4">Código &amp; Documento</th>
                    <th className="py-3 px-4">Tipo / Índices</th>
                    <th className="py-3 px-4">Versão</th>
                    <th className="py-3 px-4">Status GED</th>
                    <th className="py-3 px-4">Assinatura</th>
                    <th className="py-3 px-4 text-right">Tamanho / Atualização</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {displayedDocs.map((doc) => {
                    const metaEntries = Object.entries(doc.metadata || {}).slice(0, 2);
                    return (
                      <tr
                        key={doc.id}
                        onClick={() => onSelectDocument(doc)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 max-w-xs">
                          <div className="font-medium text-slate-900 dark:text-white truncate">
                            {doc.title}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="font-mono">{doc.code}</span>
                            {doc.checkedOutByName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <CheckoutLockText checkedOutByName={doc.checkedOutByName} />
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-xs">
                          <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                            {doc.docTypeName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {metaEntries.length > 0
                              ? metaEntries.map(([k, v]) => `${k}: ${v}`).join(' · ')
                              : doc.tags.join(' · ') || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                          v{doc.version}
                        </td>
                        <td className="py-3 px-4">
                          <DocStatusText status={doc.status} />
                        </td>
                        <td className="py-3 px-4">
                          <SignatureStatusText status={doc.signatureStatus} />
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          <div>{formatBytes(doc.fileSize)}</div>
                          <div>{formatTimestamp(doc.updatedAt)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {searchResults && searchResultCount > 20 && (
            <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 px-4 py-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Página {searchPage} de {Math.ceil(searchResultCount / 20)}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={searchPage <= 1 || searchLoading}
                  onClick={() => setSearchPage((page) => Math.max(1, page - 1))}
                  className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={searchPage >= Math.ceil(searchResultCount / 20) || searchLoading}
                  onClick={() => setSearchPage((page) => page + 1)}
                  className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create Folder Modal */}
      {showNewFolder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolder}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
              Criar Armário / Pasta Departamental
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nome da Pasta
              </label>
              <input
                type="text"
                required
                placeholder="Ex: 04. Compras & Suprimentos"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1" htmlFor="parent-folder">Pasta principal</label>
              <select id="parent-folder" value={parentFolderId} onChange={e => setParentFolderId(e.target.value)} className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800">
                <option value="">Pasta de nível principal</option>
                {folders.filter(folder => !folder.parentId).map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
              </select>
              <p className="text-xs text-slate-500 mt-1">Subpastas respeitam as permissões da pasta principal. Um nível de subpastas é suportado.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Departamento
              </label>
              <input
                type="text"
                required
                value={folderDept}
                onChange={(e) => setFolderDept(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Regra de Temporalidade Padrão
              </label>
              <select
                value={folderRetentionId}
                onChange={(e) => setFolderRetentionId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                <option value="">Sem política padrão</option>
                {retentionPolicies.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name} ({r.currentYears + r.intermediateYears} anos)
                  </option>
                ))}
              </select>
            </div>
            {folderError && <p role="alert" className="text-xs text-red-600">{folderError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewFolder(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingFolder}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                {savingFolder ? 'Criando...' : 'Criar Pasta'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
