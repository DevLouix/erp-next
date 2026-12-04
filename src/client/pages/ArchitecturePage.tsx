import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Boxes,
  GitBranch,
  Layers,
  Send,
  Trash2,
  Webhook,
  Workflow,
} from 'lucide-react';
import type {
  ArchitectureOverview,
  DomainEvent,
  User,
  WebhookSubscription,
} from '../../shared/types.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface ArchitecturePageProps {
  currentUser: User;
}

const REFACTORING_MATRIX = [
  {
    layer: 'Persistence & State',
    legacy: 'Monolithic 330-line Store interface + 1,746-line memoryStore & 2,136-line prismaStore',
    unified: '7 Bounded Repositories (User, Instance, JobQueue, Website, Backup, Audit, Webhook) in UnitOfWork',
    impact: 'Decouples domain queries, eliminates cross-module leakage, enables per-module DB scaling',
  },
  {
    layer: 'Worker Execution',
    legacy: '1,140-line ProvisioningWorker with procedural if/else branches across 10 job types',
    unified: 'JobHandlerRegistry Strategy Pipeline with isolated handlers & unified exponential backoff',
    impact: 'Zero-risk addition of new ERP/Bench workflows (e.g. InstallAppHandler) & independent testing',
  },
  {
    layer: 'Cross-Module Integration',
    legacy: 'Direct imperative service coupling and scattered manual store.recordAudit() calls',
    unified: 'Typed DomainEventBus with AuditSubscriber, Outbound WebhookSubscriber & SSE streaming',
    impact: 'Event-driven auditability, HMAC-signed ERP webhooks, and real-time UI reactivity',
  },
  {
    layer: 'Presentation & API',
    legacy: '1,275-line webRoutes.ts concatenating raw HTML strings with inline JS scripts',
    unified: 'Shared Zod contracts (src/shared) + Express REST API + Mobile-Responsive React 19 SPA',
    impact: 'Single source of truth for validation, optimistic concurrency, and responsive touch UX',
  },
];

