import { useEffect, useState } from 'react';
import {
  Activity,
  Boxes,
  GitBranch,
  Layers,
  Workflow,
} from 'lucide-react';
import type { ArchitectureOverview, DomainEvent } from '../../shared/types.js';
import { api } from '../api.js';
import { StatusText } from '../components/StatusText.js';

const REFACTORING_MATRIX = [
  {
    layer: 'Persistence & State',
    legacy: 'Monolithic 330-line Store interface + 1,746-line memoryStore & 2,136-line prismaStore',
    unified: '6 Bounded Repositories (User, Instance, JobQueue, Website, Backup, Audit) composed in UnitOfWork',
    impact: 'Decouples domain queries, eliminates cross-module leakage, enables per-module DB scaling',
  },
  {
    layer: 'Worker Execution',
    legacy: '1,140-line ProvisioningWorker with procedural if/else branches across 10 job types',
    unified: 'JobHandlerRegistry Strategy Pipeline with isolated handlers & unified exponential backoff',
    impact: 'Zero-risk addition of new ERP/Bench workflows and independent handler testing',
  },
  {
    layer: 'Cross-Module Integration',
    legacy: 'Direct imperative service coupling and scattered manual store.recordAudit() calls',
    unified: 'Typed DomainEventBus with wildcard AuditEventSubscriber & SSE live event streaming',
    impact: 'Event-driven auditability, real-time UI reactivity, and clean module boundaries',
  },
  {
    layer: 'Presentation & API',
    legacy: '1,275-line webRoutes.ts concatenating raw HTML strings with inline JS scripts',
    unified: 'Shared Zod contracts (src/shared) + Express REST API + React 19 SPA with Tailwind v4',
    impact: 'Single source of truth for validation, optimistic concurrency, and instant SPA navigation',
  },
];

export function ArchitecturePage() {
  const [overview, setOverview] = useState<ArchitectureOverview | null>(null);
  const [liveEvents, setLiveEvents] = useState<DomainEvent[]>([]);
  const [selectedModuleId, setSelectedModuleId] = useState<string>('provisioning');

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api.getArchitecture();
        if (!active) return;
        setOverview(data);
        setLiveEvents(data.recentEvents);
      } catch {
        // handled on next poll
      }
    };
    void load();
    const timer = setInterval(() => void load(), 4000);

    const es = new EventSource('/api/events');
    es.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as DomainEvent;
        setLiveEvents((prev) => [event, ...prev.filter((e) => e.id !== event.id)].slice(0, 40));
      } catch {
        // ignore keepalive parse
      }
    };

    return () => {
      active = false;
      clearInterval(timer);
      es.close();
    };
  }, []);

  const selectedModule =
    overview?.modules.find((m) => m.id === selectedModuleId) ?? overview?.modules[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Architecture KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Bounded Modules
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview?.modules.length ?? 6}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Isolated repository boundaries
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Worker Queue Depth
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview ? overview.queueDepth + overview.activeJobs : 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview?.workerStatus === 'running' ? 'Worker loop active' : 'Worker idle'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Completed Jobs
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {overview?.completedJobs ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Strategy handler executions
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Domain Events Emitted
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {overview?.totalEventsEmitted ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Published on DomainEventBus
          </p>
        </div>
      </div>

      {/* Module Registry + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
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
                className={`w-full text-left px-6 py-4 transition-colors flex items-start justify-between gap-4 ${
                  selectedModule?.id === mod.id
                    ? 'bg-slate-50 dark:bg-slate-800/70'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {mod.name}
                    </span>
                    <StatusText status={mod.status} />
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {mod.repository} · {mod.boundary}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    Handlers: {mod.handlers.join(', ')}
                  </div>
                </div>
                <div className="text-right shrink-0 space-y-0.5">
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

        {/* Live DomainEventBus Stream + Selected Module Contract */}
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
                  <span className="font-mono text-slate-500 dark:text-slate-400">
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

            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {liveEvents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Waiting for domain events. Trigger a workspace creation, backup, or publish action to observe live cross-module messaging.
                </div>
              ) : (
                liveEvents.map((ev) => (
                  <div key={ev.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
                        {ev.type}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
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

      {/* Legacy -> Unified Refactoring Matrix */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Codebase Unification & Scalability Upgrades (from DevLouix/erp-next)
          </h2>
        </div>
        <div className="overflow-x-auto">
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
                  <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                    {row.legacy}
                  </td>
                  <td className="py-3.5 px-4 text-slate-900 dark:text-slate-100 font-medium">
                    {row.unified}
                  </td>
                  <td className="py-3.5 px-6 text-slate-600 dark:text-slate-400">
                    {row.impact}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
