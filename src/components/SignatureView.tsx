import { PageHeading } from './WorkspaceUi';
import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  PenTool,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import {
  DocumentRecord,
  SignatureRequest,
  SignatureType,
  SignerEntry,
} from '../types/santaScan';
import { createSignatureRequest, signEnvelope } from '../services/santaScanService';
import { formatTimestamp } from '../utils/blobStore';

interface SignatureViewProps {
  workspaceId: string;
  requests: SignatureRequest[];
  documents: DocumentRecord[];
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  onRefresh: () => Promise<void>;
  onSelectDocument: (doc: DocumentRecord) => void;
}

export const SignatureView: React.FC<SignatureViewProps> = ({
  workspaceId,
  requests,
  documents,
  currentUserId,
  currentUserName,
  currentUserEmail,
  onRefresh,
  onSelectDocument,
}) => {
  const [filter, setFilter] = useState<'all' | 'pendente' | 'assinado'>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState(documents[0]?.id || '');
  const [sigType, setSigType] = useState<SignatureType>('eletronica_avancada');
  const [signers, setSigners] = useState<SignerEntry[]>([
    {
      name: currentUserName,
      email: currentUserEmail,
      roleTitle: 'Representante Legal',
      signed: false,
      signedAt: '',
      signatureHash: '',
    },
  ]);

  const [signingModalReq, setSigningModalReq] = useState<{
    req: SignatureRequest;
    signerIdx: number;
  } | null>(null);
  const [certSubject, setCertSubject] = useState(
    `CN=${currentUserName.toUpperCase()} · SANTA SCAN CERT`
  );
  const [busy, setBusy] = useState(false);

  const filtered = requests.filter((r) =>
    filter === 'all' ? true : r.status === filter
  );

  const handleCreateEnvelope = async (e: React.FormEvent) => {
    e.preventDefault();
    const doc = documents.find((d) => d.id === (selectedDocId || documents[0]?.id));
    if (!doc || signers.length === 0) return;
    setBusy(true);
    try {
      await createSignatureRequest({
        workspaceId,
        docRecord: doc,
        signatureType: sigType,
        signers,
        requesterId: currentUserId,
        requesterName: currentUserName,
      });
      setShowCreateModal(false);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signingModalReq) return;
    setBusy(true);
    try {
      await signEnvelope({
        workspaceId,
        request: signingModalReq.req,
        signerIndex: signingModalReq.signerIdx,
        certificateSubject: certSubject.trim() || currentUserName,
        actorId: currentUserId,
        actorName: currentUserName,
      });
      setSigningModalReq(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadManifest = (req: SignatureRequest) => {
    const lines = [
      'REGISTRO DEMONSTRATIVO DE EVENTOS — SANTA SCAN SIGN',
      'SEM CERTIFICADO DIGITAL OU VALIDADE JURÍDICA',
      '================================================',
      `Documento: ${req.docTitle} (${req.docCode})`,
      `Hash SHA-256 Original: ${req.docSha256}`,
      `Modalidade: ${req.signatureType}`,
      `Status do Envelope: ${req.status.toUpperCase()}`,
      `Hash Final Consolidado: ${req.signedHash || 'Pendente'}`,
      `Identificação informada (não verificada): ${req.certificateSubject || '—'}`,
      '',
      'SIGNATÁRIOS:',
      ...req.signers.map(
        (s, idx) =>
          `${idx + 1}. ${s.name} (${s.email}) — ${s.roleTitle} | Status: ${
            s.signed ? `ASSINADO em ${s.signedAt} | Hash: ${s.signatureHash}` : 'PENDENTE'
          }`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Manifesto_${req.docCode}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const typeLabel = (t: SignatureType) => {
    if (t === 'icp_brasil_a1') return 'Fluxo A1 (simulação)';
    if (t === 'icp_brasil_a3') return 'Fluxo A3 (simulação)';
    return 'Registro SHA-256 (demonstração)';
  };

  return (
    <div className="space-y-6">
      <PageHeading title="Assinaturas e aceites" description="Acompanhe solicitações e registre os aceites dos participantes." />
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
          {[
            { id: 'all', label: `Todos (${requests.length})` },
            {
              id: 'pendente',
              label: `Pendentes (${requests.filter((r) => r.status === 'pendente').length})`,
            },
            {
              id: 'assinado',
              label: `Assinados (${requests.filter((r) => r.status === 'assinado').length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div
          role="note"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <strong>Demonstração — sem validade jurídica.</strong> Este módulo registra eventos e hashes de integridade;
          não assina criptograficamente o arquivo, não usa certificado ICP-Brasil e não substitui um provedor de assinatura.
        </div>

        <button
          type="button"
          disabled={documents.length === 0}
          onClick={() => {
            setSelectedDocId(documents[0]?.id || '');
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Nova solicitação
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <PenTool className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Nenhuma solicitação nesta lista
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Crie um registro demonstrativo de participantes e eventos para documentos do GED.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((req) => (
            <div
              key={req.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-semibold">{req.docCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{typeLabel(req.signatureType)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatTimestamp(req.createdAt)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const doc = documents.find((d) => d.id === req.docId);
                      if (doc) onSelectDocument(doc);
                    }}
                    className="text-base font-display font-bold text-slate-900 dark:text-white hover:text-blue-700 dark:hover:text-blue-400 text-left cursor-pointer"
                  >
                    {req.docTitle}
                  </button>
                  <p className="text-[11px] font-mono text-slate-400">
                    SHA-256 Documento: {req.docSha256}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {req.status === 'assinado' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      Concluído (demonstração)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <Clock className="w-4 h-4" />
                      Aguardando Signatários
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDownloadManifest(req)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Manifesto
                  </button>
                </div>
              </div>

              {/* Signers List */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {req.signers.map((signer, idx) => (
                  <div
                    key={idx}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {signer.name} ·{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          {signer.roleTitle}
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {signer.email}
                      </div>
                      {signer.signed && (
                        <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                          Assinado em {formatTimestamp(signer.signedAt)} · Hash:{' '}
                          {signer.signatureHash.slice(0, 20)}...
                        </div>
                      )}
                    </div>

                    {!signer.signed ? (
                      <button
                        type="button"
                        onClick={() => setSigningModalReq({ req, signerIdx: idx })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <PenTool className="w-3.5 h-3.5" />
                        Assinar Agora
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        <ShieldCheck className="w-4 h-4" />
                        Registrado
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Envelope Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateEnvelope}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
              Criar Envelope Santa Sign
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Documento GED
              </label>
              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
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
                Modalidade demonstrativa
              </label>
              <select
                value={sigType}
                onChange={(e) => setSigType(e.target.value as SignatureType)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              >
                <option value="eletronica_avancada">Registro com hash SHA-256 (demonstração)</option>
                <option value="icp_brasil_a1">Fluxo A1 (simulação; sem certificado)</option>
                <option value="icp_brasil_a3">Fluxo A3 (simulação; sem token)</option>
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Signatários
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setSigners((prev) => [
                      ...prev,
                      {
                        name: '',
                        email: '',
                        roleTitle: 'Testemunha',
                        signed: false,
                        signedAt: '',
                        signatureHash: '',
                      },
                    ])
                  }
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  + Adicionar Signatário
                </button>
              </div>
              {signers.map((s, idx) => (
                <div key={idx} className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Nome"
                    value={s.name}
                    onChange={(e) =>
                      setSigners((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                      )
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  />
                  <input
                    type="email"
                    required
                    placeholder="E-mail"
                    value={s.email}
                    onChange={(e) =>
                      setSigners((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, email: e.target.value } : x))
                      )
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Papel"
                    value={s.roleTitle}
                    onChange={(e) =>
                      setSigners((prev) =>
                        prev.map((x, i) =>
                          i === idx ? { ...x, roleTitle: e.target.value } : x
                        )
                      )
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                {busy ? 'Gerando...' : 'Enviar para Assinatura'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Cryptographic Signing Modal */}
      {signingModalReq && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmSignature}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400">
              <ShieldCheck className="w-5 h-5" />
              <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
                Registrar evento demonstrativo
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Este registro <strong>não é uma assinatura digital válida</strong>. Será gravado um hash de evento
              associado à sua conta, sem chave privada, certificado A1/A3 ou validação jurídica.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Texto informativo do signatário (não é certificado)
              </label>
              <input
                type="text"
                required
                value={certSubject}
                onChange={(e) => setCertSubject(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSigningModalReq(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
              >
                {busy ? 'Assinando...' : 'Assinar com SHA-256'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
