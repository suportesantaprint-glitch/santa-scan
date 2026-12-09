import React, { useState, useRef } from 'react';
import { isEmailAuthEnabled } from '../firebase';
import {
  FileSearch,
  GitBranch,
  Lock,
  PenTool,
  ScanLine,
  ShieldCheck,
} from 'lucide-react';
import { SantaScanLogo } from './SantaScanLogo';
import { EmailAuthForm } from './EmailAuthForm';

interface LoginScreenProps {
  onLogin: () => Promise<void>;
  loading: boolean;
  error: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  loading,
  error,
}) => {
  const [emailBusy, setEmailBusy] = useState(false);
  const operation = useRef<'email' | 'google' | null>(null);
  function beginEmail(): boolean {
    if (operation.current || loading) return false;
    operation.current = 'email'; setEmailBusy(true); return true;
  }
  function finishEmail() {
    if (operation.current === 'email') operation.current = null;
    setEmailBusy(false);
  }
  async function googleLogin() {
    if (operation.current || loading) return;
    operation.current = 'google';
    try { await onLogin(); }
    finally { if (operation.current === 'google') operation.current = null; }
  }
  const pillars = [
    {
      icon: ScanLine,
      title: 'Captura Inteligente & OCR',
      desc: 'Digitalização com extração automática de texto e metadados por IA.',
    },
    {
      icon: FileSearch,
      title: 'GED & Controle de Versões',
      desc: 'Taxonomia departamental, check-in/check-out e busca full-text instantânea.',
    },
    {
      icon: GitBranch,
      title: 'BPM & Automação de Fluxos',
      desc: 'Modelagem de processos com etapas, SLAs, pareceres e protocolo auditável.',
    },
    {
      icon: PenTool,
      title: 'Santa Sign & Temporalidade',
      desc: 'Assinatura eletrônica SHA-256, tabela de retenção e trilha LGPD imutável.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] flex flex-col justify-between">
      <header className="w-full max-w-6xl mx-auto px-6 py-6 flex items-center justify-between">
        <SantaScanLogo size="md" />
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Plataforma Corporativa ECM · GED · BPM
        </span>
      </header>

      <main className="w-full max-w-6xl mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-8">
          <div className="space-y-4">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
              Gestão Documental Corporativa de Ponta a Ponta
            </p>
            <h1 className="text-4xl lg:text-5xl font-display font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              Centralize documentos, automatize aprovações e garanta conformidade.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              O Santa Scan reúne captura com OCR inteligente, repositório GED com
              versionamento e bloqueio de edição, motor de fluxos BPM, assinatura
              eletrônica e tabela de temporalidade em um único ambiente.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
            {pillars.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2"
                >
                  <Icon className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-xs">
                <Lock className="w-4 h-4" />
                <span>Acesso Autenticado · Tenant Isolado</span>
              </div>
              <h2 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
                Entrar no Santa Scan
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {isEmailAuthEnabled ? 'Utilize e-mail e senha ou sua conta Google' : 'Utilize sua conta Google'} para acessar o repositório documental e suas tarefas de workflow.
              </p>
            </div>

            {error && (
              <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {isEmailAuthEnabled && <><EmailAuthForm disabled={loading} onBegin={beginEmail} onFinish={finishEmail} /><div className="text-center text-xs text-slate-500">ou</div></>}
            <button
              type="button"
              disabled={loading || emailBusy}
              onClick={() => void googleLogin()}
              className="w-full flex items-center justify-center gap-3 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              {loading ? 'Autenticando...' : 'Entrar com Google Corporativo'}
            </button>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Auditoria &amp; LGPD</span>
              <span aria-hidden="true">·</span>
              <span>SHA-256 Verificado</span>
              <span aria-hidden="true">·</span>
              <span>RBAC Nativo</span>
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-6 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-200/70 dark:border-slate-800">
        <span>Santa Scan ECM</span>
        <span>Segurança, Rastreabilidade e Governança Documental</span>
      </footer>
    </div>
  );
};
