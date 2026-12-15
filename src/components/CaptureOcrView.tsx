import { PageHeading } from './WorkspaceUi';
import React, { useState } from 'react';
import { auth } from '../firebase';
import { EmbeddedDevices } from './EmbeddedDevices';
import {
  CheckCircle2,
  FileUp,
  Loader2,
  ScanLine,
  Trash2,
} from 'lucide-react';
import {
  DocumentType,
  Folder,
  OcrExtractionResult,
  RetentionPolicy,
} from '../types/santaScan';
import {
  createDocumentRecord,
  createDocumentType,
  createFolder,
} from '../services/santaScanService';
import {
  computeSha256Hex,
  formatBytes,
} from '../utils/blobStore';
import { deleteUnreferencedUpload, getAuthHeaders, uploadDocumentFile } from '../services/fileService';

interface CaptureOcrViewProps {
  workspaceId: string;
  isAdmin: boolean;
  folders: Folder[];
  docTypes: DocumentType[];
  retentionPolicies: RetentionPolicy[];
  currentUserId: string;
  currentUserName: string;
  onRefresh: () => Promise<void>;
  onGoToGed: () => void;
}

interface BatchItem {
  localId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  file: Blob;
  base64Data?: string;
  textContent?: string;
  status: 'queued' | 'processing' | 'ready' | 'published' | 'error';
  errorMsg?: string;
  title: string;
  folderId: string;
  docTypeId: string;
  ocrText: string;
  summary: string;
  tags: string;
  metadata: Record<string, string>;
  retentionUntil: string;
}

