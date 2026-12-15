import React, { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react';
import {
  User,
  onAuthStateChanged,
  signOut,
} from './auth';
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
  Building2,
  UserRound,
  Settings,
  Plus,
  Clock3,
  X,
} from 'lucide-react';
import { auth } from './platform';
import { loginWithCompany } from './services/authService';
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
  fetchReceivedDocument,
  fetchUnreadNotifications,
  fetchWorkspaceData,
  markWorkspaceNotificationRead,
} from './services/santaScanService';
import { seedCorporateWorkspace } from './services/seedService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
const DashboardView = lazy(() => import('./components/DashboardView').then((module) => ({ default: module.DashboardView })));
const GedView = lazy(() => import('./components/GedView').then((module) => ({ default: module.GedView })));
const CaptureOcrView = lazy(() => import('./components/CaptureOcrView').then((module) => ({ default: module.CaptureOcrView })));
const BpmView = lazy(() => import('./components/BpmView').then((module) => ({ default: module.BpmView })));
const SignatureView = lazy(() => import('./components/SignatureView').then((module) => ({ default: module.SignatureView })));
const GovernanceView = lazy(() => import('./components/GovernanceView').then((module) => ({ default: module.GovernanceView })));
const DocumentDetailModal = lazy(() => import('./components/DocumentDetailModal').then((module) => ({ default: module.DocumentDetailModal })));
import { PageHeading, formatCnpj, roleNames } from './components/WorkspaceUi';
import { PasswordSettings } from './components/PasswordSettings';
import { SantaScanLogo } from './components/SantaScanLogo';

type NavTab = 'dashboard' | 'ged' | 'capture' | 'bpm' | 'sign' | 'governance' | 'account';

