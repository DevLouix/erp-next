import { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  CheckCircle2,
  DatabaseBackup,
  Globe,
  Menu,
  Moon,
  Plus,
  Server,
  Shield,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import type { DomainEvent, Instance, User, Website } from './shared/types.js';
import { api, setActiveOperatorUserId } from './client/api.js';
import { CreateWorkspaceModal } from './client/components/CreateWorkspaceModal.js';
import { AdminPage } from './client/pages/AdminPage.js';
import { ArchitecturePage } from './client/pages/ArchitecturePage.js';
import { BackupsPage } from './client/pages/BackupsPage.js';
import { WebsiteBuilderPage } from './client/pages/WebsiteBuilderPage.js';
import { WorkspaceDetailPage } from './client/pages/WorkspaceDetailPage.js';
import { WorkspacesPage } from './client/pages/WorkspacesPage.js';

type NavRoute = 'workspaces' | 'websites' | 'backups' | 'architecture' | 'admin';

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

export default function App() {
  const [route, setRoute] = useState<NavRoute>('workspaces');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [websiteInstanceId, setWebsiteInstanceId] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
      setInstances(instRes.instances);
      setWebsites(webRes.websites);
    } catch (err) {
      console.error('Failed to sync workspace state:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
    const timer = setInterval(() => {
      void loadWorkspaceData();
    }, 3500);
    return () => clearInterval(timer);
  }, [loadWorkspaceData]);

  // Real-time SSE notification feed from DomainEventBus
  useEffect(() => {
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
  }, [loadWorkspaceData]);

  const handleOperatorSwitch = async (userId: string) => {
    setActiveOperatorUserId(userId);
    setSelectedInstanceId(null);
    setLoading(true);
    await loadWorkspaceData();
  };

  const selectedInstance =
    selectedInstanceId ? instances.find((i) => i.id === selectedInstanceId) ?? null : null;

  const navItems: Array<{ id: NavRoute; label: string; icon: typeof Server }> = [
    { id: 'workspaces', label: 'Workspaces', icon: Server },
    { id: 'websites', label: 'Website Builder', icon: Globe },
    { id: 'backups', label: 'Backups & DR', icon: DatabaseBackup },
    { id: 'architecture', label: 'Architecture Hub', icon: Boxes },
    { id: 'admin', label: 'Admin & RBAC', icon: Shield },
  ];

  const breadcrumbLabel =
    route === 'workspaces'
      ? selectedInstance
        ? `Workspaces / ${selectedInstance.companyName}`
        : 'Workspaces'
      : route === 'websites'
        ? 'Website Builder'
        : route === 'backups'
          ? 'Backups & DR'
          : route === 'architecture'
            ? 'Architecture Hub'
            : 'Admin & RBAC';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex overflow-x-hidden">
      {/* Desktop Sidebar (248px) */}
      <aside className="hidden md:flex md:w-[248px] md:shrink-0 md:flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800">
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

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRoute(item.id);
                  if (item.id !== 'workspaces') setSelectedInstanceId(null);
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

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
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
                      setRoute(item.id);
                      setSelectedInstanceId(null);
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

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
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
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 md:h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-30">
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
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle light or dark theme"
              title="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">New Workspace</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {route === 'workspaces' && selectedInstanceId && (
            <WorkspaceDetailPage
              instanceId={selectedInstanceId}
              onBack={() => setSelectedInstanceId(null)}
              onOpenWebsiteBuilder={(instId) => {
                setWebsiteInstanceId(instId);
                setRoute('websites');
              }}
              onDeleted={() => {
                setSelectedInstanceId(null);
                void loadWorkspaceData();
              }}
            />
          )}

          {route === 'workspaces' && !selectedInstanceId && (
            <WorkspacesPage
              instances={instances}
              websites={websites}
              loading={loading}
              onSelectInstance={(id) => setSelectedInstanceId(id)}
              onOpenWebsiteBuilder={(instId) => {
                setWebsiteInstanceId(instId);
                setRoute('websites');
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
              onRefresh={() => void loadWorkspaceData()}
            />
          )}

          {route === 'backups' && currentUser && <BackupsPage currentUser={currentUser} />}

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
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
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
          setRoute('workspaces');
          setSelectedInstanceId(inst.id);
        }}
      />
    </div>
  );
}
