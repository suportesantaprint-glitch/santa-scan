import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileArchive,
  Lock,
  PenTool,
  XCircle,
} from 'lucide-react';
import { DocumentStatus, SignatureStatus, WorkflowStatus } from '../types/santaScan';

export const DocStatusText: React.FC<{ status: DocumentStatus }> = ({ status }) => {
  switch (status) {
    case 'aprovado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Aprovado
        </span>
      );
    case 'assinado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
          <PenTool className="w-3.5 h-3.5 shrink-0" />
          Assinado
        </span>
      );
    case 'em_fluxo':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Em aprovação
        </span>
      );
    case 'arquivado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
          <FileArchive className="w-3.5 h-3.5 shrink-0" />
          Arquivado
        </span>
      );
    case 'expurgo_pendente':
    case 'expurgo':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Aguardando exclusão
        </span>
      );
    case 'rascunho':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Rascunho
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Disponível
        </span>
      );
  }
};

export const WorkflowStatusText: React.FC<{ status: WorkflowStatus }> = ({ status }) => {
  switch (status) {
    case 'aprovado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Aprovado
        </span>
      );
    case 'reprovado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Reprovado
        </span>
      );
    case 'devolvido':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Devolvido
        </span>
      );
    case 'cancelado':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Cancelado
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Em Andamento
        </span>
      );
  }
};

export const SignatureStatusText: React.FC<{ status: SignatureStatus }> = ({ status }) => {
  if (status === 'assinado') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Assinado
      </span>
    );
  }
  if (status === 'pendente') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Aguardando Assinatura
      </span>
    );
  }
  return (
    <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
      Não requerida
    </span>
  );
};

export const CheckoutLockText: React.FC<{ checkedOutByName: string }> = ({
  checkedOutByName,
}) => {
  if (!checkedOutByName) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
      <Lock className="w-3 h-3 shrink-0" />
      Em edição por: {checkedOutByName}
    </span>
  );
};