function SantaScanWorkspace() {
  const sessionEpoch = useRef(0);
  const loadSequence = useRef(0);
  const notificationSequence = useRef(0);
  const selectionSequence = useRef(0);
  const [authReady, setAuthReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<User | null>(null);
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

  const validTabs: NavTab[] = ['dashboard', 'ged', 'capture', 'bpm', 'sign', 'governance', 'account'];
  const [activeTab, updateActiveTab] = useState<NavTab>(() => validTabs.includes(location.hash.slice(1) as NavTab) ? location.hash.slice(1) as NavTab : 'dashboard');
  const [documentSearch, setDocumentSearch] = useState('');
  const [pageError, setPageError] = useState('');
  const setActiveTab = (tab: NavTab) => { updateActiveTab(tab); location.hash = tab; setMobileNavOpen(false); };
  useEffect(() => {
    const changed = () => { const tab = location.hash.slice(1) as NavTab; updateActiveTab(validTabs.includes(tab) ? tab : 'dashboard'); };
    window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed);
  }, []);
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
    ++notificationSequence.current;
    ++selectionSequence.current;
    setMembers([]); setFolders([]); setRetentionPolicies([]); setDocTypes([]);
    setDocuments([]); setWorkflows([]); setWorkflowInstances([]); setSignatureRequests([]);
    setAuditLogs([]); setNotifications([]); setSelectedDocId(null); setSelectedDocOverride(null);
    setDocumentSearch(''); setMobileNavOpen(false);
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
      setLoadingData(false); setSeeding(false); setPageError(''); if (!user) setActiveTab('dashboard');
      setSessionUser(user);
      setAuthReady(true);
      if (!user) return;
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
  useEffect(() => {
    if (!workspace || !sessionUser || loadingData || activeTab !== 'dashboard') return;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden || auth.currentUser !== sessionUser) return;
      pending = true;
      const request = ++notificationSequence.current;
      try {
        const unread = await fetchUnreadNotifications(workspace.id, sessionUser.uid);
        if (request === notificationSequence.current && sessionEpoch.current === epoch && auth.currentUser === sessionUser) {
          setNotifications(unread);
        }
      } catch {
        // Keep the last successful list during a temporary network failure.
      } finally { pending = false; }
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ++notificationSequence.current;
      ++selectionSequence.current;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [activeTab, epoch, loadingData, sessionUser, workspace]);

  const handleLogin = async (credentials: { cnpj: string; username: string; password: string }) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await loginWithCompany(credentials);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Não foi possível entrar. Confira CNPJ, usuário e senha.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const handleSeedWorkspace = async () => {
    if (!workspace || !sessionUser || !profile) return;
    setSeeding(true);
    try {
      await seedCorporateWorkspace({
        workspaceId: workspace.id,
        userId: sessionUser.uid,
        userName: profile.displayName,
        userEmail: sessionUser.email || 'usuario@santascan.local',
      });
      await loadAllWorkspaceData(workspace.id, epoch);
    } catch (err) { if (sessionEpoch.current === epoch) setPageError(err instanceof Error ? err.message : 'Não foi possível carregar os exemplos.');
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

  if (!sessionUser) {
    return (
      <LoginScreen onLogin={handleLogin} loading={authLoading} error={authError} />
    );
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

  const currentMember = members.find((m) => m.userId === sessionUser.uid);
  const isAdmin =
    currentMember?.status === 'ativo' && currentMember.role === 'admin';

  const selectedDoc =
    documents.find((d) => d.id === selectedDocId) ||
    (selectedDocOverride?.id === selectedDocId ? selectedDocOverride : null);
  const handleSelectDocument = (doc: DocumentRecord) => {
    if (sessionEpoch.current !== epoch || doc.workspaceId !== workspace.id) return;
    ++selectionSequence.current;
    setSelectedDocId(doc.id);
    setSelectedDocOverride(doc);
  };

  const receivedScans = notifications.filter(item => item.kind === 'scan_received' && !item.read &&
    item.workspaceId === workspace.id && item.recipientId === sessionUser.uid);
  const openReceivedScan = async (notification: WorkspaceNotification) => {
    if (!receivedScans.includes(notification) || auth.currentUser !== sessionUser) return;
    const selection = ++selectionSequence.current;
    const current = () => sessionEpoch.current === epoch && auth.currentUser === sessionUser;
    // Resolve the latest ACL even for a cached document, including scans outside the first page.
    const scan = await fetchReceivedDocument(workspace.id, notification.entityId);
    if (!current() || selection !== selectionSequence.current) return;
    setDocuments(list => list.map(item => item.id === scan.id ? scan : item));
    handleSelectDocument(scan);
    try {
      await markWorkspaceNotificationRead({ workspaceId: workspace.id, notificationId: notification.id });
      if (!current()) return;
      ++notificationSequence.current;
      setNotifications(list => list.filter(item => item.id !== notification.id));
    } catch {
      if (current()) throw new Error('O documento foi aberto, mas o aviso continua pendente. Tente novamente.');
    }
  };

  const pendingTasks = workflowInstances.filter(w => w.status === 'em_andamento' && (isAdmin || (w.currentAssigneeId ? w.currentAssigneeId === sessionUser.uid : w.currentAssigneeRole === currentMember?.role))).length;
  const navItems = [
    { id: 'dashboard' as NavTab, label: 'Início', icon: LayoutDashboard, badge: receivedScans.length },
    { id: 'ged' as NavTab, label: 'Meus documentos', icon: FolderArchive, badge: documents.length },
    { id: 'capture' as NavTab, label: 'Adicionar documento', icon: Plus, badge: 0 },
    { id: 'bpm' as NavTab, label: 'Pendências', icon: Clock3, badge: pendingTasks },
    { id: 'sign' as NavTab, label: 'Assinaturas', icon: PenTool, badge: signatureRequests.filter(s => s.status === 'pendente').length },
    { id: 'governance' as NavTab, label: 'Administração', icon: Settings, badge: 0 },
  ];
  const activeTitle = activeTab === 'account' ? 'Minha conta' : navItems.find(n => n.id === activeTab)?.label || 'Início';
  const navigation = <nav aria-label="Menu principal" className="flex-1 px-3 py-3">
    <p className="nav-group-label">Dia a dia</p>
    {navItems.map((item, index) => <React.Fragment key={item.id}>
      {index === 5 && <p className="nav-group-label">Configurações</p>}
      <button type="button" className="nav-link" aria-current={activeTab === item.id ? 'page' : undefined} onClick={() => { if (item.id === 'ged') setDocumentSearch(''); setActiveTab(item.id); }}>
        <item.icon size={19} className="shrink-0" /><span className="flex-1">{item.label}</span>{item.badge > 0 && <span className="count-pill">{item.badge}</span>}
      </button>
    </React.Fragment>)}
  </nav>;

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      <a href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 z-[80] btn-primary">Ir para o conteúdo</a>
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-[252px] flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-20 px-6 flex items-center border-b border-slate-100 dark:border-slate-800"><SantaScanLogo size="sm" /></div>
        <div className="mx-4 mt-5 p-3 rounded-lg bg-slate-50 dark:bg-slate-800 flex gap-3"><Building2 size={18} className="text-slate-400 mt-1 shrink-0" /><div className="min-w-0"><p className="text-xs font-semibold break-words leading-relaxed" title={workspace.name}>{workspace.name}</p><p className="text-[11px] text-slate-500 mt-1">{formatCnpj(workspace.cnpj)}</p></div></div>
        {navigation}
        <div className="m-3 p-3 border-t border-slate-100 dark:border-slate-800">
          <button type="button" className="flex items-center gap-3 w-full text-left py-3" onClick={() => setActiveTab('account')}><span className="rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 w-9 h-9 flex items-center justify-center font-semibold shrink-0">{profile.displayName.charAt(0)}</span><span className="min-w-0"><span className="block text-xs font-semibold truncate">{profile.displayName}</span><span className="block text-xs text-slate-500 mt-1">{roleNames[currentMember?.role || profile.role]}</span></span></button>
          <button type="button" onClick={handleLogout} className="nav-link text-xs"><LogOut size={16} />Sair da conta</button>
        </div>
      </aside>
      {mobileNavOpen && <div className="fixed inset-0 z-50 lg:hidden flex"><button className="absolute inset-0 bg-slate-950/50" aria-label="Fechar menu" onClick={() => setMobileNavOpen(false)} /><aside className="relative w-[280px] bg-white dark:bg-slate-900 flex flex-col shadow-xl"><div className="h-20 px-5 flex items-center justify-between border-b border-slate-100 dark:border-slate-800"><SantaScanLogo size="sm" /><button aria-label="Fechar menu" className="icon-button" onClick={() => setMobileNavOpen(false)}><X size={20} /></button></div>{navigation}<div className="p-4 border-t border-slate-200 dark:border-slate-800"><button className="nav-link" onClick={() => setActiveTab('account')}><UserRound size={18} />Minha conta</button><button className="nav-link" onClick={handleLogout}><LogOut size={18} />Sair da conta</button></div></aside></div>}
      <div className="lg:ml-[252px] min-w-0">
        <header className="h-20 px-4 sm:px-8 bg-white/95 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0"><button type="button" className="icon-button lg:hidden" aria-label="Abrir menu" onClick={() => setMobileNavOpen(true)}><Menu size={21} /></button><h1 className="font-semibold text-sm truncate">{activeTitle}</h1></div>
          <div className="flex items-center gap-2 sm:gap-4"><span className="text-xs text-slate-400 hidden md:inline">Documentos da sua empresa, em um só lugar.</span><button type="button" onClick={() => setDarkMode(prev => !prev)} aria-label={darkMode ? 'Usar tema claro' : 'Usar tema escuro'} className="icon-button">{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button>{activeTab !== 'capture' && <button type="button" className="btn-primary" onClick={() => setActiveTab('capture')}><Plus size={17} /><span className="hidden sm:inline">Adicionar documento</span><span className="sm:hidden">Adicionar</span></button>}</div>
        </header>
        <main id="main-content" tabIndex={-1} className="p-4 sm:p-8 max-w-[1440px] mx-auto outline-none">
          {pageError && <p role="alert" className="feedback-error mb-5">{pageError}</p>}
          {loadingData && documents.length === 0 && folders.length === 0 ? (
            <div className="space-y-4">
              <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
              <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              <Suspense fallback={<div role="status" className="surface p-10 text-center text-sm text-slate-500">Carregando esta página...</div>}>
              {activeTab === 'dashboard' && (
                <DashboardView
                  receivedScans={receivedScans}
                  onOpenScan={openReceivedScan}
                  documents={documents}
                  folders={folders}
                  workflowInstances={workflowInstances}
                  signatureRequests={signatureRequests}
                  currentUserId={sessionUser.uid}
                  currentRole={currentMember?.role || profile.role}
                  isAdmin={isAdmin}
                  displayName={profile.displayName}
                  onSearch={(query) => { setDocumentSearch(query); setActiveTab('ged'); }}
                  onNavigate={setActiveTab}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'account' && <><PageHeading title="Minha conta" description="Confira seu acesso e altere sua senha." /><div className="max-w-2xl space-y-5"><div className="surface p-6"><p className="font-semibold">{profile.displayName}</p><p className="text-sm text-slate-500 mt-2">{roleNames[currentMember?.role || profile.role]} · {currentMember?.department}</p><p className="text-sm text-slate-500 mt-2">{workspace.name} · {formatCnpj(workspace.cnpj)}</p></div><PasswordSettings workspaceId={workspace.id} /></div></>}

              {activeTab === 'ged' && (
                <GedView
                  key={workspace.id}
                  isAdmin={isAdmin}
                  initialSearch={documentSearch}
                  workspaceId={workspace.id}
                  folders={folders}
                  documents={documents}
                  docTypes={docTypes}
                  retentionPolicies={retentionPolicies}
                  currentUserId={sessionUser.uid}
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
                  currentUserId={sessionUser.uid}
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
                  currentUserId={sessionUser.uid}
                  currentUserName={profile.displayName}
                  currentUserRole={currentMember?.role || profile.role}
                  isAdmin={isAdmin}
                  members={members}
                  notifications={notifications.filter(item => item.kind !== 'scan_received')}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'sign' && (
                <SignatureView
                  workspaceId={workspace.id}
                  requests={signatureRequests}
                  documents={documents}
                  currentUserId={sessionUser.uid}
                  currentUserName={profile.displayName}
                  currentUserEmail={sessionUser.email || 'usuario@santascan.local'}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                  onSelectDocument={handleSelectDocument}
                />
              )}

              {activeTab === 'governance' && (
                <GovernanceView
                  seeding={seeding}
                  onSeedWorkspace={handleSeedWorkspace}
                  workspace={workspace}
                  docTypes={docTypes}
                  retentionPolicies={retentionPolicies}
                  members={members}
                  documents={documents}
                  auditLogs={auditLogs}
                  currentUserId={sessionUser.uid}
                  currentUserName={profile.displayName}
                  isAdmin={isAdmin}
                  onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
                />
              )}
              </Suspense>
            </>
          )}
        </main>
      </div>

      {selectedDoc && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 text-white">Carregando documento...</div>}>
        <DocumentDetailModal
          key={workspace.id + ':' + selectedDoc.id + ':' + sessionUser.uid}
          workspaceId={workspace.id}
          docRecord={selectedDoc}
          docTypes={docTypes}
          workflows={workflows}
          currentUserId={sessionUser.uid}
          currentUserName={profile.displayName}
          currentUserEmail={sessionUser.email || 'usuario@santascan.local'}
          isAdmin={isAdmin}
          onClose={() => setSelectedDocId(null)}
          onRefresh={() => loadAllWorkspaceData(workspace.id, epoch)}
        />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-500">Carregando Santa Scan...</div>}><SantaScanWorkspace /></Suspense>
    </ErrorBoundary>
  );
}
