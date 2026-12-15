import React, { useState } from 'react';
import {
  FileSearch,
  GitBranch,
  Lock,
  PenTool,
  ScanLine,
  ShieldCheck,
} from 'lucide-react';
import { SantaScanLogo } from './SantaScanLogo';
import { formatCnpj } from './WorkspaceUi';

interface LoginScreenProps {
  onLogin: (credentials: { cnpj: string; username: string; password: string }) => Promise<void>;
  loading: boolean;
  error: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  loading,
  error,
}) => {
  const [cnpj, setCnpj] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const pillars = [
    {
      icon: ScanLine,
      title: 'Digitalize ou envie arquivos',
      desc: 'Salve PDFs e imagens. A leitura automática de texto ajuda a preencher os dados.',
    },
    {
      icon: FileSearch,
      title: 'Encontre seus documentos',
      desc: 'Organize em pastas, pesquise pelo conteúdo e acompanhe as versões.',
    },
    {
      icon: GitBranch,
      title: 'Acompanhe aprovações',
      desc: 'Envie documentos para os responsáveis e veja em qual etapa eles estão.',
    },
    {
      icon: PenTool,
      title: 'Registre decisões e prazos',
      desc: 'Veja quem aprovou, o que foi alterado e por quanto tempo guardar cada documento.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] flex flex-col justify-between">
      <header className="w-full max-w-6xl mx-auto px-6 py-6 flex items-center justify-between">
        <SantaScanLogo size="md" />
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Documentos da sua empresa, organizados.
        </span>
      </header>

      <main className="w-full max-w-6xl mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-8">
          <div className="space-y-4">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
              Santa Scan · Gestão de documentos
            </p>
            <h1 className="text-4xl lg:text-5xl font-display font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              Menos procura. Mais organização.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              Guarde notas, contratos e arquivos da empresa em um só lugar.
              Encontre o documento certo e acompanhe quem precisa conferir ou aprovar.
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
                <span>Acesso da sua empresa</span>
              </div>
              <h2 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
                Entrar no Santa Scan
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Informe o CNPJ da empresa e o usuário e senha do funcionário ou setor.
              </p>
            </div>

            {error && (
              <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form className="space-y-4" onSubmit={async (event) => {
              event.preventDefault();
              try { await onLogin({ cnpj, username, password }); }
              finally { setPassword(''); }
            }}>
              <label className="block text-sm text-slate-700 dark:text-slate-300">
                CNPJ da empresa
                <input name="organization" type="text" autoComplete="organization" required maxLength={18}
                  value={cnpj}
                  onChange={({ currentTarget }) => {
                    const value = currentTarget.value;
                    setCnpj(currentTarget.selectionStart === value.length ? formatCnpj(value) : value);
                  }}
                  onBlur={({ currentTarget }) => setCnpj(formatCnpj(currentTarget.value))}
                  placeholder="00.000.000/0000-00" disabled={loading}
                  className="mt-1 w-full px-3 py-2.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800" />
              </label>
              <label className="block text-sm text-slate-700 dark:text-slate-300">
                Usuário do funcionário ou setor
                <input name="username" type="text" autoComplete="username" required maxLength={80}
                  value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Ex.: maria.silva ou financeiro" disabled={loading}
                  className="mt-1 w-full px-3 py-2.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800" />
              </label>
              <label className="block text-sm text-slate-700 dark:text-slate-300">
                Senha
                <input name="password" type="password" autoComplete="current-password" required maxLength={256}
                  value={password} onChange={(e) => setPassword(e.target.value)} disabled={loading}
                  className="mt-1 w-full px-3 py-2.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800" />
              </label>
              <button type="submit" disabled={loading}
                className="w-full flex items-center justify-center gap-3 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer">
                <ShieldCheck className="w-4 h-4" />{loading ? 'Entrando...' : 'Entrar no Santa Scan'}
              </button>
              <p className="text-xs text-slate-500">Esqueceu sua senha? Solicite a redefinição ao administrador da empresa.</p>
            </form>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Acesso por empresa</span>
              <span aria-hidden="true">·</span>
              <span>Histórico de alterações</span>
              <span aria-hidden="true">·</span>
              <span>Permissões por usuário</span>
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-6 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-200/70 dark:border-slate-800">
        <span>Santa Scan</span>
        <span>Organização para o seu dia a dia</span>
      </footer>
    </div>
  );
};
