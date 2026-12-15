import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  FolderArchive,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PenTool,
  ScanLine,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import {
  AuditLog,
  DocumentRecord,
  DocumentType,
  Folder,
  RetentionPolicy,
  SignatureRequest,
  UserProfile,
  WorkflowDefinition,
  WorkflowInstance,
  Workspace,
  WorkspaceMember,
  WorkspaceNotification,
} from './types/santaScan';
import {
  ensureUserAndWorkspaceBootstrap,
  fetchWorkspaceData,
} from './services/santaScanService';
import { seedCorporateWorkspace } from './services/seedService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { VerifyEmailScreen } from './components/VerifyEmailScreen';
import { authErrorMessage } from './utils/authErrors';
import { DashboardView } from './components/DashboardView';
import { GedView } from './components/GedView';
import { CaptureOcrView } from './components/CaptureOcrView';
import { BpmView } from './components/BpmView';
import { SignatureView } from './components/SignatureView';
import { GovernanceView } from './components/GovernanceView';
import { DocumentDetailModal } from './components/DocumentDetailModal';
import { SantaScanLogo } from './components/SantaScanLogo';

type NavTab = 'dashboard' | 'ged' | 'capture' | 'bpm' | 'sign' | 'governance';

function SantaScanWorkspace() {
  const sessionEpoch = useRef(0);
  const loadSequence = useRef(0);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [retentionPolicies, setRetentionPolicies] = useState<RetentionPolicy[]>([]);
  const [docTypes, setDocTypes] = useState<DocumentType[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [workflowInstances, setWorkflowInstances] = useState<WorkflowInstance[]>([]);
  const [signatureRequests, setSignatureRequests] = useState<SignatureRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDocOverride, setSelectedDocOverride] = useState<DocumentRecord | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return typeof window !== 'undefined' && localStorage.getItem('santa_scan_theme') === 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('santa_scan_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('santa_scan_theme', 'light');
    }
  }, [darkMode]);

  const clearWorkspaceData = useCallback(() => {
    setMembers([]); setFolders([]); setRetentionPolicies([]); setDocTypes([]);
    setDocuments([]); setWorkflows([]); setWorkflowInstances([]); setSignatureRequests([]);
    setAuditLogs([]); setNotifications([]); setSelectedDocId(null); setSelectedDocOverride(null);
  }, []);

  const loadAllWorkspaceData = useCallback(async (wsId: string, epoch: number) => {
    if (sessionEpoch.current !== epoch) return;
    const sequence = ++loadSequence.current;
    const current = () => sessionEpoch.current === epoch && loadSequence.current === sequence;
    setLoadingData(true);
    try {
      const data = await fetchWorkspaceData(wsId);
      if (!current()) return;
      setMembers(data.members);
      setFolders(data.folders);
      setRetentionPolicies(data.retentionPolicies);
      setDocTypes(data.docTypes);
      setDocuments(data.documents);
      setWorkflows(data.workflows);
      setWorkflowInstances(data.workflowInstances);
      setSignatureRequests(data.signatureRequests);
      setAuditLogs(data.auditLogs);
      setNotifications(data.notifications);
      // A refreshed authorization result supersedes any earlier search result.
      setSelectedDocOverride(null);
      setSelectedDocId(id => data.documents.some(doc => doc.id === id) ? id : null);
    } catch (err) {
      if (!current()) return;
      clearWorkspaceData();
      setProfile(null); setWorkspace(null);
      setAuthError(err instanceof Error ? err.message : 'Não foi possível validar o acesso ao workspace.');
      throw err;
    } finally {
      if (current()) setLoadingData(false);
    }
  }, [clearWorkspaceData]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const epoch = ++sessionEpoch.current;
      ++loadSequence.current;
      clearWorkspaceData();
      setProfile(null); setWorkspace(null); setAuthError(null);
      setLoadingData(false); setSeeding(false); setActiveTab('dashboard');
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user?.emailVerified) return;
      try {
        const boot = await ensureUserAndWorkspaceBootstrap(user);
        if (sessionEpoch.current !== epoch || auth.currentUser?.uid !== user.uid) return;
        setProfile(boot.profile);
        setWorkspace(boot.workspace);
        await loadAllWorkspaceData(boot.workspace.id, epoch);
      } catch (err) {
        if (sessionEpoch.current !== epoch) return;
        clearWorkspaceData();
        setProfile(null); setWorkspace(null);
        setAuthError(err instanceof Error ? err.message : 'Erro ao inicializar workspace.');
      }
    });
    return () => { ++sessionEpoch.current; ++loadSequence.current; unsub(); };
  }, [clearWorkspaceData, loadAllWorkspaceData]);

  const epoch = sessionEpoch.current;
  const handleLogin = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        authErrorMessage(err)
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const handleSeedWorkspace = async () => {
    if (!workspace || !firebaseUser || !profile) return;
    setSeeding(true);
    try {
      await seedCorporateWorkspace({
        workspaceId: workspace.id,
        userId: firebaseUser.uid,
        userName: profile.displayName,
        userEmail: firebaseUser.email || 'usuario@santascan.local',
      });
      await loadAllWorkspaceData(workspace.id, epoch);
    } finally {
      if (sessionEpoch.current === epoch) setSeeding(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] text-sm text-slate-500">
        Inicializando Santa Scan...
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <LoginScreen onLogin={handleLogin} loading={authLoading} error={authError} />
    );
  }

  if (!firebaseUser.emailVerified) {
    return <VerifyEmailScreen key={firebaseUser.uid} user={firebaseUser} />;
  }

  if (!workspace || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] text-sm text-slate-500">
        {authError ? (
          <div className="max-w-md p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
            <p className="text-red-600 font-medium">{authError}</p>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
            >
              Sair e tentar novamente
            </button>
          </div>
        ) : (
          'Carregando repositório corporativo...'
        )}
      </div>
    );
  }

  const currentMember = members.find((m) => m.userId === firebaseUser.uid);
  const isAdmin =
    currentMember?.status === 'ativo' && currentMember.role === 'admin';

  const selectedDoc =
    documents.find((d) => d.id === selectedDocId) ||
    (selectedDocOverride?.id === selectedDocId ? selectedDocOverride : null);
  const handleSelectDocument = (doc: DocumentRecord) => {
    setSelectedDocId(doc.id);
    setSelectedDocOverride(doc);
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'dashboard', label: 'Painel Executivo', icon: LayoutDashboard },
    { id: 'ged', label: 'Repositório GED', icon: FolderArchive, badge: documents.length },
    { id: 'capture', label: 'Captura & OCR', icon: ScanLine },
    {
      id: 'bpm',
      label: 'Processos BPM',
      icon: GitBranch,
      badge: workflowInstances.filter((w) => w.status === 'em_andamento').length,
    },
    {
      id: 'sign',
      label: 'Santa Sign',
      icon: PenTool,
      badge: signatureRequests.filter((s) => s.status === 'pendente').length,
    },
    { id: 'governance', label: 'Governança & LGPD', icon: Shield },
  ];

  const activeTitle =
    navItems.find((n) => n.id === activeTab)?.label || 'Santa Scan';

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="h-18 px-4 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
          <SantaScanLogo size="sm" />
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate text-right">
            {workspace.plan}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-700 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {profile.displayName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {currentMember?.role || profile.role} · {workspace.plan}
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Encerrar Sessão
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <SantaScanLogo size="sm" />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm rounded-lg cursor-pointer ${
                      active
                        ? 'bg-blue-700 text-white font-medium'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir menu"
              className="lg:hidden p-2 text-slate-600 dark:text-slate-300 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline">Santa Scan</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {activeTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label="Alternar tema"
              className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('capture')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5" />
              Capturar OCR
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {loadingData && documents.length === 0 && folders.length === 0 ? (
            <div className="space-y-4">
              <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
              <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  documents={documents}
                  folders={folders}
                  workflowInstances={workflowInstances}
                  signatureRequests={signatureRequests}
                  auditLogs={auditLogs}
                  seeding={seeding}
                  onSeedWorkspace={handleSeedWorkspace}
                  onNavigate={setActiveTab}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'ged' && (
                <GedView
                  key={workspace.id}
                  isAdmin={isAdmin}
                  workspaceId={workspace.id}
                  folders={folders}
                  documents={documents}
                  docTypes={docTypes}
                  retentionPolicies={retentionPolicies}
                  currentUserId={firebaseUser.uid}
                  currentUserName={profile.displayName}
                  onSelectDocument={handleSelectDocument}
                  onGoToCapture={() => setActiveTab('capture')}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                />
              )}

              {activeTab === 'capture' && (
                <CaptureOcrView
                  isAdmin={isAdmin}
                  key={workspace.id}
                  workspaceId={workspace.id}
                  folders={folders}
                  docTypes={docTypes}
                  retentionPolicies={retentionPolicies}
                  currentUserId={firebaseUser.uid}
                  currentUserName={profile.displayName}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                  onGoToGed={() => setActiveTab('ged')}
                />
              )}

              {activeTab === 'bpm' && (
                <BpmView
                  workspaceId={workspace.id}
                  workflows={workflows}
                  instances={workflowInstances}
                  documents={documents}
                  docTypes={docTypes}
                  currentUserId={firebaseUser.uid}
                  currentUserName={profile.displayName}
                  currentUserRole={currentMember?.role || profile.role}
                  isAdmin={isAdmin}
                  members={members}
                  notifications={notifications}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'sign' && (
                <SignatureView
                  workspaceId={workspace.id}
                  requests={signatureRequests}
                  documents={documents}
                  currentUserId={firebaseUser.uid}
                  currentUserName={profile.displayName}
                  currentUserEmail={firebaseUser.email || 'usuario@santascan.local'}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'governance' && (
                <GovernanceView
                  workspace={workspace}
                  docTypes={docTypes}
                  retentionPolicies={retentionPolicies}
                  members={members}
                  documents={documents}
                  auditLogs={auditLogs}
                  currentUserId={firebaseUser.uid}
                  currentUserName={profile.displayName}
                  isAdmin={isAdmin}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                />
              )}
            </>
          )}
        </main>
      </div>

      {selectedDoc && (
        <DocumentDetailModal
          workspaceId={workspace.id}
          docRecord={selectedDoc}
          docTypes={docTypes}
          workflows={workflows}
          currentUserId={firebaseUser.uid}
          currentUserName={profile.displayName}
          currentUserEmail={firebaseUser.email || 'usuario@santascan.local'}
          isAdmin={isAdmin}
          onClose={() => setSelectedDocId(null)}
          onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SantaScanWorkspace />
    </ErrorBoundary>
  );
}