export const CaptureOcrView: React.FC<CaptureOcrViewProps> = ({
  workspaceId,
  isAdmin,
  folders,
  docTypes,
  retentionPolicies,
  currentUserId,
  currentUserName,
  onRefresh,
  onGoToGed,
}) => {
  const [source, setSource] = useState<'files' | 'scanner' | 'device'>('files');
  const [automaticOcr, setAutomaticOcr] = useState(true);
  const [items, setItems] = useState<BatchItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [capturePair, setCapturePair] = useState<{ id: string; code: string; workspaceId: string } | null>(null);
  const [captureMessage, setCaptureMessage] = useState('');
  const [captureBusy, setCaptureBusy] = useState(false);

  const selectedItem = items.find((i) => i.localId === selectedId) || items[0] || null;

  const updateItem = (localId: string, patch: Partial<BatchItem>) => {
    setItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const computeRetentionDate = (docTypeId: string): string => {
    const dt = docTypes.find((d) => d.id === docTypeId);
    const policy = retentionPolicies.find((r) => r.id === dt?.retentionPolicyId);
    if (!policy) return '';
    if (policy.finalDestination === 'guarda_permanente') return 'Guarda Permanente';
    const years = policy.currentYears + policy.intermediateYears;
    const d = new Date();
    d.setFullYear(d.getFullYear() + years);
    return d.toISOString().slice(0, 10);
  };

  const runOcrForItem = async (item: BatchItem) => {
    updateItem(item.localId, { status: 'processing', errorMsg: undefined });
    let storagePath: string | undefined;
    try {
      if (!item.textContent) {
        if (item.fileSize > 18 * 1024 * 1024) throw new Error('OCR aceita até 18 MB. Divida o documento ou catalogue manualmente no GED.');
        storagePath = await uploadDocumentFile({ workspaceId, docId: item.localId, versionNumber: 1, file: item.file, fileName: item.fileName });
      }
      const authHeaders = await getAuthHeaders();
      const response = await fetch('/api/ocr/extract', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(280000),
        body: JSON.stringify({
          workspaceId,
          storagePath,
          fileName: item.fileName,
          mimeType: item.mimeType,
          base64Data: item.base64Data,
          textContent: item.textContent,
          availableDocTypes: docTypes.map((dt) => ({
            id: dt.id,
            name: dt.name,
            code: dt.code,
            fields: dt.fields,
          })),
        }),
      });
      if (!response.ok) {
        const errPayload = await response.json().catch(() => ({}));
        throw new Error(errPayload.error || `HTTP ${response.status}`);
      }
      const data = (await response.json()) as OcrExtractionResult;
      const metaMap: Record<string, string> = {};
      for (const f of data.extractedFields || []) {
        if (f.key) metaMap[f.key] = f.value || '';
      }
      const matchedType =
        docTypes.find((d) => d.id === data.suggestedDocTypeId) ||
        docTypes.find((d) =>
          d.name.toLowerCase().includes((data.suggestedDocTypeName || '').toLowerCase())
        ) ||
        docTypes[0];

      const chosenTypeId = matchedType?.id || '';
      updateItem(item.localId, {
        status: 'ready',
        title: data.suggestedTitle || item.fileName,
        docTypeId: chosenTypeId,
        ocrText: data.ocrText || '',
        summary: data.summary || '',
        tags: (data.tags || []).join(', '),
        metadata: metaMap,
        retentionUntil: computeRetentionDate(chosenTypeId),
      });
    } catch (err) {
      updateItem(item.localId, {
        status: 'error',
        errorMsg: err instanceof Error ? err.message : 'Falha ao executar OCR.',
      });
    } finally {
      if (storagePath) await deleteUnreferencedUpload(storagePath).catch((error) => console.error('Falha ao remover arquivo temporário de OCR:', error));
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await queueFiles(files);
  };

  const queueFiles = async (files: File[]) => {
    if (files.length === 0) return;

    const newBatch: BatchItem[] = [];

    for (const file of files) {
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buffer);
      const localId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      let textContent: string | undefined;
      let base64Data: string | undefined;

      if (file.type.startsWith('text/') || file.name.endsWith('.txt') || file.name.endsWith('.csv')) {
        textContent = await file.slice(0, 30000).text();
      } else {
        // Binary OCR is sent directly to Storage, avoiding Vercel body limits.
      }

      const defaultDocTypeId = docTypes[0]?.id || '';
      const item: BatchItem = {
        localId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        sha256,
        file,
        base64Data,
        textContent,
        status: 'queued',
        title: file.name.replace(/\.[^.]+$/, ''),
        folderId: folders[0]?.id || '',
        docTypeId: defaultDocTypeId,
        ocrText: textContent || '',
        summary: '',
        tags: '',
        metadata: {},
        retentionUntil: computeRetentionDate(defaultDocTypeId),
      };
      newBatch.push(item);
    }

    setItems((prev) => [...newBatch, ...prev]);
    setSelectedId(newBatch[0].localId);
    for (const item of newBatch) {
      if (automaticOcr) await runOcrForItem(item);
      else updateItem(item.localId, { status: 'ready' });
    }
  };

  const captureAuth = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Sessão expirada.');
    return { Authorization: `Bearer ${await user.getIdToken()}` };
  };

  const pairDesktop = async (deviceId?: string) => {
    setCaptureBusy(true);
    setCapturePair(null);
    try {
      if (window.location.protocol !== 'https:') throw new Error('Pareamento disponível somente por HTTPS.');
      const route = deviceId ? `/api/embedded/${workspaceId}/devices/${deviceId}/sessions` : `/api/capture/sessions/${workspaceId}`;
      const res = await fetch(route, { method: 'POST', headers: await captureAuth() });
      if (!res.ok) throw new Error('Não foi possível gerar o código.');
      const data = await res.json() as { id: string; secret: string };
      setCapturePair({ id: data.id, workspaceId, code: `${window.location.origin}|${data.id}|${data.secret}` });
      setCaptureMessage(deviceId ? 'Sessão vinculada à multifuncional. Use o código no adaptador homologado.' : 'Cole o código no Santa Capture. Ele vale por 15 minutos e recebe um PDF de até 3 MiB.');
    } catch (err) { setCaptureMessage(err instanceof Error ? err.message : 'Falha no pareamento.'); }
    finally { setCaptureBusy(false); }
  };

  const receiveDesktop = async () => {
    if (!capturePair || capturePair.workspaceId !== workspaceId) return;
    setCaptureBusy(true);
    try {
      const res = await fetch(`/api/capture/sessions/${workspaceId}/${capturePair.id}`, { headers: await captureAuth(), cache: 'no-store' });
      if (res.status === 202) { setCaptureMessage('Aguardando envio pelo aplicativo.'); return; }
      if (!res.ok || !res.headers.get('content-type')?.includes('application/pdf')) throw new Error('Captura indisponível ou expirada.');
      const file = new File([await res.blob()], 'captura-' + Date.now() + '.pdf', { type: 'application/pdf' });
      await queueFiles([file]);
      setCapturePair(null);
      setCaptureMessage('PDF recebido. Revise o OCR, pasta e tipo documental antes de publicar.');
    } catch (err) { setCaptureMessage(err instanceof Error ? err.message : 'Falha ao receber PDF.'); }
    finally { setCaptureBusy(false); }
  };

  const handlePublishItem = async (item: BatchItem) => {
    setPublishingId(item.localId);
    try {
      let targetFolderId = item.folderId;
      if (!targetFolderId) {
        targetFolderId = await createFolder({
          workspaceId,
          name: '01. Documentos Capturados',
          parentId: '',
          department: 'Geral',
          retentionPolicyId: '',
          accessRoles: ['admin', 'gestor', 'operador', 'auditor'],
          ownerId: currentUserId,
          ownerName: currentUserName,
        });
      }

      let targetDocTypeId = item.docTypeId;
      let targetDocTypeName =
        docTypes.find((d) => d.id === targetDocTypeId)?.name || 'Documento Geral';

      if (!targetDocTypeId) {
        targetDocTypeId = await createDocumentType({
          workspaceId,
          code: 'GER',
          name: 'Documento Capturado',
          description: 'Tipo padrão criado automaticamente na captura OCR.',
          retentionPolicyId: '',
          fields: [
            { key: 'cnpj_cpf', label: 'CNPJ / CPF', type: 'text', required: false },
            { key: 'valor_total', label: 'Valor', type: 'currency', required: false },
          ],
          ownerId: currentUserId,
          ownerName: currentUserName,
        });
        targetDocTypeName = 'Documento Capturado';
      }

      const parsedTags = item.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await createDocumentRecord({
        workspaceId,
        folderId: targetFolderId,
        docTypeId: targetDocTypeId,
        docTypeName: targetDocTypeName,
        code: `GED-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`,
        title: item.title || item.fileName,
        fileName: item.fileName,
        mimeType: item.mimeType,
        fileSize: item.fileSize,
        ocrText: item.ocrText,
        summary: item.summary,
        metadata: item.metadata,
        tags: parsedTags,
        status: 'indexado',
        retentionUntil: item.retentionUntil,
        sha256: item.sha256,
        file: item.file,
        ownerId: currentUserId,
        ownerName: currentUserName,
      });

      updateItem(item.localId, { status: 'published' });
      await onRefresh();
    } catch (error) {
      updateItem(item.localId, {
        status: 'error',
        errorMsg: error instanceof Error ? error.message : 'Falha ao armazenar/publicar o documento.',
      });
    } finally {
      setPublishingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <PageHeading title="Adicionar documento" description="Escolha de onde vem o arquivo. Depois confira os dados e salve na pasta desejada." />
        <a href="/ricoh" target="_blank" rel="noopener noreferrer" className="btn-primary" aria-label="Digitalizar na Ricoh (abre o painel em outra aba)">
          <ScanLine size={18} aria-hidden="true" />Digitalizar na Ricoh
        </a>
      </div>
      <ol className="flex flex-wrap items-center gap-3 sm:gap-6 text-sm text-slate-500 pb-3"><li className="flex items-center gap-2"><span className="count-pill">1</span>Escolha o arquivo</li><li className="flex items-center gap-2"><span className="count-pill">2</span>Confira os dados</li><li className="flex items-center gap-2"><span className="count-pill">3</span>Salve nos documentos</li></ol>
      <div role="tablist" aria-label="Origem do documento" className="grid sm:grid-cols-3 gap-3">
        {[
          { id: 'files', title: 'Arquivo do computador', description: 'PDF, imagem ou arquivo de texto.', icon: FileUp },
          { id: 'scanner', title: 'Scanner conectado ao PC', description: 'Use o aplicativo Santa Capture.', icon: ScanLine },
          { id: 'device', title: 'Multifuncional integrada', description: 'Para equipamentos com adaptador homologado.', icon: ScanLine },
        ].map(item => <button type="button" role="tab" id={'source-' + item.id} aria-controls="capture-source" aria-selected={source === item.id} key={item.id} onClick={() => setSource(item.id as typeof source)} className={`surface p-5 text-left ${source === item.id ? 'border-blue-600 ring-1 ring-blue-600 bg-blue-50/30' : 'hover:border-slate-400'}`}><item.icon size={21} className="text-blue-700 mb-3" /><p className="font-semibold text-sm">{item.title}</p><p className="text-xs text-slate-500 mt-2 leading-relaxed">{item.description}</p></button>)}
      </div>
      <div role="tabpanel" id="capture-source" aria-labelledby={'source-' + source}>
      {source === 'files' && <>

      {/* Top Upload Dropzone & Scanner Presets */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-1.5">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
            Envie os arquivos que deseja guardar
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Digitalize para PDF ou imagem na impressora/scanner e envie os arquivos aqui.
            O arquivo original será armazenado centralmente; o OCR sugere texto, tipo e
            dados do documento para você conferir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
            <FileUp className="w-4 h-4" />
            Escolher arquivos
            <input
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv"
              onChange={handleFilesSelected}
              aria-label="Escolher arquivos para adicionar"
              className="sr-only"
            />
          </label>

        </div>
      </div>

      <label className="flex gap-3 items-start text-sm text-slate-600 dark:text-slate-300 mt-4"><input type="checkbox" checked={automaticOcr} onChange={e => setAutomaticOcr(e.target.checked)} className="mt-1" /><span>Ler o texto e sugerir dados automaticamente (OCR)<span className="block text-xs text-slate-500 mt-1">Você pode desmarcar e preencher os dados manualmente.</span></span></label></>}
      {source === 'scanner' && <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <h3 className="text-base font-semibold">Digitalizar pelo Santa Capture</h3><p className="text-sm text-slate-500 leading-relaxed">1. Gere e copie o código abaixo. 2. Cole no Santa Capture instalado no computador e digitalize. 3. Volte aqui e clique em “Receber PDF”.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={captureBusy} onClick={() => void pairDesktop()} className="rounded-lg px-3 py-2 bg-blue-700 text-white disabled:opacity-50">Gerar código para o aplicativo</button>
          {capturePair?.workspaceId === workspaceId && <>
            <button type="button" disabled={captureBusy} onClick={() => void navigator.clipboard.writeText(capturePair.code).then(() => setCaptureMessage('Código copiado.')).catch(() => setCaptureMessage('Copie o código manualmente.'))} className="rounded-lg px-3 py-2 border">Copiar código</button>
            <button type="button" disabled={captureBusy} onClick={() => void receiveDesktop()} className="rounded-lg px-3 py-2 border">Receber PDF</button>
            <input aria-label="Código temporário de captura" readOnly value={capturePair.code} className="w-full rounded-lg border p-2 text-xs" />
          </>}
        </div>
        <p role="status" className="text-xs text-slate-500">{captureMessage}</p>
      </section>}

      {source === 'device' && <EmbeddedDevices workspaceId={workspaceId} isAdmin={isAdmin} onPair={pairDesktop} busy={captureBusy} />}
      </div>

      {/* Batch Queue & Review Workbench */}
      {items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-12 text-center space-y-2">
          <ScanLine className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Os arquivos selecionados aparecerão aqui
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Escolha a origem acima para começar. Você poderá conferir tudo antes de salvar.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Batch Queue List */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Fila de Lote ({items.length})
              </span>
              <button
                type="button"
                onClick={onGoToGed}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Ir para GED
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((item) => {
                const active = selectedItem?.localId === item.localId;
                return (
                  <div
                    key={item.localId}
                    onClick={() => setSelectedId(item.localId)}
                    className={`p-4 cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                      active
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {item.fileName} · {formatBytes(item.fileSize)}
                      </div>
                      <div className="mt-1.5 text-xs">
                        {item.status === 'processing' && (
                          <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Extraindo OCR &amp; Índices...
                          </span>
                        )}
                        {item.status === 'ready' && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            OCR pronto para revisão
                          </span>
                        )}
                        {item.status === 'published' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Salvo nos documentos
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="text-red-600 dark:text-red-400">
                            Erro OCR: {item.errorMsg}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setItems((prev) => prev.filter((x) => x.localId !== item.localId));
                      }}
                      aria-label="Remover item da fila"
                      className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Indexing & Review Editor */}
          {selectedItem && (
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Confira os dados do documento
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    SHA-256: {selectedItem.sha256.slice(0, 24)}...
                  </p>
                </div>
                {selectedItem.status !== 'published' && (
                  <button
                    type="button"
                    disabled={
                      selectedItem.status === 'processing' ||
                      publishingId === selectedItem.localId
                    }
                    onClick={() => handlePublishItem(selectedItem)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    {publishingId === selectedItem.localId
                      ? 'Salvando...'
                      : 'Salvar documento'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Título do Documento
                  </label>
                  <input
                    type="text"
                    value={selectedItem.title}
                    onChange={(e) =>
                      updateItem(selectedItem.localId, { title: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Pasta / Armário Destino
                  </label>
                  <select
                    value={selectedItem.folderId}
                    onChange={(e) =>
                      updateItem(selectedItem.localId, { folderId: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  >
                    {folders.length === 0 ? (
                      <option value="">Criar pasta padrão automaticamente</option>
                    ) : (
                      folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.department})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Tipo Documental
                  </label>
                  <select
                    value={selectedItem.docTypeId}
                    onChange={(e) =>
                      updateItem(selectedItem.localId, {
                        docTypeId: e.target.value,
                        retentionUntil: computeRetentionDate(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  >
                    {docTypes.length === 0 ? (
                      <option value="">Criar tipo padrão automaticamente</option>
                    ) : (
                      docTypes.map((dt) => (
                        <option key={dt.id} value={dt.id}>
                          {dt.code} — {dt.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Tags de Busca
                  </label>
                  <input
                    type="text"
                    value={selectedItem.tags}
                    onChange={(e) =>
                      updateItem(selectedItem.localId, { tags: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Temporalidade Calculada
                  </label>
                  <input
                    type="text"
                    value={selectedItem.retentionUntil}
                    onChange={(e) =>
                      updateItem(selectedItem.localId, { retentionUntil: e.target.value })
                    }
                    placeholder="AAAA-MM-DD ou Guarda Permanente"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Extracted Metadata Fields */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Metadados Extraídos pelo OCR
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {Object.entries(selectedItem.metadata).map(([k, v]) => (
                    <div key={k}>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                        {k}
                      </label>
                      <input
                        type="text"
                        value={v}
                        onChange={(e) =>
                          updateItem(selectedItem.localId, {
                            metadata: { ...selectedItem.metadata, [k]: e.target.value },
                          })
                        }
                        className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Extracted OCR Text */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Texto Full-Text Extraído (Editável)
                </label>
                <textarea
                  rows={6}
                  value={selectedItem.ocrText}
                  onChange={(e) =>
                    updateItem(selectedItem.localId, { ocrText: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
