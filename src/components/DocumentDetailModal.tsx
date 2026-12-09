import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Download,
  FileText,
  GitBranch,
  History,
  Lock,
  MessageSquare,
  PenTool,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  DocumentComment,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  DocumentVersion,
  PriorityLevel,
  SignatureType,
  WorkflowDefinition,
} from '../types/santaScan';
import {
  addDocumentComment,
  checkinDocumentVersion,
  checkoutDocument,
  createSignatureRequest,
  deleteDocumentRecord,
  fetchDocumentDetails,
  startWorkflowInstance,
  updateDocumentStatus,
} from '../services/santaScanService';
import {
  computeSha256Hex,
  formatBytes,
  formatTimestamp,
} from '../utils/blobStore';
import { getDocumentFileUrl } from '../services/fileService';
import { ReadingReceipts } from './ReadingReceipts';
import { ImagePreview, OpenVersionFile } from './DocumentPreview';
import { isRasterMime, isSafePreviewUrl } from '../utils/documentPreview';
import { CheckoutLockText, DocStatusText, SignatureStatusText } from './StatusLabel';

interface DocumentDetailModalProps {
  workspaceId: string;
  docRecord: DocumentRecord;
  docTypes: DocumentType[];
  workflows: WorkflowDefinition[];
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  isAdmin: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export const DocumentDetailModal: React.FC<DocumentDetailModalProps> = ({
  workspaceId,
  docRecord,
  docTypes,
  workflows,
  currentUserId,
  currentUserName,
  currentUserEmail,
  isAdmin,
  onClose,
  onRefresh,
}) => {
  const [viewerTab, setViewerTab] = useState<'preview' | 'ocr'>('preview');
  const [inspectorTab, setInspectorTab] = useState<'metadata' | 'versions' | 'comments' | 'actions' | 'reading'>('metadata');
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [historicalVersionId, setHistoricalVersionId] = useState<string | null>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [comments, setComments] = useState<DocumentComment[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);

  // Editable metadata state
  const [editTitle, setEditTitle] = useState(docRecord.title);
  const [editMetadata, setEditMetadata] = useState<Record<string, string>>(docRecord.metadata || {});
  const [editTags, setEditTags] = useState((docRecord.tags || []).join(', '));
  const [revisionNotes, setRevisionNotes] = useState('');
  const [newVersionFile, setNewVersionFile] = useState<{
    name: string;
    size: number;
    mimeType: string;
    sha256: string;
    file: Blob;
  } | null>(null);

  // Comment state
  const [commentText, setCommentText] = useState('');

  // BPM launch state
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(workflows[0]?.id || '');
  const [wfPriority, setWfPriority] = useState<PriorityLevel>('normal');
  const [wfComment, setWfComment] = useState('');

  // Signature launch state
  const [sigType, setSigType] = useState<SignatureType>('eletronica_avancada');
  const [signerName, setSignerName] = useState(currentUserName);
  const [signerEmail, setSignerEmail] = useState(currentUserEmail);
  const [signerRole, setSignerRole] = useState('Aprovador / Signatário');

  const isLockedByOther =
    Boolean(docRecord.checkedOutBy) && docRecord.checkedOutBy !== currentUserId;
  const isLockedByMe = docRecord.checkedOutBy === currentUserId;
  const canEdit = !isLockedByOther;

  const matchedDocType = docTypes.find((dt) => dt.id === docRecord.docTypeId);

  useEffect(() => {
    setEditTitle(docRecord.title);
    setEditMetadata(docRecord.metadata || {});
    setEditTags((docRecord.tags || []).join(', '));
  }, [docRecord]);

  useEffect(() => {
    let active = true;
    setBlobUrl(null);
    setHistoricalVersionId(null);
    setVersions([]);
    setComments([]);
    async function load() {
      setLoadingDetails(true);
      try {
        const [fileResult, detailsResult] = await Promise.allSettled([
          docRecord.storagePath
            ? getDocumentFileUrl({
                workspaceId,
                docId: docRecord.id,
                versionNumber: docRecord.version,
              })
            : Promise.resolve(null),
          fetchDocumentDetails(workspaceId, docRecord.id),
        ]);
        if (!active) return;
        if (fileResult.status === 'fulfilled') {
          setBlobUrl(fileResult.value);
        } else {
          setBlobUrl(null);
          setFeedback(fileResult.reason instanceof Error
            ? fileResult.reason.message
            : 'Não foi possível carregar o arquivo.');
          setFeedbackError(true);
        }
        if (detailsResult.status === 'fulfilled') {
          setVersions(detailsResult.value.versions);
          setComments(detailsResult.value.comments);
        } else {
          setFeedback(detailsResult.reason instanceof Error
            ? detailsResult.reason.message
            : 'Não foi possível carregar versões e anotações.');
          setFeedbackError(true);
        }
      } finally {
        if (active) setLoadingDetails(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [workspaceId, docRecord.id, docRecord.sha256, docRecord.storagePath, docRecord.version]);

  const handleCheckout = async () => {
    setBusy(true);
    setFeedback(null);
    setFeedbackError(false);
    try {
      await checkoutDocument({
        workspaceId,
        docId: docRecord.id,
        docTitle: docRecord.title,
        userId: currentUserId,
        userName: currentUserName,
      });
      await onRefresh();
      setFeedback('Check-out realizado. Documento bloqueado para sua edição exclusiva.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileForNewVersion = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buffer);
      setNewVersionFile({
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        sha256,
        file,
      });
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Falha ao ler o arquivo selecionado.');
      setFeedbackError(true);
    }
  };

  const handleSaveMetadataOrCheckin = async (incrementVersion: boolean) => {
    setBusy(true);
    setFeedback(null);
    setFeedbackError(false);
    try {
      const parsedTags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await checkinDocumentVersion({
        workspaceId,
        docRecord,
        newTitle: editTitle,
        newFileName: newVersionFile?.name || docRecord.fileName,
        newFileSize: newVersionFile?.size ?? docRecord.fileSize,
        newMimeType: newVersionFile?.mimeType || docRecord.mimeType,
        newOcrText: docRecord.ocrText,
        newSummary: docRecord.summary,
        newMetadata: editMetadata,
        newTags: parsedTags,
        newSha256: newVersionFile?.sha256 || docRecord.sha256,
        newFile: newVersionFile?.file,
        revisionNotes:
          revisionNotes ||
          (incrementVersion ? 'Nova revisão publicada via Check-in' : 'Atualização de índices'),
        incrementVersion,
        actorId: currentUserId,
        actorName: currentUserName,
      });

      if (newVersionFile) {
        setBlobUrl(await getDocumentFileUrl({
          workspaceId,
          docId: docRecord.id,
          versionNumber: incrementVersion ? docRecord.version + 1 : docRecord.version,
        }));
      }
      setHistoricalVersionId(null);
      setNewVersionFile(null);
      setRevisionNotes('');
      const details = await fetchDocumentDetails(workspaceId, docRecord.id);
      setVersions(details.versions);
      await onRefresh();
      setFeedback(
        incrementVersion
          ? `Versão v${docRecord.version + 1} publicada e check-in concluído.`
          : 'Metadados salvos no GED.'
      );
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Falha ao salvar metadados ou versão.');
      setFeedbackError(true);
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusy(true);
    try {
      await addDocumentComment({
        workspaceId,
        docId: docRecord.id,
        docTitle: docRecord.title,
        content: commentText.trim(),
        authorId: currentUserId,
        authorName: currentUserName,
      });
      setCommentText('');
      const details = await fetchDocumentDetails(workspaceId, docRecord.id);
      setComments(details.comments);
    } finally {
      setBusy(false);
    }
  };

  const handleStartWorkflow = async () => {
    const wf = workflows.find((w) => w.id === selectedWorkflowId);
    if (!wf) return;
    setBusy(true);
    setFeedback(null);
    setFeedbackError(false);
    try {
      await startWorkflowInstance({
        workspaceId,
        workflow: wf,
        docRecord,
        priority: wfPriority,
        initialComment: wfComment,
        requesterId: currentUserId,
        requesterName: currentUserName,
      });
      setWfComment('');
      await onRefresh();
      setFeedback(`Processo BPM "${wf.name}" iniciado com sucesso.`);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSignature = async () => {
    if (!signerName.trim() || !signerEmail.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await createSignatureRequest({
        workspaceId,
        docRecord,
        signatureType: sigType,
        signers: [
          {
            name: signerName.trim(),
            email: signerEmail.trim(),
            roleTitle: signerRole.trim() || 'Signatário',
            signed: false,
            signedAt: '',
            signatureHash: '',
          },
        ],
        requesterId: currentUserId,
        requesterName: currentUserName,
      });
      await onRefresh();
      setFeedback('Envelope de assinatura enviado ao módulo Santa Sign.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: DocumentStatus) => {
    setBusy(true);
    setFeedbackError(false);
    try {
      await updateDocumentStatus({
        workspaceId,
        docId: docRecord.id,
        docTitle: docRecord.title,
        status: nextStatus,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      await onRefresh();
      setFeedback(`Status alterado para ${nextStatus}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadOcr = () => {
    const content = [
      `SANTA SCAN ECM — FICHA DOCUMENTAL`,
      `Código: ${docRecord.code}`,
      `Título: ${docRecord.title}`,
      `Tipo: ${docRecord.docTypeName}`,
      `Versão: v${docRecord.version}`,
      `SHA-256: ${docRecord.sha256}`,
      `--- METADADOS ---`,
      ...Object.entries(docRecord.metadata || {}).map(([k, v]) => `${k}: ${v}`),
      `--- TEXTO EXTRAÍDO (OCR) ---`,
      docRecord.ocrText || '(Sem conteúdo OCR)',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docRecord.code}_v${docRecord.version}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDelete = async () => {
    if (!isAdmin || docRecord.status !== 'expurgo_pendente') return;
    if (!window.confirm(`Aprovar a exclusão permanente de "${docRecord.title}" e de todas as suas versões?`)) {
      return;
    }
    setBusy(true);
    try {
      await deleteDocumentRecord({
        workspaceId,
        docId: docRecord.id,
        docTitle: docRecord.title,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      await onRefresh();
      onClose();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Falha ao executar a aprovação de expurgo.');
      setFeedbackError(true);
    } finally {
      setBusy(false);
    }
  };

  const historical = versions.find(v => v.id === historicalVersionId && v.docId === docRecord.id && v.workspaceId === workspaceId && v.versionNumber !== docRecord.version);
  const previewUrl = blobUrl && isSafePreviewUrl(blobUrl, docRecord.mimeType) ? blobUrl : null;

  const allMetaKeys = Array.from(
    new Set([
      ...(matchedDocType?.fields.map((f) => f.key) || []),
      ...Object.keys(editMetadata),
    ])
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {docRecord.code}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {docRecord.docTypeName}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                v{docRecord.version}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <DocStatusText status={docRecord.status} />
              <CheckoutLockText checkedOutByName={docRecord.checkedOutByName} />
            </div>
            <h2 className="text-lg font-display font-bold text-slate-900 dark:text-white truncate mt-1">
              {docRecord.title}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!docRecord.checkedOutBy ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Check-out
              </button>
            ) : isLockedByMe ? (
              <button
                type="button"
                disabled={busy || Boolean(newVersionFile)}
                onClick={() => handleSaveMetadataOrCheckin(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-900/50 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                Liberar Check-in
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleDownloadOcr}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar Ficha
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar visualizador"
              className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* Left: Document Preview / OCR Sheet */}
          <div className="lg:col-span-7 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950">
            <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewerTab('preview')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    viewerTab === 'preview'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Visualização
                </button>
                <button
                  type="button"
                  onClick={() => setViewerTab('ocr')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    viewerTab === 'ocr'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Texto OCR ({docRecord.ocrText.length} chars)
                </button>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate max-w-xs">
                {docRecord.fileName} · {formatBytes(docRecord.fileSize)}
              </span>
            </div>

            <div className="flex-1 overflow-auto p-6">
              {viewerTab === 'preview' ? (
                historical ? (
                  <section className="space-y-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>Revisão histórica v{historical.versionNumber}</strong>
                      <button type="button" onClick={() => setHistoricalVersionId(null)} className="text-blue-700 dark:text-blue-300 underline text-xs">Voltar à versão atual</button>
                    </div>
                    <p className="break-all">{historical.fileName}</p>
                    <p className="text-xs text-slate-500">{historical.authorName} · {formatTimestamp(historical.createdAt)} · {formatBytes(historical.fileSize)}</p>
                    <p className="text-xs text-amber-700 dark:text-amber-300">Consulta somente leitura. O OCR, a edição e a confirmação de leitura continuam vinculados à versão atual.</p>
                    {historical.storagePath ? <OpenVersionFile key={historical.id} workspaceId={workspaceId} docId={docRecord.id} versionNumber={historical.versionNumber} /> :
                      <p className="text-xs text-slate-500">O arquivo desta revisão não está disponível no armazenamento central.</p>}
                    <p className="text-xs text-slate-500">A revisão é aberta em nova aba para preservar o conteúdo original.</p>
                  </section>
                ) : previewUrl && isRasterMime(docRecord.mimeType) ? (
                  <ImagePreview key={previewUrl} src={previewUrl} title={docRecord.title} />
                ) : previewUrl && docRecord.mimeType === 'application/pdf' ? (
                  <div className="flex flex-col gap-2 h-full">
                    <p className="text-xs text-slate-500">Use o leitor PDF do navegador para navegar entre páginas, ampliar ou girar o documento.</p>
                    {docRecord.storagePath && <OpenVersionFile workspaceId={workspaceId} docId={docRecord.id} versionNumber={docRecord.version} />}
                    <iframe
                      src={previewUrl}
                      title={docRecord.title}
                      referrerPolicy="no-referrer"
                      className="w-full flex-1 min-h-[460px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                    />
                  </div>
                ) : (
                  <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 space-y-6">
                    <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
                      <div>
                        <p className="text-xs font-mono text-slate-400">
                          SANTA SCAN · ESPELHO DIGITAL DE DOCUMENTO
                        </p>
                        <h3 className="text-base font-display font-bold text-slate-900 dark:text-white mt-1">
                          {docRecord.title}
                        </h3>
                      </div>
                      <FileText className="w-6 h-6 text-blue-700 dark:text-blue-400 shrink-0" />
                    </div>

                    {!docRecord.storagePath && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200 p-3 text-xs">Arquivo legado sem armazenamento central. A prévia local não é autorizada pelo GED. Solicite a recuperação administrativa a partir do dispositivo original; nenhum arquivo local foi excluído.</p>}
                    {docRecord.summary && (
                      <div className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        {docRecord.summary}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {Object.entries(docRecord.metadata || {}).map(([k, v]) => (
                        <div key={k} className="text-xs">
                          <span className="text-slate-500 dark:text-slate-400 block">
                            {k}
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {v || '—'}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                        Conteúdo OCR Indexado
                      </p>
                      <pre className="text-xs font-mono whitespace-pre-wrap text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                        {docRecord.ocrText || 'Sem texto extraído.'}
                      </pre>
                    </div>
                  </div>
                )
              ) : (
                <pre className="text-xs font-mono whitespace-pre-wrap text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 leading-relaxed">
                  {docRecord.ocrText || 'Nenhum texto OCR registrado neste documento.'}
                </pre>
              )}
            </div>
          </div>

          {/* Right: Inspector Tabs */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-white dark:bg-slate-900">
            <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-4 overflow-x-auto">
              {[
                { id: 'metadata', label: 'Índices', icon: FileText },
                { id: 'versions', label: `Versões (${versions.length || docRecord.version})`, icon: History },
                { id: 'comments', label: `Anotações (${comments.length})`, icon: MessageSquare },
                { id: 'reading', label: 'Leitura', icon: Check },
                { id: 'actions', label: 'Fluxo & Sign', icon: GitBranch },
              ].map((t) => {
                const Icon = t.icon;
                const active = inspectorTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectorTab(t.id as typeof inspectorTab)}
                    className={`pb-3 inline-flex items-center gap-1.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-blue-700 text-blue-700 dark:border-blue-400 dark:text-blue-400'
                        : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-auto p-5 space-y-5">
              {feedback && (
                <div className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  feedbackError
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                }`}>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{feedback}</span>
                </div>
              )}

              {isLockedByOther && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  Documento bloqueado em check-out por{' '}
                  <strong>{docRecord.checkedOutByName}</strong>. A edição está restrita até
                  o check-in.
                </div>
              )}

              {inspectorTab === 'reading' && <ReadingReceipts key={docRecord.id + ':' + docRecord.version + ':' + docRecord.sha256} workspaceId={workspaceId} docId={docRecord.id} version={docRecord.version} sha256={docRecord.sha256} blocked={['expurgo', 'expurgo_pendente'].includes(docRecord.status)} />}

              {inspectorTab === 'metadata' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Título de Catalogação
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        Assinatura
                      </span>
                      <SignatureStatusText status={docRecord.signatureStatus} />
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        Temporalidade / Retenção
                      </span>
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {docRecord.retentionUntil || 'Não definida'}
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-slate-500 dark:text-slate-400 block">
                        Integridade SHA-256
                      </span>
                      <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                        {docRecord.sha256}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Campos de Indexação ({docRecord.docTypeName})
                    </h4>
                    {allMetaKeys.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Sem índices estruturados neste tipo documental.
                      </p>
                    ) : (
                      allMetaKeys.map((key) => {
                        const fieldDef = matchedDocType?.fields.find((f) => f.key === key);
                        return (
                          <div key={key}>
                            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                              {fieldDef?.label || key}
                            </label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={editMetadata[key] || ''}
                              onChange={(e) =>
                                setEditMetadata((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:opacity-60"
                            />
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Tags de Busca (separadas por vírgula)
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={editTags}
                      onChange={(e) => setEditTags(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:opacity-60"
                    />
                  </div>

                  {canEdit && (
                    <button
                      type="button"
                      disabled={busy || Boolean(newVersionFile)}
                      onClick={() => handleSaveMetadataOrCheckin(false)}
                      className="w-full py-2 px-4 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {busy ? 'Salvando...' : 'Salvar Metadados & Índices'}
                    </button>
                  )}
                </div>
              )}

              {inspectorTab === 'versions' && (
                <div className="space-y-5">
                  {canEdit && (
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-3">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Publicar Nova Versão (v{docRecord.version + 1}) &amp; Check-in
                      </h4>
                      <label className="flex items-center justify-center gap-2 px-3 py-2.5 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-600 dark:text-slate-300 cursor-pointer hover:border-blue-600">
                        <Upload className="w-4 h-4" />
                        <span>
                          {newVersionFile
                            ? `${newVersionFile.name} (${formatBytes(newVersionFile.size)})`
                            : 'Anexar arquivo revisado (opcional)'}
                        </span>
                        <input
                          type="file"
                          onChange={handleFileForNewVersion}
                          className="hidden"
                        />
                      </label>
                      <input
                        type="text"
                        placeholder="Notas da revisão (ex: Aditivo assinado, correção fiscal)..."
                        value={revisionNotes}
                        onChange={(e) => setRevisionNotes(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveMetadataOrCheckin(true)}
                        className="w-full py-2 px-4 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                      >
                        Publicar v{docRecord.version + 1} e Liberar Check-in
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Histórico de Revisões
                    </h4>
                    {historical && <button type="button" onClick={() => { setHistoricalVersionId(null); setViewerTab('preview'); }} className="text-xs text-blue-700 dark:text-blue-300 underline">Voltar à versão atual</button>}
                    {loadingDetails ? (
                      <p className="text-xs text-slate-400">Carregando versões...</p>
                    ) : versions.length === 0 ? (
                      <p className="text-xs text-slate-500">Versão inicial v{docRecord.version}.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                        {versions.map((v) => (
                          <div key={v.id} className="p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                v{v.versionNumber} · {v.fileName}
                              </span>
                              <span className="text-slate-400 tabular-nums">
                                {formatTimestamp(v.createdAt)}
                              </span>
                            </div>
                            <button type="button" className="text-blue-700 dark:text-blue-300 underline" onClick={() => { setHistoricalVersionId(v.versionNumber === docRecord.version ? null : v.id); setViewerTab('preview'); }}>
                              {v.versionNumber === docRecord.version ? 'Visualizar atual' : 'Consultar revisão'}
                            </button>
                            <p className="text-slate-600 dark:text-slate-300">{v.notes}</p>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {v.authorName} · {formatBytes(v.fileSize)} · {v.sha256.slice(0, 12)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === 'comments' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddComment} className="space-y-2">
                    <textarea
                      rows={3}
                      placeholder="Adicionar anotação ou parecer colaborativo sobre este documento..."
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white resize-none"
                    />
                    <button
                      type="submit"
                      disabled={busy || !commentText.trim()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      Registrar Anotação
                    </button>
                  </form>

                  <div className="space-y-2.5">
                    {comments.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Nenhuma anotação registrada ainda.
                      </p>
                    ) : (
                      comments.map((c) => (
                        <div
                          key={c.id}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {c.authorName}
                            </span>
                            <span className="text-slate-400 tabular-nums">
                              {formatTimestamp(c.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            {c.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === 'actions' && (
                <div className="space-y-6">
                  {/* Start BPM Workflow */}
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <GitBranch className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                      Iniciar Fluxo BPM (Tramitação)
                    </div>
                    {workflows.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Nenhum modelo de fluxo BPM cadastrado. Crie um na aba Processos BPM.
                      </p>
                    ) : (
                      <>
                        <select
                          value={selectedWorkflowId}
                          onChange={(e) => setSelectedWorkflowId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                        >
                          {workflows.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.code} — {w.name} ({w.steps.length} etapas)
                            </option>
                          ))}
                        </select>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={wfPriority}
                            onChange={(e) => setWfPriority(e.target.value as PriorityLevel)}
                            className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                          >
                            <option value="baixa">Prioridade Baixa</option>
                            <option value="normal">Prioridade Normal</option>
                            <option value="alta">Prioridade Alta</option>
                            <option value="urgente">Prioridade Urgente</option>
                          </select>
                          <input
                            type="text"
                            placeholder="Despacho inicial..."
                            value={wfComment}
                            onChange={(e) => setWfComment(e.target.value)}
                            className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleStartWorkflow}
                          className="w-full py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                        >
                          Protocolar &amp; Iniciar Fluxo BPM
                        </button>
                      </>
                    )}
                  </div>

                  {/* Request Signature */}
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <PenTool className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                      Registro de Assinatura (demonstração)
                    </div>
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Sem certificado ICP-Brasil, assinatura criptográfica ou validade jurídica.
                    </p>
                    <select
                      value={sigType}
                      onChange={(e) => setSigType(e.target.value as SignatureType)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                    >
                      <option value="eletronica_avancada">Registro com hash SHA-256 (demonstração)</option>
                      <option value="icp_brasil_a1">Fluxo A1 (simulação; sem certificado)</option>
                      <option value="icp_brasil_a3">Fluxo A3 (simulação; sem token)</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Nome do signatário"
                      value={signerName}
                      onChange={(e) => setSignerName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="email"
                        placeholder="E-mail"
                        value={signerEmail}
                        onChange={(e) => setSignerEmail(e.target.value)}
                        className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                      <input
                        type="text"
                        placeholder="Cargo / Papel"
                        value={signerRole}
                        onChange={(e) => setSignerRole(e.target.value)}
                        className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCreateSignature}
                      className="w-full py-2 text-xs font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                    >
                      Gerar Envelope de Assinatura
                    </button>
                  </div>

                  {/* Lifecycle / Archive / Expurgo */}
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <Clock className="w-4 h-4 text-slate-500" />
                      Ciclo de Vida &amp; Temporalidade
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStatusChange('arquivado')}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Arquivar (Guarda Intermediária)
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStatusChange('expurgo_pendente')}
                        className="px-3 py-1.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 rounded-lg text-amber-800 dark:text-amber-300 cursor-pointer"
                      >
                        Solicitar aprovação de expurgo
                      </button>
                      {isAdmin && docRecord.status === 'expurgo_pendente' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleDelete}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-red-50 dark:bg-red-950/40 hover:bg-red-100 rounded-lg text-red-700 dark:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Aprovar e excluir definitivamente
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