export function ArchitecturePage({ currentUser }: ArchitecturePageProps) {
  const isAdmin = currentUser.role === 'admin';
  const [overview, setOverview] = useState<ArchitectureOverview | null>(null);
  const [liveEvents, setLiveEvents] = useState<DomainEvent[]>([]);
  const [selectedModuleId, setSelectedModuleId] = useState<string>('provisioning');

  // Outbound Webhooks state
  const [webhooks, setWebhooks] = useState<WebhookSubscription[]>([]);
  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [hookEvents, setHookEvents] = useState('*');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [hookNotice, setHookNotice] = useState<string | null>(null);
  const [hookError, setHookError] = useState<string | null>(null);

  const loadArchitecture = useCallback(async () => {
    try {
      const data = await api.getArchitecture();
      setOverview(data);
      setLiveEvents(data.recentEvents);
    } catch {
      // retry on next tick
    }
  }, []);

  const loadWebhooks = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.listWebhooks();
      setWebhooks(res.webhooks);
    } catch {
      // ignore if unauthorized
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadArchitecture();
    void loadWebhooks();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadArchitecture();
    }, 20000);

    const es = new EventSource('/api/events');
    es.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as DomainEvent;
        setLiveEvents((prev) => [event, ...prev.filter((e) => e.id !== event.id)].slice(0, 40));
      } catch {
        // ignore keepalive
      }
    };

    return () => {
      clearInterval(timer);
      es.close();
    };
  }, [loadArchitecture, loadWebhooks]);

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setHookError(null);
    setHookNotice(null);
    setCreatedSecret(null);
    try {
      const topics = hookEvents
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.createWebhook({ name: hookName, url: hookUrl, events: topics });
      setCreatedSecret(res.signingSecret);
      setHookName('');
      setHookUrl('');
      setHookNotice(`Registered outbound webhook "${res.webhook.name}".`);
      await loadWebhooks();
    } catch (err) {
      setHookError(err instanceof ApiClientError ? err.message : 'Unable to register webhook');
    }
  };

  const selectedModule =
    overview?.modules.find((m) => m.id === selectedModuleId) ?? overview?.modules[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Architecture KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Bounded Modules
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview?.modules.length ?? 6}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Isolated repository contracts
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Worker Queue Depth
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview ? overview.queueDepth + overview.activeJobs : 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview?.workerStatus === 'running' ? 'Worker loop active' : 'Worker idle'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Completed Jobs
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {overview?.completedJobs ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Strategy handler executions
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Domain Events Emitted
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview?.totalEventsEmitted ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Published on DomainEventBus
          </p>
        </div>
      </div>

      {/* Module Registry + Live Event Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <Boxes className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Unified Module Boundaries & Contracts
            </h2>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {(overview?.modules ?? []).map((mod) => (
              <button
                key={mod.id}
                type="button"
                onClick={() => setSelectedModuleId(mod.id)}
                className={`w-full text-left px-4 sm:px-6 py-4 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                  selectedModule?.id === mod.id
                    ? 'bg-slate-50 dark:bg-slate-800/70'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {mod.name}
                    </span>
                    <StatusText status={mod.status} />
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
                    {mod.repository} · {mod.boundary}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    Handlers: {mod.handlers.join(', ')}
                  </div>
                </div>
                <div className="sm:text-right shrink-0 flex flex-wrap sm:flex-col gap-2 sm:gap-0.5">
                  {Object.entries(mod.metrics).map(([k, v]) => (
                    <div
                      key={k}
                      className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300"
                    >
                      {k}: {v}
                    </div>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          {selectedModule && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedModule.name} Event Contract
                </h3>
              </div>
              <div className="text-xs space-y-2">
                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Publishes:{' '}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 break-words">
                    {selectedModule.publishes.length > 0
                      ? selectedModule.publishes.join(', ')
                      : 'None (terminal sink)'}
                  </span>
                </div>
                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Subscribes To:{' '}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    {selectedModule.subscribesTo.length > 0
                      ? selectedModule.subscribesTo.join(', ')
                      : 'Direct API commands only'}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Live DomainEventBus Stream
                </h3>
              </div>
              <span className="text-xs text-slate-500 font-mono">SSE /api/events</span>
            </div>

            <div className="max-h-[320px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {liveEvents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Waiting for domain events. Trigger a workspace action to observe live cross-module messaging.
                </div>
              ) : (
                liveEvents.map((ev) => (
                  <div key={ev.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400 truncate">
                        {ev.type}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums shrink-0">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">{ev.summary}</p>
                    <p className="text-slate-400 font-mono">module: {ev.module}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Outbound HMAC-SHA256 Webhooks */}
      {isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Outbound ERP Event Webhooks (HMAC-SHA256 Signed)
              </h2>
            </div>
            <span className="text-xs text-slate-500 font-mono">
              {webhooks.length} endpoint(s)
            </span>
          </div>

          {hookNotice && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
              {hookNotice}
            </div>
          )}
          {hookError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {hookError}
            </div>
          )}
          {createdSecret && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs font-mono break-all">
              Signing secret (shown once): <strong>{createdSecret}</strong>
            </div>
          )}

          <form onSubmit={handleCreateWebhook} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="text"
              required
              value={hookName}
              onChange={(e) => setHookName(e.target.value)}
              placeholder="Integration name (e.g. NetSuite BI)"
              className="md:col-span-3 min-h-[40px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <input
              type="url"
              required
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
              placeholder="https://hooks.your-erp.com/events"
              className="md:col-span-4 min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <input
              type="text"
              required
              value={hookEvents}
              onChange={(e) => setHookEvents(e.target.value)}
              placeholder="Events (* or comma-separated)"
              className="md:col-span-3 min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <button
              type="submit"
              className="md:col-span-2 min-h-[40px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              Add Webhook
            </button>
          </form>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            {webhooks.map((hook) => (
              <div
                key={hook.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {hook.name}
                    </span>
                    <StatusText status={hook.active ? 'active' : 'failed'} />
                    <span className="font-mono text-slate-400">
                      {hook.signingSecretPreview}
                    </span>
                  </div>
                  <div className="font-mono text-slate-500 break-all">{hook.url}</div>
                  <div className="text-slate-500 font-mono tabular-nums">
                    Topics: {hook.events.join(', ')} · Deliveries: {hook.deliveryCount}
                    {hook.lastStatusCode ? ` (HTTP ${hook.lastStatusCode})` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      setHookError(null);
                      setHookNotice(null);
                      try {
                        const res = await api.testWebhook(hook.id);
                        if (res.ok) {
                          setHookNotice(
                            `Delivered signed test payload (HTTP ${res.statusCode} · ${res.signature.slice(0, 18)}...)`,
                          );
                        } else {
                          setHookError(
                            res.error || `Webhook test delivery failed (HTTP ${res.statusCode})`,
                          );
                        }
                        await loadWebhooks();
                      } catch (err) {
                        setHookError(
                          err instanceof ApiClientError ? err.message : 'Unable to test webhook',
                        );
                      }
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.toggleWebhook(hook.id, !hook.active);
                      await loadWebhooks();
                    }}
                    className="min-h-[40px] px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {hook.active ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteWebhook(hook.id);
                      await loadWebhooks();
                    }}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-600"
                    aria-label="Delete webhook"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Legacy -> Unified Refactoring Matrix */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Codebase Unification & Scalability Upgrades (from DevLouix/erp-next)
          </h2>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {REFACTORING_MATRIX.map((row) => (
            <div key={row.layer} className="p-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Workflow className="w-3.5 h-3.5 text-slate-400" />
                {row.layer}
              </div>
              <div className="text-slate-500">Legacy: {row.legacy}</div>
              <div className="text-slate-900 dark:text-slate-100 font-medium">
                Unified: {row.unified}
              </div>
              <div className="text-emerald-700 dark:text-emerald-400">{row.impact}</div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Architecture Layer</th>
                <th className="py-3 px-4">Legacy Bottleneck</th>
                <th className="py-3 px-4">Unified Standard Pattern</th>
                <th className="py-3 px-6">Integration & Scalability Gain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {REFACTORING_MATRIX.map((row) => (
                <tr key={row.layer} className="align-top">
                  <td className="py-3.5 px-6 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <Workflow className="w-3.5 h-3.5 text-slate-400" />
                      {row.layer}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">{row.legacy}</td>
                  <td className="py-3.5 px-4 text-slate-900 dark:text-slate-100 font-medium">
                    {row.unified}
                  </td>
                  <td className="py-3.5 px-6 text-slate-600 dark:text-slate-400">{row.impact}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
