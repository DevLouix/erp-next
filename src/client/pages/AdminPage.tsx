import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert, Users } from 'lucide-react';
import type {
  AuditLogEntry,
  Instance,
  ProvisioningJob,
  User,
  UserRole,
} from '../../shared/types.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface AdminPageProps {
  currentUser: User;
  instances: Instance[];
  onRefreshInstances: () => void;
}

export function AdminPage({
  currentUser,
  instances,
  onRefreshInstances,
}: AdminPageProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [jobs, setJobs] = useState<ProvisioningJob[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (currentUser.role !== 'admin') return;
    try {
      const [uRes, jRes, aRes] = await Promise.all([
        api.listAdminUsers(),
        api.listAdminJobs(),
        api.listAuditLog(60),
      ]);
      setUsers(uRes.users);
      setJobs(jRes.jobs);
      setAuditEntries(aRes.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load admin console');
    }
  }, [currentUser.role]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 sm:p-12 text-center">
        <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Administrator Role Required
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
          You are currently operating under a standard tenant user session ({currentUser.email}). Switch to an Administrator operator in the sidebar or mobile drawer to manage platform RBAC and fleet governance.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Users & RBAC */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Identity & RBAC Access Control
          </h2>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {users.map((u) => (
            <div key={u.id} className="p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {u.name || u.email}
                  </div>
                  <div className="text-slate-500 break-all">{u.email}</div>
                  {u.oauthSubject && (
                    <div className="text-[11px] font-mono text-slate-400 break-all mt-0.5">
                      {u.oauthSubject}
                    </div>
                  )}
                </div>
                <StatusText status={u.disabled ? 'failed' : 'active'} />
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={u.role}
                  disabled={u.id === currentUser.id}
                  onChange={async (e) => {
                    setError(null);
                    try {
                      await api.setUserRole(u.id, e.target.value as UserRole);
                      setNotice(`Updated role for ${u.email}.`);
                      await loadAdminData();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Role update failed');
                    }
                  }}
                  className="flex-1 min-h-[44px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md disabled:opacity-50"
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="button"
                  disabled={u.id === currentUser.id}
                  onClick={async () => {
                    setError(null);
                    try {
                      await api.setUserDisabled(u.id, !u.disabled);
                      setNotice(`${u.disabled ? 'Enabled' : 'Disabled'} ${u.email}.`);
                      await loadAdminData();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Action failed');
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md disabled:opacity-40 whitespace-nowrap"
                >
                  {u.disabled ? 'Enable' : 'Disable'}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">User</th>
                <th className="py-3 px-4">OAuth Subject</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Account State</th>
                <th className="py-3 px-6 text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3.5 px-6">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {u.name || u.email}
                    </div>
                    <div className="text-slate-500">{u.email}</div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-slate-500">{u.oauthSubject}</td>
                  <td className="py-3.5 px-4">
                    <select
                      value={u.role}
                      disabled={u.id === currentUser.id}
                      onChange={async (e) => {
                        setError(null);
                        try {
                          await api.setUserRole(u.id, e.target.value as UserRole);
                          setNotice(`Updated role for ${u.email}.`);
                          await loadAdminData();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Role update failed');
                        }
                      }}
                      className="px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md disabled:opacity-50"
                    >
                      <option value="user">user</option>
                      <option value="admin">admin</option>
                    </select>
                  </td>
                  <td className="py-3.5 px-4">
                    <StatusText status={u.disabled ? 'failed' : 'active'} />
                  </td>
                  <td className="py-3.5 px-6 text-right">
                    <button
                      type="button"
                      disabled={u.id === currentUser.id}
                      onClick={async () => {
                        setError(null);
                        try {
                          await api.setUserDisabled(u.id, !u.disabled);
                          setNotice(`${u.disabled ? 'Enabled' : 'Disabled'} ${u.email}.`);
                          await loadAdminData();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Action failed');
                        }
                      }}
                      className="px-3 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      {u.disabled ? 'Enable' : 'Disable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Provisioning Jobs & Fleet Retry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Global Fleet & Retry Controls
            </h3>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[340px] overflow-y-auto">
            {instances.map((inst) => (
              <div
                key={inst.id}
                className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {inst.companyName}
                  </div>
                  <div className="font-mono text-slate-500 break-all">{inst.hostname}</div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusText status={inst.status} />
                  {inst.status === 'failed' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.retryInstance(inst.id);
                        setNotice(`Re-queued ${inst.companyName}.`);
                        onRefreshInstances();
                        await loadAdminData();
                      }}
                      className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Strategy Worker Jobs ({jobs.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[340px] overflow-y-auto">
            {jobs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No jobs recorded in this session yet.
              </div>
            ) : (
              jobs.slice(0, 20).map((job) => (
                <div
                  key={job.id}
                  className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                      {job.type} · {job.id}
                    </div>
                    <div className="text-slate-500 font-mono tabular-nums break-all">
                      attempt {job.attempts}/{job.maxAttempts} · {job.instanceId}
                    </div>
                  </div>
                  <StatusText status={job.status} />
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Audit Log */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Event-Driven Audit Log (Auto-Recorded via DomainEventBus)
          </h3>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
          {auditEntries.map((entry) => (
            <div key={entry.id} className="p-4 space-y-1 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                  {entry.action}
                </span>
                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                  {new Date(entry.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="text-slate-600 dark:text-slate-400 break-words">
                {typeof entry.metadata?.summary === 'string'
                  ? entry.metadata.summary
                  : JSON.stringify(entry.metadata ?? {})}
              </div>
              <div className="text-slate-400 font-mono break-all">
                {entry.actorEmail || entry.actorUserId || 'system-worker'}
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto max-h-[360px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-6">Action</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Target</th>
                <th className="py-2.5 px-4">Details</th>
                <th className="py-2.5 px-6 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditEntries.map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2.5 px-6 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {entry.actorEmail || entry.actorUserId || 'system-worker'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">
                    {entry.targetType ? `${entry.targetType}:${entry.targetId ?? '-'}` : '-'}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 max-w-md truncate">
                    {typeof entry.metadata?.summary === 'string'
                      ? entry.metadata.summary
                      : JSON.stringify(entry.metadata ?? {})}
                  </td>
                  <td className="py-2.5 px-6 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {new Date(entry.createdAt).toLocaleString()}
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
