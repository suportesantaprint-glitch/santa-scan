import React, { useState } from 'react';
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
  computeStringSha256,
  formatBytes,
  saveLocalBlob,
} from '../utils/blobStore';

interface CaptureOcrViewProps {
  workspaceId: string;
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
  dataUrl: string;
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
  folders,
  docTypes,
  retentionPolicies,
  currentUserId,
  currentUserName,
  onRefresh,
  onGoToGed,
}) => {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);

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
    try {
      const response = await fetch('/api/ocr/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const newBatch: BatchItem[] = [];

    for (const file of files) {
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buffer);
      const localId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      let textContent: string | undefined;
      let base64Data: string | undefined;
      let dataUrl = '';

      if (file.type.startsWith('text/') || file.name.endsWith('.txt') || file.name.endsWith('.csv')) {
        textContent = await file.text();
        dataUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(textContent)}`;
      } else {
        dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.readAsDataURL(file);
        });
        const commaIdx = dataUrl.indexOf(',');
        base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        await saveLocalBlob(sha256, dataUrl);
      }

      const defaultDocTypeId = docTypes[0]?.id || '';
      const item: BatchItem = {
        localId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        sha256,
        dataUrl,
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
    e.target.value = '';

    for (const item of newBatch) {
      void runOcrForItem(item);
    }
  };

  const handleSimulateScannerDocument = async (preset: 'nfe' | 'contrato') => {
    const sampleText =
      preset === 'nfe'
        ? `PREFEITURA MUNICIPAL — NOTA FISCAL DE SERVIÇOS ELETRÔNICA (NFS-e)\nNúmero NF: 009481 | Série: E\nData de Emissão: 08/12/2026\nEmitente: NEXUS LOGÍSTICA E SUPRIMENTOS LTDA | CNPJ: 18.490.221/0001-75\nTomador: SANTA PRINT CORPORATIVO LTDA | CNPJ: 12.345.678/0001-90\nDiscriminação: Serviços de transporte e distribuição expressa de impressos corporativos.\nValor Total dos Serviços: R$ 4.780,00\nCentro de Custo: LOG-02`
        : `CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE MANUTENÇÃO PREVENTIVA Nº 088/2026\nContratante: SANTA PRINT MATRIZ LTDA\nContratada: TECNOPRINT SERVIÇOS TÉCNICOS S.A. | CNPJ: 33.910.445/0001-08\nObjeto: Manutenção corretiva e preventiva de parque gráfico corporativo com SLA de 4 horas úteis.\nValor Mensal: R$ 6.900,00\nVigência Até: 2028-12-31`;

    const fileName =
      preset === 'nfe' ? 'Scanner_NFe_009481.txt' : 'Scanner_Contrato_088_2026.txt';
    const sha256 = await computeStringSha256(sampleText + Date.now());
    const localId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultDocTypeId = docTypes[0]?.id || '';

    const item: BatchItem = {
      localId,
      fileName,
      mimeType: 'text/plain',
      fileSize: new Blob([sampleText]).size,
      sha256,
      dataUrl: '',
      textContent: sampleText,
      status: 'queued',
      title: preset === 'nfe' ? 'NFS-e 009481 · Nexus Logística' : 'Contrato 088/2026 · Tecnoprint',
      folderId: folders[0]?.id || '',
      docTypeId: defaultDocTypeId,
      ocrText: sampleText,
      summary: '',
      tags: '',
      metadata: {},
      retentionUntil: computeRetentionDate(defaultDocTypeId),
    };

    setItems((prev) => [item, ...prev]);
    setSelectedId(localId);
    void runOcrForItem(item);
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
        ownerId: currentUserId,
        ownerName: currentUserName,
      });

      updateItem(item.localId, { status: 'published' });
      await onRefresh();
    } finally {
      setPublishingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Upload Dropzone & Scanner Presets */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-1.5">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
            Captura Inteligente em Lote &amp; Motor OCR
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Envie PDFs, imagens digitalizadas (PNG/JPG) ou documentos de texto. O motor
            OCR extrai o texto integral para busca full-text, identifica o tipo
            documental e preenche automaticamente os campos de indexação.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
            <FileUp className="w-4 h-4" />
            Selecionar Arquivos (Lote)
            <input
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv"
              onChange={handleFilesSelected}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={() => handleSimulateScannerDocument('nfe')}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Simular Scanner NF-e
          </button>

          <button
            type="button"
            onClick={() => handleSimulateScannerDocument('contrato')}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Simular Scanner Contrato
          </button>
        </div>
      </div>

      {/* Batch Queue & Review Workbench */}
      {items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-12 text-center space-y-2">
          <ScanLine className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Fila de captura vazia
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Selecione um ou mais arquivos acima ou simule um documento do scanner para
            iniciar a extração OCR.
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
                            Publicado no GED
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
                    Conferência &amp; Indexação GED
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
                      ? 'Publicando...'
                      : 'Publicar no Repositório GED'}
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
