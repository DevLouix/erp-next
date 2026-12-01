import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Globe,
  RefreshCw,
  Search,
  Server,
} from 'lucide-react';
import type { Instance, Website } from '../../shared/types.js';
import { api } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface WorkspacesPageProps {
  instances: Instance[];
  websites: Website[];
  loading: boolean;
  onSelectInstance: (id: string) => void;
  onOpenWebsiteBuilder: (instanceId: string) => void;
  onOpenCreate: () => void;
  onRefresh: () => void;
}

type StatusFilter = 'all' | 'ready' | 'active' | 'failed';

export function WorkspacesPage({
  instances,
  websites,
  loading,
  onSelectInstance,
  onOpenWebsiteBuilder,
  onOpenCreate,
  onRefresh,
}: WorkspacesPageProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const websiteByInstance = useMemo(() => {
    const map = new Map<string, Website>();
    for (const w of websites) {
      map.set(w.instanceId, w);
    }
    return map;
  }, [websites]);

  const counts = useMemo(() => {
    const ready = instances.filter((i) => i.status === 'ready').length;
    const active = instances.filter((i) =>
      ['queued', 'provisioning', 'installing', 'configuring', 'deleting'].includes(i.status),
    ).length;
    const failed = instances.filter((i) => i.status === 'failed').length;
    return { total: instances.length, ready, active, failed };
  }, [instances]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return instances.filter((inst) => {
      if (filter === 'ready' && inst.status !== 'ready') return false;
      if (
        filter === 'active' &&
        !['queued', 'provisioning', 'installing', 'configuring', 'deleting'].includes(inst.status)
      ) {
        return false;
      }
      if (filter === 'failed' && inst.status !== 'failed') return false;
      if (!q) return true;
      return (
        inst.companyName.toLowerCase().includes(q) ||
        inst.hostname.toLowerCase().includes(q) ||
        (inst.customDomain ?? '').toLowerCase().includes(q)
      );
    });
  }, [instances, search, filter]);

  const handleRetry = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await api.retryInstance(id);
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Workspaces
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {counts.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Multi-tenant Frappe Bench sites
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Ready & Healthy
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {counts.ready}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Serving ERPNext traffic
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            In Progress
          </p>
          <p className="mt-2 text-2xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
            {counts.active}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Queued or provisioning jobs
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Needs Attention
          </p>
          <p className="mt-2 text-2xl font-semibold text-red-700 dark:text-red-400 tabular-nums">
            {counts.failed}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Failed or stopped runs
          </p>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {(
              [
                ['all', `All (${counts.total})`],
                ['ready', `Ready (${counts.ready})`],
                ['active', `In Progress (${counts.active})`],
                ['failed', `Failed (${counts.failed})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company or hostname..."
              aria-label="Search workspaces"
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>

        {/* High-density Data Grid */}
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Server className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {instances.length === 0
                ? 'No ERPNext workspaces provisioned yet'
                : 'No workspaces match your current filter'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              {instances.length === 0
                ? 'Provision your first isolated ERPNext tenant site with automatic MariaDB initialization and encrypted Administrator credentials.'
                : 'Adjust your search query or status tab to view all tenant sites.'}
            </p>
            {instances.length === 0 && (
              <button
                type="button"
                onClick={onOpenCreate}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                New Workspace
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Workspace</th>
                  <th className="py-3 px-4">Routing & Domains</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Public Website</th>
                  <th className="py-3 px-4 text-right">Updated</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filtered.map((inst) => {
                  const website = websiteByInstance.get(inst.id);
                  return (
                    <tr
                      key={inst.id}
                      onClick={() => onSelectInstance(inst.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {inst.companyName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          {inst.id}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-mono text-slate-700 dark:text-slate-300">
                          {inst.hostname}
                        </div>
                        {inst.customDomain && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                            <Globe className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span className="font-mono">{inst.customDomain}</span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{inst.customDomainStatus}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusText status={inst.status} />
                        {inst.errorMessage && (
                          <div className="text-xs text-red-600 dark:text-red-400 mt-0.5 max-w-xs truncate">
                            {inst.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {website ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenWebsiteBuilder(inst.id);
                            }}
                            className="text-xs text-slate-700 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors whitespace-nowrap"
                          >
                            {website.title} <span aria-hidden="true">·</span>{' '}
                            <span className="capitalize">{website.status}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            Not provisioned
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                        {new Date(inst.updatedAt).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {inst.status === 'failed' && (
                            <button
                              type="button"
                              disabled={busyId === inst.id}
                              onClick={(e) => void handleRetry(e, inst.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-md hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectInstance(inst.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                          >
                            Manage
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
