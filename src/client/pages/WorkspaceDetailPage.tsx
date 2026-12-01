import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  DatabaseBackup,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LayoutTemplate,
  RefreshCw,
  RotateCcw,
  StopCircle,
  Trash2,
} from 'lucide-react';
import type { Instance, ProvisioningJob, SiteBackup, Website } from '../../shared/types.js';
import { evaluatePasswordStrength, generateStrongPassword } from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface WorkspaceDetailPageProps {
  instanceId: string;
  onBack: () => void;
  onOpenWebsiteBuilder: (instanceId: string) => void;
  onDeleted: () => void;
}

type DetailTab = 'overview' | 'credentials' | 'domain' | 'backups';

const LIFECYCLE_STEPS = ['queued', 'provisioning', 'installing', 'configuring', 'ready'] as const;

export function WorkspaceDetailPage({
  instanceId,
  onBack,
  onOpenWebsiteBuilder,
  onDeleted,
}: WorkspaceDetailPageProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [instance, setInstance] = useState<Instance | null>(null);
  const [latestJob, setLatestJob] = useState<ProvisioningJob | null>(null);
  const [website, setWebsite] = useState<Website | null>(null);
  const [backups, setBackups] = useState<SiteBackup[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Rename state
  const [renameValue, setRenameValue] = useState('');

  // Credentials state
  const [revealed, setRevealed] = useState<{ username: string; password: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Domain state
  const [domainInput, setDomainInput] = useState('');

  // Restore / Delete confirmation state
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restoreConfirmHost, setRestoreConfirmHost] = useState('');
  const [deleteConfirmHost, setDeleteConfirmHost] = useState('');

  const loadDetail = useCallback(async () => {
    try {
      const data = await api.getInstanceDetail(instanceId);
      setInstance(data.instance);
      setLatestJob(data.latestJob);
      setWebsite(data.website);
      setBackups(data.backups);
      setRenameValue((prev) => prev || data.instance.companyName);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, [instanceId]);

  useEffect(() => {
    void loadDetail();
    const timer = setInterval(() => {
      void loadDetail();
    }, 2000);
    return () => clearInterval(timer);
  }, [loadDetail]);

  const copyText = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const runAction = async (fn: () => Promise<void>, successMessage: string) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(successMessage);
      await loadDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Operation failed');
    }
  };

  if (loading || !instance) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Workspaces
        </button>
        <div className="h-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  const strength = evaluatePasswordStrength(newPassword);
  const activeStepIndex = LIFECYCLE_STEPS.indexOf(
    instance.status as (typeof LIFECYCLE_STEPS)[number],
  );

  return (
    <div className="space-y-6">
      {/* Top workspace summary header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Workspaces
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              {instance.companyName}
            </h2>
            <StatusText status={instance.status} />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1">
            {instance.hostname}
            {instance.customDomain ? ` · ${instance.customDomain} (${instance.customDomainStatus})` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {instance.status === 'ready' && (
            <button
              type="button"
              onClick={() => onOpenWebsiteBuilder(instance.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
              {website ? 'Open Website Builder' : 'Attach Website'}
            </button>
          )}

          {['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status) && (
            <button
              type="button"
              onClick={() =>
                void runAction(
                  async () => {
                    await api.stopProvisioning(instance.id);
                  },
                  'Provisioning stopped.',
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
            >
              <StopCircle className="w-3.5 h-3.5" />
              Stop Provisioning
            </button>
          )}

          {instance.status === 'failed' && (
            <button
              type="button"
              onClick={() =>
                void runAction(
                  async () => {
                    await api.retryInstance(instance.id);
                  },
                  'Provisioning re-queued for clean Bench run.',
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Provisioning
            </button>
          )}
        </div>
      </div>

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

      {/* Segmented Workspace Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit overflow-x-auto max-w-full">
        {(
          [
            ['overview', 'Overview & Lifecycle'],
            ['credentials', 'Credentials Vault'],
            ['domain', 'Custom Domain'],
            ['backups', `Backups (${backups.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Provisioning State Stepper */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Frappe Bench Lifecycle
                </h3>
                {latestJob && (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    Job {latestJob.id} · {latestJob.type} · attempt {latestJob.attempts}/
                    {latestJob.maxAttempts}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-5 gap-2">
                {LIFECYCLE_STEPS.map((step, idx) => {
                  const completed =
                    instance.status === 'ready' || (activeStepIndex >= 0 && idx <= activeStepIndex);
                  return (
                    <div key={step} className="space-y-2">
                      <div
                        className={`h-1.5 rounded-full ${
                          instance.status === 'failed' && idx === 0
                            ? 'bg-red-500'
                            : completed
                              ? 'bg-emerald-600'
                              : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                      <p className="text-xs capitalize text-slate-600 dark:text-slate-400 truncate">
                        {step}
                      </p>
                    </div>
                  );
                })}
              </div>

              {instance.errorMessage && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 font-mono">
                  {instance.errorMessage}
                </div>
              )}
            </div>

            {/* Display Name & Metadata */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Workspace Identity
              </h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await api.renameInstance(instance.id, renameValue);
                  }, 'Workspace display name updated.');
                }}
                className="flex flex-col sm:flex-row gap-3"
              >
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                >
                  Update Display Name
                </button>
              </form>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Renaming updates the control plane label only; the Frappe site name ({instance.siteName}) remains immutable to preserve database integrity.
              </p>
            </div>
          </div>

          {/* Safe Deletion Zone */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 h-fit">
            <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
              <Trash2 className="w-4 h-4" />
              <h3 className="text-sm font-semibold">Decommission Workspace</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Deleting queues a verified pre-deletion full Bench backup archive, drops the MariaDB tenant site, and removes ingress routes.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await api.deleteInstance(instance.id, deleteConfirmHost);
                  onDeleted();
                }, 'Decommission job queued.');
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Type <span className="font-mono text-slate-900 dark:text-slate-100">{instance.hostname}</span> to confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmHost}
                  onChange={(e) => setDeleteConfirmHost(e.target.value)}
                  placeholder={instance.hostname}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={deleteConfirmHost.trim() !== instance.hostname}
                className="w-full px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
              >
                Queue Permanent Deletion
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'credentials' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Encrypted Administrator Vault
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Credentials are stored with AES-256-GCM authenticated encryption and served over non-cacheable endpoints.
            </p>

            {revealed ? (
              <div className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Username</div>
                    <div className="text-sm font-mono text-slate-900 dark:text-slate-100">
                      {revealed.username}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('user', revealed.username)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800"
                  >
                    {copiedField === 'user' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Password</div>
                    <div className="text-sm font-mono text-slate-900 dark:text-slate-100">
                      {revealed.password}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('pw', revealed.password)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800"
                  >
                    {copiedField === 'pw' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={instance.status !== 'ready'}
                onClick={() =>
                  void runAction(async () => {
                    const res = await api.revealCredentials(instance.id);
                    setRevealed(res.credentials);
                  }, 'Decrypted Administrator credentials loaded.')
                }
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Reveal Saved Administrator Login
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Rotate Administrator Password
              </h3>
              <button
                type="button"
                onClick={() => {
                  const pw = generateStrongPassword(20);
                  setNewPassword(pw);
                  setConfirmPassword(pw);
                  setShowNewPassword(true);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Generate
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await api.rotateCredentials(instance.id, {
                    adminPassword: newPassword,
                    confirmAdminPassword: confirmPassword,
                  });
                  setNewPassword('');
                  setConfirmPassword('');
                  setRevealed(null);
                }, 'Password rotation queued on worker.');
              }}
              className="space-y-3"
            >
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={12}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 12 chars)"
                  className="w-full pr-10 pl-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex justify-between">
                <span>Strength</span>
                <span>{strength.label}</span>
              </div>
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={instance.status !== 'ready' || !strength.valid}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-40 rounded-lg transition-opacity whitespace-nowrap"
              >
                Queue Credential Rotation
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'domain' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 max-w-2xl">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Custom Domain & TLS Ingress
            </h3>
          </div>

          {instance.customDomain ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm text-slate-900 dark:text-slate-100">
                    {instance.customDomain}
                  </span>
                  <StatusText status={instance.customDomainStatus ?? 'pending'} />
                </div>
                {instance.customDomainVerificationToken && (
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      DNS TXT Record: <span className="font-mono">_erpnext-verify.{instance.customDomain}</span>
                    </div>
                    <div className="font-mono text-slate-900 dark:text-slate-200">
                      {instance.customDomainVerificationToken}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                {instance.customDomainStatus === 'pending' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.verifyInstanceDomain(instance.id);
                      }, 'DNS verified and TLS ingress queued.')
                    }
                    className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Verify DNS & Enable TLS
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void runAction(async () => {
                      await api.detachInstanceDomain(instance.id);
                    }, 'Custom domain removal queued.')
                  }
                  className="px-4 py-2 text-xs font-medium text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
                >
                  Detach Domain
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await api.attachInstanceDomain(instance.id, domainInput);
                  setDomainInput('');
                }, 'Custom domain attached. Complete DNS verification below.');
              }}
              className="flex flex-col sm:flex-row gap-3"
            >
              <input
                type="text"
                required
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder="erp.yourcompany.com"
                className="flex-1 px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={instance.status !== 'ready'}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
              >
                Attach Domain
              </button>
            </form>
          )}
        </div>
      )}

      {tab === 'backups' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Full Bench Backups & Rollback-Safe Restore
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Captures MariaDB dump, public files, private files, and site_config.json.
              </p>
            </div>
            <button
              type="button"
              disabled={instance.status !== 'ready'}
              onClick={() =>
                void runAction(async () => {
                  await api.requestSiteBackup(instance.id);
                }, 'Full Bench site backup queued.')
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <DatabaseBackup className="w-3.5 h-3.5" />
              Run Site Backup Now
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {backups.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No backups captured for this workspace yet.
              </div>
            ) : (
              backups.map((b) => (
                <div key={b.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-900 dark:text-slate-100">
                        {b.id}
                      </span>
                      <StatusText status={b.status} />
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {new Date(b.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {b.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => {
                          setRestoreTargetId(b.id === restoreTargetId ? null : b.id);
                          setRestoreConfirmHost('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore
                      </button>
                    )}
                  </div>

                  {b.parts.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {b.parts.map((part) => (
                        <a
                          key={part.kind}
                          href={`/api/site-backups/${encodeURIComponent(b.id)}/files/${part.kind}`}
                          className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-emerald-600 transition-colors text-xs"
                        >
                          <div>
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              {part.kind}
                            </div>
                            <div className="text-slate-500 font-mono tabular-nums">
                              {(part.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                            </div>
                          </div>
                          <Download className="w-3.5 h-3.5 text-slate-400" />
                        </a>
                      ))}
                    </div>
                  )}

                  {restoreTargetId === b.id && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction(async () => {
                          await api.requestSiteRestore(instance.id, b.id, restoreConfirmHost);
                          setRestoreTargetId(null);
                          setRestoreConfirmHost('');
                        }, 'Restore queued with automatic rollback archive.');
                      }}
                      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2"
                    >
                      <input
                        type="text"
                        required
                        value={restoreConfirmHost}
                        onChange={(e) => setRestoreConfirmHost(e.target.value)}
                        placeholder={`Type ${instance.hostname} to confirm restore`}
                        className="flex-1 px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={restoreConfirmHost.trim() !== instance.hostname}
                        className="px-4 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 rounded-lg whitespace-nowrap"
                      >
                        Confirm Safe Restore
                      </button>
                    </form>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
