import { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  CheckCircle2,
  DatabaseBackup,
  FolderOpen,
  Globe,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Plus,
  Server,
  Shield,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import type { AuthMode, DomainEvent, Instance, User, Website } from './shared/types.js';
import {
  api,
  ApiClientError,
  setActiveOperatorUserId,
  setSessionBearerToken,
  setUnauthorizedHandler,
} from './client/api.js';
import { CreateWorkspaceModal } from './client/components/CreateWorkspaceModal.js';
import { AdminPage } from './client/pages/AdminPage.js';
import { ArchitecturePage } from './client/pages/ArchitecturePage.js';
import { BackupsPage } from './client/pages/BackupsPage.js';
import { StoragePage } from './client/pages/StoragePage.js';
import { WebsiteBuilderPage } from './client/pages/WebsiteBuilderPage.js';
import { WorkspaceDetailPage } from './client/pages/WorkspaceDetailPage.js';
import { WorkspacesPage } from './client/pages/WorkspacesPage.js';

type NavRoute = 'workspaces' | 'websites' | 'storage' | 'backups' | 'architecture' | 'admin';
type AuthState = 'checking' | 'unauthenticated' | 'authenticated';

interface ToastItem {
  id: string;
  kind: 'success' | 'error';
  title: string;
  summary: string;
}

const TOAST_EVENTS = new Set([
  'instance.app_installed',
  'instance.domain_active',
  'instance.credentials_rotated',
  'instance.deleted',
  'backup.completed',
  'backup.restored',
  'website.published',
  'job.failed',
]);

function parseUrlLocation(): {
  route: NavRoute;
  instanceId: string | null;
  websiteTargetId: string | null;
  loginRequested: boolean;
  authError: string | null;
  returnTo: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      route: 'workspaces',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError: null,
      returnTo: null,
    };
  }
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const authError = params.get('error');
  const returnTo = params.get('returnTo');

  if (pathname === '/login') {
    return {
      route: 'workspaces',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: true,
      authError,
      returnTo,
    };
  }
  const instanceWebsiteMatch = pathname.match(/^\/(?:dashboard\/)?instances\/([^/]+)\/website$/);
  if (instanceWebsiteMatch?.[1]) {
    return {
      route: 'websites',
      instanceId: null,
      websiteTargetId: decodeURIComponent(instanceWebsiteMatch[1]),
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  const instanceMatch = pathname.match(/^\/(?:dashboard\/)?instances\/([^/]+)$/);
  if (instanceMatch?.[1]) {
    return {
      route: 'workspaces',
      instanceId: decodeURIComponent(instanceMatch[1]),
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  const websiteMatch = pathname.match(/^\/websites\/([^/]+)$/);
  if (websiteMatch?.[1]) {
    return {
      route: 'websites',
      instanceId: null,
      websiteTargetId: decodeURIComponent(websiteMatch[1]),
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  if (pathname === '/websites') {
    return {
      route: 'websites',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  if (pathname === '/storage') {
    return {
      route: 'storage',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  if (pathname === '/backups') {
    return {
      route: 'backups',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  if (pathname === '/architecture') {
    return {
      route: 'architecture',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  if (pathname === '/admin') {
    return {
      route: 'admin',
      instanceId: null,
      websiteTargetId: null,
      loginRequested: false,
      authError,
      returnTo: null,
    };
  }
  return {
    route: 'workspaces',
    instanceId: null,
    websiteTargetId: null,
    loginRequested: false,
    authError,
    returnTo: null,
  };
}

function buildUrlPath(route: NavRoute, instanceId: string | null): string {
  if (route === 'workspaces') {
    return instanceId ? `/instances/${encodeURIComponent(instanceId)}` : '/';
  }
  return `/${route}`;
}

export default function App() {
  const initialLoc = parseUrlLocation();
  const [route, setRoute] = useState<NavRoute>(initialLoc.route);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(initialLoc.instanceId);
  const [websiteInstanceId, setWebsiteInstanceId] = useState<string | null>(initialLoc.websiteTargetId);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [authState, setAuthState] = useState<AuthState>('checking');
  const [authMode, setAuthMode] = useState<AuthMode>('operator-session');
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [adminClaimed, setAdminClaimed] = useState(true);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeConfirm, setPasscodeConfirm] = useState('');
  const [passcodeBusy, setPasscodeBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(initialLoc.authError);
  const [pendingReturnTo] = useState<string | null>(initialLoc.returnTo);
  const [signedOutManually, setSignedOutManually] = useState<boolean>(initialLoc.loginRequested);
  const [selectedLoginOperator, setSelectedLoginOperator] = useState<string>('usr_admin_1');

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [operators, setOperators] = useState<User[]>([]);
  const [baseDomain, setBaseDomain] = useState('apps.erp-control.io');
  const [instances, setInstances] = useState<Instance[]>([]);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem('erpnext-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('erpnext-theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('erpnext-theme', 'light');
    }
  }, [darkMode]);

  const navigate = useCallback((nextRoute: NavRoute, nextInstanceId: string | null = null) => {
    setRoute(nextRoute);
    setSelectedInstanceId(nextInstanceId);
    if (typeof window !== 'undefined') {
      const targetPath = buildUrlPath(nextRoute, nextInstanceId);
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseUrlLocation();
      setRoute(parsed.route);
      setSelectedInstanceId(parsed.instanceId);
      if (parsed.websiteTargetId) {
        setWebsiteInstanceId(parsed.websiteTargetId);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthState('unauthenticated');
      setCurrentUser(null);
      setInstances([]);
      setWebsites([]);
      setLoading(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [sessionRes, instRes, webRes] = await Promise.all([
        api.getSession(),
        api.listInstances(),
        api.listWebsites(),
      ]);
      setCurrentUser(sessionRes.user);
      setOperators(sessionRes.availableOperators);
      setBaseDomain(sessionRes.baseDomain);
      if (sessionRes.capabilities?.authMode) {
        setAuthMode(sessionRes.capabilities.authMode);
      }
      setInstances(instRes.instances);
      setWebsites(webRes.websites);
      if (websiteInstanceId) {
        const matchedWeb = webRes.websites.find((w) => w.id === websiteInstanceId);
        if (matchedWeb) {
          setWebsiteInstanceId(matchedWeb.instanceId);
        }
      }
      setAuthState('authenticated');
      if (sessionRes.user.role !== 'admin' && route === 'admin') {
        navigate('workspaces', null);
      }
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 429 || err.status === 503 || err.code === 'THROTTLED')) {
        // Soft backoff: do not throw noisy uncaught errors during rate limiting
        console.warn('Workspace sync temporarily backed off due to upstream rate limit (429/503). Retrying shortly.');
      } else {
        console.error('Failed to sync workspace state:', err);
      }
    } finally {
      setLoading(false);
    }
  }, [navigate, route]);

  // Initial auth guard check before loading data or opening SSE
  useEffect(() => {
    let active = true;
    const bootstrapAuth = async () => {
      try {
        const status = await api.getAuthStatus();
        if (!active) return;
        setAuthMode(status.authMode);
        setBaseDomain(status.baseDomain);
        setPasscodeRequired(Boolean(status.passcodeRequired));
        setAdminClaimed(status.adminClaimed ?? true);
        if (!status.authenticated || (status.authMode === 'operator-session' && !status.passcodeRequired && signedOutManually)) {
          setAuthState('unauthenticated');
          setCurrentUser(null);
          setLoading(false);
          return;
        }
        setAuthState('authenticated');
        await loadWorkspaceData();
      } catch (err) {
        if (!active) return;
        console.error('Failed to verify authentication status:', err);
        setAuthState('unauthenticated');
        setLoading(false);
      }
    };
    void bootstrapAuth();
    return () => {
      active = false;
    };
  }, [loadWorkspaceData, signedOutManually]);

  useEffect(() => {
    if (authState !== 'authenticated') return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadWorkspaceData();
    }, 15000);
    return () => clearInterval(timer);
  }, [authState, loadWorkspaceData]);

  // Real-time SSE notification feed from DomainEventBus (only when authenticated)
  useEffect(() => {
    if (authState !== 'authenticated' || !currentUser) return;
    const es = new EventSource('/api/events');
    es.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as DomainEvent;
        const isReadyEvent =
          event.type === 'instance.status_changed' && event.metadata?.status === 'ready';
        if (TOAST_EVENTS.has(event.type) || isReadyEvent) {
          const item: ToastItem = {
            id: event.id,
            kind: event.type === 'job.failed' ? 'error' : 'success',
            title: event.type,
            summary: event.summary,
          };
          setToasts((prev) => [item, ...prev].slice(0, 3));
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== item.id));
          }, 5000);
          void loadWorkspaceData();
        }
      } catch {
        // ignore keepalives
      }
    };
    return () => es.close();
  }, [authState, currentUser, loadWorkspaceData]);

  const handleOperatorSwitch = async (userId: string) => {
    setActiveOperatorUserId(userId);
    setSelectedInstanceId(null);
    setLoading(true);
    await loadWorkspaceData();
  };

  const handleSignOut = async () => {
    if (authMode === 'truemoi-oauth') {
      try {
        const res = await api.logout();
        setCurrentUser(null);
        setAuthState('unauthenticated');
        if (res.logoutUrl) {
          window.location.href = res.logoutUrl;
          return;
        }
      } catch {
        window.location.href = '/auth/logout';
        return;
      }
    } else if (passcodeRequired) {
      await api.logoutPasscode().catch(() => undefined);
      setCurrentUser(null);
      setAuthState('unauthenticated');
      if (typeof window !== 'undefined') {
        window.history.pushState(null, '', '/login');
      }
    } else {
      setSessionBearerToken(null);
      setSignedOutManually(true);
      setCurrentUser(null);
      setAuthState('unauthenticated');
      if (typeof window !== 'undefined') {
        window.history.pushState(null, '', '/login');
      }
    }
  };

  if (authState === 'checking') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Verifying platform session…
          </p>
        </div>
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    const currentReturnTo =
      pendingReturnTo ||
      (typeof window !== 'undefined' &&
      window.location.pathname !== '/login' &&
      !window.location.pathname.startsWith('/auth/')
        ? `${window.location.pathname}${window.location.search}`
        : '/');

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <svg
                  viewBox="0 0 24 24"
                  className="w-4 h-4 fill-none stroke-current stroke-2"
                  aria-hidden="true"
                >
                  <path d="M4 7h16M4 12h10M4 17h14" strokeLinecap="round" />
                </svg>
              </div>
              <div>
                <h1 className="font-display font-semibold text-base tracking-tight">
                  ERPNext Control Plane
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {baseDomain}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {authMode === 'truemoi-oauth'
                ? 'Sign in required'
                : passcodeRequired
                  ? adminClaimed
                    ? 'Administrator Sign-In'
                    : 'Claim Administrator Access'
                  : 'Operator Session Sign-In'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {authMode === 'truemoi-oauth'
                ? 'Access to tenant ERP workspaces, Credential Vault, Frappe Bench backups, and cluster administration is protected by Truemoi SSO.'
                : passcodeRequired
                  ? adminClaimed
                    ? 'Enter your platform administrator passcode to unlock control plane administration.'
                    : 'Set an initial administrator passphrase (12+ characters) or configure PLATFORM_ADMIN_PASSCODE in server secrets.'
                  : 'Select an RBAC operator profile to re-enter the sandbox control plane session.'}
            </p>
          </div>

          {authError && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {authError}
            </div>
          )}

          {authMode === 'truemoi-oauth' ? (
            <a
              href={`/auth/login?returnTo=${encodeURIComponent(currentReturnTo)}`}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Truemoi SSO
            </a>
          ) : passcodeRequired ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAuthError(null);
                setPasscodeBusy(true);
                void (async () => {
                  try {
                    if (adminClaimed) {
                      await api.loginWithPasscode(passcodeInput);
                    } else {
                      await api.claimAdminPasscode(passcodeInput, passcodeConfirm);
                      setAdminClaimed(true);
                    }
                    setPasscodeInput('');
                    setPasscodeConfirm('');
                    setLoading(true);
                    if (typeof window !== 'undefined' && window.location.pathname === '/login') {
                      window.history.pushState(null, '', currentReturnTo || '/');
                    }
                    await loadWorkspaceData();
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : 'Authentication failed');
                  } finally {
                    setPasscodeBusy(false);
                  }
                })();
              }}
              className="space-y-3"
            >
              <div>
                <label
                  htmlFor="admin-passcode-input"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  {adminClaimed ? 'Administrator Passcode' : 'New Administrator Passphrase'}
                </label>
                <input
                  id="admin-passcode-input"
                  type="password"
                  required
                  minLength={adminClaimed ? 1 : 12}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder={adminClaimed ? 'Enter passcode' : 'Minimum 12 characters'}
                  autoComplete={adminClaimed ? 'current-password' : 'new-password'}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                />
              </div>

              {!adminClaimed && (
                <div>
                  <label
                    htmlFor="admin-passcode-confirm"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Confirm Passphrase
                  </label>
                  <input
                    id="admin-passcode-confirm"
                    type="password"
                    required
                    minLength={12}
                    value={passcodeConfirm}
                    onChange={(e) => setPasscodeConfirm(e.target.value)}
                    placeholder="Re-enter passphrase"
                    autoComplete="new-password"
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={passcodeBusy}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-xl transition-colors"
              >
                <LogIn className="w-4 h-4" />
                {passcodeBusy
                  ? 'Verifying…'
                  : adminClaimed
                    ? 'Sign in to Control Plane'
                    : 'Claim Administrator Access'}
              </button>
            </form>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="login-operator-select"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Operator Role Profile
                </label>
                <select
                  id="login-operator-select"
                  value={selectedLoginOperator}
                  onChange={(e) => setSelectedLoginOperator(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="usr_admin_1">Platform Administrator (admin)</option>
                  <option value="usr_tenant_1">Solis Finance Lead (user)</option>
                  <option value="usr_tenant_2">Vanguard IT Lead (user)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setActiveOperatorUserId(selectedLoginOperator);
                  setSignedOutManually(false);
                  setLoading(true);
                  if (typeof window !== 'undefined' && window.location.pathname === '/login') {
                    window.history.pushState(null, '', '/');
                  }
                  void loadWorkspaceData();
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors"
              >
                <LogIn className="w-4 h-4" />
                Continue to Control Plane
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const selectedInstance =
    selectedInstanceId ? instances.find((i) => i.id === selectedInstanceId) ?? null : null;

  const navItems: Array<{ id: NavRoute; label: string; icon: typeof Server }> = [
    { id: 'workspaces', label: 'Workspaces', icon: Server },
    { id: 'websites', label: 'Website Builder', icon: Globe },
    { id: 'storage', label: 'Files & Storage', icon: FolderOpen },
    { id: 'backups', label: 'Backups & DR', icon: DatabaseBackup },
    { id: 'architecture', label: 'Architecture Hub', icon: Boxes },
    ...(currentUser?.role === 'admin'
      ? [{ id: 'admin' as const, label: 'Admin & RBAC', icon: Shield }]
      : []),
  ];

  const breadcrumbLabel =
    route === 'workspaces'
      ? selectedInstance
        ? `Workspaces / ${selectedInstance.companyName}`
        : 'Workspaces'
      : route === 'websites'
        ? 'Website Builder'
        : route === 'storage'
          ? 'Files & Storage'
          : route === 'backups'
            ? 'Backups & DR'
            : route === 'architecture'
              ? 'Architecture Hub'
              : 'Admin & RBAC';

  return (
    <div className="h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex overflow-hidden">
      {/* Desktop Sidebar (248px) */}
      <aside className="hidden md:flex md:w-[248px] md:shrink-0 md:flex-col sticky top-0 h-screen bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
            <svg
              viewBox="0 0 24 24"
              className="w-4 h-4 fill-none stroke-current stroke-2"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 12h10M4 17h14" strokeLinecap="round" />
            </svg>
          </div>
          <span className="font-display font-semibold text-sm tracking-tight whitespace-nowrap truncate">
            ERPNext Control
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigate(item.id, null);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0 bg-white dark:bg-slate-900">
          {authMode === 'truemoi-oauth' ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {currentUser?.name || currentUser?.email}
                </span>
                <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                  {currentUser?.role}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {currentUser?.email}
              </p>
            </div>
          ) : (
            <>
              <label
                htmlFor="operator-select"
                className="block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Operator Session (RBAC)
              </label>
              <select
                id="operator-select"
                value={currentUser?.id ?? 'usr_admin_1'}
                onChange={(e) => void handleOperatorSwitch(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
              >
                {operators.map((op) => (
                  <option key={op.id} value={op.id}>
                    {op.name || op.email} ({op.role})
                  </option>
                ))}
              </select>
              {currentUser && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {currentUser.email}
                </p>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-semibold text-sm">ERPNext Control</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-500"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigate(item.id, null);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      route === item.id
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {authMode === 'truemoi-oauth' ? (
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {currentUser?.name || currentUser?.email}
                  </div>
                  <div className="text-slate-500 truncate">{currentUser?.email}</div>
                </div>
              ) : (
                <>
                  <label
                    htmlFor="mobile-operator-select"
                    className="block text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    Operator Session (RBAC)
                  </label>
                  <select
                    id="mobile-operator-select"
                    value={currentUser?.id ?? 'usr_admin_1'}
                    onChange={(e) => {
                      void handleOperatorSwitch(e.target.value);
                      setMobileMenuOpen(false);
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                  >
                    {operators.map((op) => (
                      <option key={op.id} value={op.id}>
                        {op.name || op.email} ({op.role})
                      </option>
                    ))}
                  </select>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-screen overflow-y-auto overflow-x-hidden">
        <header className="h-14 md:h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-slate-600 dark:text-slate-300"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0 truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                Platform
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {breadcrumbLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle light or dark theme"
              title="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New Workspace</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {route === 'workspaces' && selectedInstanceId && (
            <WorkspaceDetailPage
              instanceId={selectedInstanceId}
              instances={instances}
              onBack={() => navigate('workspaces', null)}
              onOpenWebsiteBuilder={(instId) => {
                setWebsiteInstanceId(instId);
                navigate('websites', null);
              }}
              onDeleted={() => {
                navigate('workspaces', null);
                void loadWorkspaceData();
              }}
            />
          )}

          {route === 'workspaces' && !selectedInstanceId && (
            <WorkspacesPage
              instances={instances}
              websites={websites}
              loading={loading}
              onSelectInstance={(id) => navigate('workspaces', id)}
              onOpenWebsiteBuilder={(instId) => {
                setWebsiteInstanceId(instId);
                navigate('websites', null);
              }}
              onOpenCreate={() => setCreateModalOpen(true)}
              onRefresh={() => void loadWorkspaceData()}
            />
          )}

          {route === 'websites' && (
            <WebsiteBuilderPage
              instances={instances}
              websites={websites}
              selectedInstanceId={websiteInstanceId}
              onSelectInstance={(id) => setWebsiteInstanceId(id)}
              onOpenWorkspace={(id) => navigate('workspaces', id)}
              onRefresh={() => void loadWorkspaceData()}
            />
          )}

          {route === 'storage' && currentUser && (
            <StoragePage
              currentUser={currentUser}
              instances={instances}
              onNavigateBackups={() => navigate('backups', null)}
            />
          )}

          {route === 'backups' && currentUser && (
            <BackupsPage currentUser={currentUser} instances={instances} websites={websites} />
          )}

          {route === 'architecture' && currentUser && (
            <ArchitecturePage currentUser={currentUser} />
          )}

          {route === 'admin' && currentUser && (
            <AdminPage
              currentUser={currentUser}
              instances={instances}
              onRefreshInstances={() => void loadWorkspaceData()}
            />
          )}
        </main>
      </div>

      {/* Real-time DomainEventBus Toast Stack */}
      {toasts.length > 0 && (
        <div
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 z-50 flex flex-col gap-2 sm:w-96 sm:max-w-sm"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="flex items-start gap-2.5 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg text-xs"
            >
              {t.kind === 'error' ? (
                <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                <div className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                  {t.title}
                </div>
                <div className="text-slate-600 dark:text-slate-400 mt-0.5">{t.summary}</div>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-slate-400 hover:text-slate-700 p-0.5"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <CreateWorkspaceModal
        open={createModalOpen}
        baseDomain={baseDomain}
        onClose={() => setCreateModalOpen(false)}
        onCreated={(inst) => {
          void loadWorkspaceData();
          navigate('workspaces', inst.id);
        }}
      />
    </div>
  );
}
