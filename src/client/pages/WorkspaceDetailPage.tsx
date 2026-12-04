import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CloudUpload,
  Copy,
  Cpu,
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  FileText,
  FolderOpen,
  Globe,
  KeyRound,
  LayoutTemplate,
  Lock,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  Share2,
  StopCircle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ErpAppId,
  FrappeSiteFileEntry,
  Instance,
  ProvisioningJob,
  ScalingTier,
  SiteBackup,
  StorageFolder,
  StorageObject,
  StorageVisibility,
  Website,
} from '../../shared/types.js';
import {
  ERP_APP_CATALOG,
  evaluatePasswordStrength,
  generateStrongPassword,
  SCALING_TIER_SPECS,
} from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface WorkspaceDetailPageProps {
  instanceId: string;
  instances?: Instance[];
  onBack: () => void;
  onOpenWebsiteBuilder: (instanceId: string) => void;
  onDeleted: () => void;
}

type DetailTab = 'overview' | 'apps' | 'files' | 'credentials' | 'domain' | 'backups';

const LIFECYCLE_STEPS = ['queued', 'provisioning', 'installing', 'configuring', 'ready'] as const;

export function WorkspaceDetailPage({
  instanceId,
  instances = [],
  onBack,
  onOpenWebsiteBuilder,
  onDeleted,
}: WorkspaceDetailPageProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [instance, setInstance] = useState<Instance | null>(null);
  const [latestJob, setLatestJob] = useState<ProvisioningJob | null>(null);
  const [jobs, setJobs] = useState<ProvisioningJob[]>([]);
  const [website, setWebsite] = useState<Website | null>(null);
  const [backups, setBackups] = useState<SiteBackup[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [renameValue, setRenameValue] = useState('');
  const [revealed, setRevealed] = useState<{ username: string; password: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [domainInput, setDomainInput] = useState('');
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restoreConfirmHost, setRestoreConfirmHost] = useState('');
  const [deleteConfirmHost, setDeleteConfirmHost] = useState('');
  const [workspaceFiles, setWorkspaceFiles] = useState<StorageObject[]>([]);
  const [frappeSiteFiles, setFrappeSiteFiles] = useState<{
    mounted: boolean;
    files: FrappeSiteFileEntry[];
  }>({ mounted: false, files: [] });
  const [fileUploadFolder, setFileUploadFolder] = useState<StorageFolder>('documents');
  const [fileUploadVisibility, setFileUploadVisibility] = useState<StorageVisibility>('private');
  const [fileUploading, setFileUploading] = useState(false);
  const [reuseFileId, setReuseFileId] = useState<string | null>(null);
  const [reuseTargetId, setReuseTargetId] = useState<string>('');
  const [importPackageOpen, setImportPackageOpen] = useState(false);
  const [importPackageJson, setImportPackageJson] = useState('');
  const [importPackageMode, setImportPackageMode] = useState<'replace-all' | 'pages-only' | 'design-only'>(
    'replace-all',
  );
  const [importCompanyName, setImportCompanyName] = useState(true);

  const loadStorageFiles = useCallback(async () => {
    try {
      const [vaultRes, frappeRes] = await Promise.all([
        api.listStorageFiles({ instanceId }),
        api.listFrappeSiteFiles(instanceId).catch(() => ({
          mounted: false,
          siteName: '',
          files: [],
        })),
      ]);
      setWorkspaceFiles(vaultRes.files);
      setFrappeSiteFiles({ mounted: frappeRes.mounted, files: frappeRes.files });
    } catch {
      // ignore background storage poll issues
    }
  }, [instanceId]);

  const loadDetail = useCallback(async () => {
    try {
      const data = await api.getInstanceDetail(instanceId);
      setInstance(data.instance);
      setLatestJob(data.latestJob);
      setJobs(data.jobs);
      setWebsite(data.website);
      setBackups(data.backups);
      setRenameValue((prev) => prev || data.instance.companyName);
      setError(null);
      void loadStorageFiles();
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        (err.status === 429 || err.status === 503 || err.code === 'THROTTLED')
      ) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, [instanceId, loadStorageFiles]);

  useEffect(() => {
    void loadDetail();
    const isTransitioning =
      instance &&
      ['queued', 'provisioning', 'installing', 'configuring', 'deleting'].includes(instance.status);
    const isJobActive = latestJob && (latestJob.status === 'running' || latestJob.status === 'queued');
    const intervalMs = isTransitioning || isJobActive ? 5000 : 20000;

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDetail();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [loadDetail, instance?.status, latestJob?.status]);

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
          className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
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
  const storagePct = Math.min(
    100,
    Math.round((instance.resources.storageUsedGb / instance.resources.storageQuotaGb) * 100),
  );
  const siblingInstances = instances.filter((i) => i.id !== instance.id);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 min-h-[36px] text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Workspaces
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 truncate">
              {instance.companyName}
            </h2>
            <StatusText status={instance.status} />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1 break-all">
            {instance.hostname}
            {instance.customDomain ? ` · ${instance.customDomain} (${instance.customDomainStatus})` : ''}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
          {instance.status === 'ready' && (
            <>
              <a
                href={
                  instance.customDomain &&
                  ['active', 'configuring', 'verified'].includes(instance.customDomainStatus ?? '')
                    ? `https://${instance.customDomain}/app`
                    : `${instance.url.replace(/\/$/, '')}/app`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Open ERP Admin
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={() => onOpenWebsiteBuilder(instance.id)}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
                {website ? 'Open Website Builder' : 'Attach Website'}
              </button>
              {website && (
                <a
                  href={
                    website.customDomain &&
                    ['active', 'configuring', 'verified'].includes(website.customDomainStatus ?? '')
                      ? `https://${website.customDomain}`
                      : `/sites/${encodeURIComponent(website.slug)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 sm:col-span-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors whitespace-nowrap shrink-0"
                >
                  Open Public Website
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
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
              className="col-span-2 sm:col-span-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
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
              className="col-span-2 sm:col-span-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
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

      {/* Segmented Workspace Tabs (Mobile scrollable) */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto max-w-full">
        {(
          [
            ['overview', 'Overview & Jobs'],
            ['apps', `Apps & Scaling (${instance.installedApps.length})`],
            ['files', `Files & Storage (${workspaceFiles.length})`],
            ['credentials', 'Credentials Vault'],
            ['domain', 'Custom Domain'],
            ['backups', `Backups (${backups.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Provisioning State Stepper */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Frappe Bench Lifecycle
                </h3>
                {latestJob && (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {latestJob.id} · {latestJob.type} · {latestJob.attempts}/{latestJob.maxAttempts}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {LIFECYCLE_STEPS.map((step, idx) => {
                  const completed =
                    instance.status === 'ready' || (activeStepIndex >= 0 && idx <= activeStepIndex);
                  return (
                    <div key={step} className="space-y-1.5 min-w-0">
                      <div
                        className={`h-1.5 rounded-full ${
                          instance.status === 'failed' && idx === 0
                            ? 'bg-red-500'
                            : completed
                              ? 'bg-emerald-600'
                              : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                      <p className="text-xs capitalize text-slate-600 dark:text-slate-400">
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

            {/* Workspace Rename */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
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
                  className="flex-1 min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                >
                  Update Display Name
                </button>
              </form>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Renaming updates the control plane label only; the Frappe site name ({instance.siteName}) remains immutable to preserve database integrity.
              </p>
            </div>

            {/* Scoped Data Export & Frappe Migration */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Portable Scope Export &amp; Frappe Reuse
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Export this workspace&apos;s non-secret configuration, website blocks, and file manifest to reuse inside another workspace or external Frappe Bench site.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void api.downloadFile(
                      `/api/exports/workspace/${encodeURIComponent(instance.id)}`,
                      `${instance.siteName}-workspace-bundle.json`,
                    )
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <FileJson className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  Export Workspace Package (.json)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api.downloadFile(
                      `/api/exports/storage?scope=workspace&instanceId=${encodeURIComponent(instance.id)}`,
                      `${instance.siteName}-storage-manifest.json`,
                    )
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Storage Catalog (.json)
                </button>
                {website && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void api.downloadFile(
                          `/api/exports/website/${encodeURIComponent(website.id)}`,
                          `${website.slug}-website-bundle.json`,
                        )
                      }
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      Website Bundle (.json)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void api.downloadFile(
                          `/api/exports/website/${encodeURIComponent(website.id)}?format=frappe`,
                          `${website.slug}.frappe-docs.json`,
                        )
                      }
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Frappe Doc Bundle (.json)
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setImportPackageJson('');
                    setImportPackageMode('replace-all');
                    setImportCompanyName(true);
                    setImportPackageOpen(true);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Workspace Package (.json)
                </button>
              </div>
            </div>

            {/* Job Execution History */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Worker Job History ({jobs.length})
                </h3>
                <span className="text-xs text-slate-500 font-mono">Strategy Queue</span>
              </div>
              {jobs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No jobs executed in this runtime session yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {jobs.slice(0, 8).map((j) => (
                    <div
                      key={j.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {j.type}
                        </span>
                        {j.appId && (
                          <span className="text-slate-500 font-mono"> ({j.appId})</span>
                        )}
                        <div className="text-slate-500 font-mono tabular-nums mt-0.5">
                          {j.id} · attempt {j.attempts}/{j.maxAttempts}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusText status={j.status} />
                        <span className="text-slate-400 font-mono tabular-nums">
                          {new Date(j.updatedAt).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Safe Deletion Zone */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4 h-fit">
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
                  Type <span className="font-mono text-slate-900 dark:text-slate-100 break-all">{instance.hostname}</span> to confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmHost}
                  onChange={(e) => setDeleteConfirmHost(e.target.value)}
                  placeholder={instance.hostname}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={deleteConfirmHost.trim() !== instance.hostname}
                className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
              >
                Queue Permanent Deletion
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'apps' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Compute & Storage Scaling */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 h-fit">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Compute & Database Scaling Tier
              </h3>
            </div>

            <div className="space-y-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">NVMe Storage Usage</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {instance.resources.storageUsedGb} / {instance.resources.storageQuotaGb} GB ({storagePct}%)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.recalculateWorkspaceStorage(instance.id);
                      }, 'Workspace storage quota usage reconciled.')
                    }
                    title="Recalculate storage consumption across vault files and backups"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Sync
                  </button>
                </div>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{ width: `${storagePct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500 pt-1 font-mono tabular-nums">
                <span>Gunicorn Workers: {instance.resources.workers}</span>
                <span>MariaDB Pool: {instance.resources.maxConnections}</span>
              </div>
            </div>

            <div className="space-y-2.5">
              {(Object.keys(SCALING_TIER_SPECS) as ScalingTier[]).map((tierKey) => {
                const spec = SCALING_TIER_SPECS[tierKey];
                const active = instance.resources.tier === tierKey;
                return (
                  <button
                    key={tierKey}
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.updateScaling(instance.id, tierKey);
                      }, `Workspace scaled to ${spec.label} tier.`)
                    }
                    className={`w-full min-h-[56px] p-3.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-3 ${
                      active
                        ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {spec.label} Tier
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                        {spec.summary}
                      </div>
                    </div>
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {active ? 'Active' : 'Select'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Frappe ERP App Marketplace */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PackagePlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Frappe & ERPNext App Modules
                </h3>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {instance.installedApps.length} installed
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ERP_APP_CATALOG.map((app) => {
                const installed = instance.installedApps.includes(app.id as ErpAppId);
                return (
                  <div
                    key={app.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {app.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {app.category}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                        {app.description}
                      </p>
                    </div>

                    {installed ? (
                      <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5" />
                        Installed on Bench site
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={instance.status !== 'ready'}
                        onClick={() =>
                          void runAction(async () => {
                            await api.installApp(instance.id, app.id as ErpAppId);
                          }, `Queued installation of ${app.name}.`)
                        }
                        className="w-full min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                      >
                        Install App
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'files' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Workspace File & Document Storage
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload invoices, contracts, CSV imports, branding kits, or media assets scoped cleanly to {instance.companyName}.
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {instance.resources.storageUsedGb} / {instance.resources.storageQuotaGb} GB used
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void runAction(async () => {
                      await api.recalculateWorkspaceStorage(instance.id);
                    }, 'Reconciled live workspace storage accounting.')
                  }
                  className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  Recalculate
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={fileUploadFolder}
                onChange={(e) => setFileUploadFolder(e.target.value as StorageFolder)}
                className="min-h-[40px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="documents">Documents & PDFs</option>
                <option value="media">Website Media</option>
                <option value="brand">Brand & Logos</option>
                <option value="archives">Archives & Exports</option>
                <option value="general">General</option>
              </select>
              <select
                value={fileUploadVisibility}
                onChange={(e) => setFileUploadVisibility(e.target.value as StorageVisibility)}
                className="min-h-[40px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="private">Private (Workspace Team)</option>
                <option value="public">Public (Shareable CDN URL)</option>
              </select>
              <label className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer transition-colors whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                {fileUploading ? 'Uploading…' : 'Upload File'}
                <input
                  type="file"
                  multiple
                  disabled={fileUploading}
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files;
                    if (!selected || selected.length === 0) return;
                    setFileUploading(true);
                    void runAction(async () => {
                      try {
                        for (const f of Array.from(selected)) {
                          await api.uploadStorageFile(f, {
                            scope: 'workspace',
                            instanceId: instance.id,
                            visibility: fileUploadVisibility,
                            folder: fileUploadFolder,
                            syncToFrappe: instance.status === 'ready',
                          });
                        }
                        await loadStorageFiles();
                      } finally {
                        setFileUploading(false);
                        e.target.value = '';
                      }
                    }, `Uploaded ${selected.length} file(s) to workspace storage.`);
                  }}
                />
              </label>
            </div>

            {workspaceFiles.length === 0 ? (
              <div className="p-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
                <FolderOpen className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                No files uploaded to this workspace yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {workspaceFiles.map((f) => (
                  <div
                    key={f.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center overflow-hidden shrink-0">
                        {f.mimeType.startsWith('image/') ? (
                          <img
                            src={
                              f.visibility === 'public' && f.publicUrl
                                ? f.publicUrl
                                : `${f.downloadUrl}?inline=1`
                            }
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <FileText className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {f.originalName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {f.folder} · {(f.sizeBytes / 1024).toFixed(1)} KB · {f.backend.toUpperCase()}
                          {f.frappeFileUrl ? ` · Frappe ${f.frappeFileUrl}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.updateStorageFile(f.id, {
                              visibility: f.visibility === 'public' ? 'private' : 'public',
                            });
                            await loadStorageFiles();
                          }, `Changed ${f.filename} visibility.`)
                        }
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {f.visibility === 'public' ? (
                          <Globe className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Lock className="w-3 h-3 text-slate-400" />
                        )}
                        {f.visibility}
                      </button>

                      {instance.status === 'ready' && !f.frappeFileUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(async () => {
                              await api.syncStorageFileToFrappe(f.id);
                              await loadStorageFiles();
                            }, `Synced ${f.filename} into Frappe Bench site storage.`)
                          }
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          title="Copy into Frappe site public/private files directory"
                        >
                          <CloudUpload className="w-3 h-3" />
                          Sync Frappe
                        </button>
                      )}

                      {f.publicUrl && (
                        <button
                          type="button"
                          onClick={() => void copyText(f.id, f.publicUrl!)}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {copiedField === f.id ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          Copy URL
                        </button>
                      )}

                      {siblingInstances.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (reuseFileId === f.id) {
                              setReuseFileId(null);
                            } else {
                              setReuseFileId(f.id);
                              setReuseTargetId(siblingInstances[0]!.id);
                            }
                          }}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          title="Copy file into another workspace"
                        >
                          <Share2 className="w-3 h-3" />
                          Reuse
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void api.downloadFile(f.downloadUrl, f.filename)}
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-md text-slate-500 hover:text-emerald-700"
                        aria-label="Download file"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.deleteStorageFile(f.id);
                            await loadStorageFiles();
                          }, `Deleted ${f.filename}.`)
                        }
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-md text-slate-400 hover:text-red-600"
                        aria-label="Delete file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {reuseFileId === f.id && siblingInstances.length > 0 && (
                      <div className="w-full pt-2.5 mt-1 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-500">Copy to workspace:</span>
                        <select
                          value={reuseTargetId || siblingInstances[0]!.id}
                          onChange={(e) => setReuseTargetId(e.target.value)}
                          className="min-h-[34px] px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                        >
                          {siblingInstances.map((sib) => (
                            <option key={sib.id} value={sib.id}>
                              {sib.companyName} ({sib.siteName})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const target = reuseTargetId || siblingInstances[0]!.id;
                            setReuseFileId(null);
                            void runAction(async () => {
                              await api.copyStorageFile(f.id, { targetInstanceId: target });
                              await loadStorageFiles();
                            }, `Copied ${f.filename} to selected workspace.`);
                          }}
                          className="min-h-[34px] px-3 py-1 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                        >
                          Copy Now
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Frappe Bench Built-in Site Storage ({instance.siteName}/public|private/files)
              </h4>
              <span className="text-[11px] font-mono text-slate-500">
                {frappeSiteFiles.mounted ? `${frappeSiteFiles.files.length} files` : 'Worker-isolated Bench volume'}
              </span>
            </div>
            {frappeSiteFiles.mounted && frappeSiteFiles.files.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {frappeSiteFiles.files.slice(0, 20).map((sf) => (
                  <div
                    key={`${sf.visibility}:${sf.name}`}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-mono"
                  >
                    <span className="truncate text-slate-800 dark:text-slate-200">{sf.siteUrl}</span>
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {sf.visibility} · {(sf.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {frappeSiteFiles.mounted
                  ? 'No files inside Frappe public/private site folders yet. Files synced from Platform Vault or uploaded inside ERPNext Desk appear here.'
                  : 'Frappe site directories live inside the Bench volume; platform uploads remain available via S3/Platform Vault and sync automatically when mounted.'}
              </p>
            )}
          </div>
        </div>
      )}

      {tab === 'credentials' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Encrypted Administrator Vault
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Credentials are stored with AES-256-GCM authenticated encryption and served over non-cacheable endpoints.
            </p>

            {revealed ? (
              <div className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Username</div>
                    <div className="text-sm font-mono text-slate-900 dark:text-slate-100 truncate">
                      {revealed.username}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('user', revealed.username)}
                    className="min-h-[44px] inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedField === 'user' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Copy
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Password</div>
                    <div className="text-sm font-mono text-slate-900 dark:text-slate-100 break-all">
                      {revealed.password}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('pw', revealed.password)}
                    className="min-h-[44px] inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedField === 'pw' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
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
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Reveal Saved Administrator Login
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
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
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[36px]"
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
                  className="w-full min-h-[40px] pr-10 pl-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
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
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={instance.status !== 'ready' || !strength.valid}
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-40 rounded-lg transition-opacity whitespace-nowrap"
              >
                Queue Credential Rotation
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'domain' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 max-w-2xl">
          <div>
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                ERP Admin Custom Domain & TLS Ingress
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Routes exclusively to your ERPNext Admin Desk (/app). Configure your public customer-facing domain separately inside Website Builder.
            </p>
          </div>

          {instance.customDomain ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm text-slate-900 dark:text-slate-100 break-all">
                    {instance.customDomain}
                  </span>
                  <StatusText status={instance.customDomainStatus ?? 'pending'} />
                </div>
                {instance.customDomainVerificationToken && (
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-slate-500">DNS TXT Record Host</div>
                      <div className="font-mono text-slate-900 dark:text-slate-200 break-all">
                        _erpnext-verification.{instance.customDomain}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">DNS TXT Record Value</div>
                      <div className="font-mono text-slate-900 dark:text-slate-200 break-all">
                        {instance.customDomainVerificationToken}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">CNAME Target</div>
                      <div className="font-mono text-slate-900 dark:text-slate-200 break-all">
                        {instance.hostname}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {['active', 'configuring', 'verified'].includes(
                  instance.customDomainStatus ?? '',
                ) && (
                  <a
                    href={`https://${instance.customDomain}/app`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors whitespace-nowrap"
                  >
                    Open ERP Admin
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {['pending', 'failed'].includes(instance.customDomainStatus ?? '') && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.verifyInstanceDomain(instance.id);
                      }, 'DNS verified and TLS ingress queued.')
                    }
                    className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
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
                  className="min-h-[44px] px-4 py-2 text-xs font-medium text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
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
                className="flex-1 min-h-[44px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={instance.status !== 'ready'}
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
              >
                Attach Domain
              </button>
            </form>
          )}
        </div>
      )}

      {tab === 'backups' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
                <div key={b.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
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
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore
                      </button>
                    )}
                  </div>

                  {b.parts.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {b.parts.map((part) => (
                        <button
                          key={part.kind}
                          type="button"
                          onClick={() =>
                            void runAction(
                              () =>
                                api.downloadFile(
                                  `/api/site-backups/${encodeURIComponent(b.id)}/files/${part.kind}`,
                                  `${b.siteName}-${part.kind}`,
                                ),
                              `Downloaded ${part.kind} backup artifact.`,
                            )
                          }
                          className="min-h-[44px] flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-emerald-600 transition-colors text-xs text-left"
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
                        </button>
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
                        className="flex-1 min-h-[44px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={restoreConfirmHost.trim() !== instance.hostname}
                        className="min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 rounded-lg whitespace-nowrap"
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

      {/* Workspace Package Import Modal */}
      {importPackageOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Import workspace package"
        >
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Import Workspace or Website Package
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Restore or clone non-secret configuration, pages, design tokens, and redirects from an exported JSON package.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportPackageOpen(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close import modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Load .json File
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file.text().then((text) => setImportPackageJson(text));
                      e.target.value = '';
                    }}
                  />
                </label>

                <select
                  value={importPackageMode}
                  onChange={(e) =>
                    setImportPackageMode(
                      e.target.value as 'replace-all' | 'pages-only' | 'design-only',
                    )
                  }
                  className="min-h-[38px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="replace-all">Hydrate Pages + Design + Redirects</option>
                  <option value="pages-only">Import Website Pages Only</option>
                  <option value="design-only">Import Globals, Design Tokens & Redirects Only</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importCompanyName}
                  onChange={(e) => setImportCompanyName(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Apply non-secret workspace company display name when included in package
              </label>

              <textarea
                rows={10}
                value={importPackageJson}
                onChange={(e) => setImportPackageJson(e.target.value)}
                placeholder='Paste exported *.workspace-export.json or *.website-export.json contents here...'
                className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportPackageOpen(false)}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!importPackageJson.trim()}
                onClick={() => {
                  void runAction(async () => {
                    let parsed: unknown;
                    try {
                      parsed = JSON.parse(importPackageJson);
                    } catch {
                      throw new Error('Invalid JSON syntax in package payload');
                    }
                    await api.importWorkspacePackage(instance.id, parsed, {
                      mode: importPackageMode,
                      importCompanyName,
                    });
                    setImportPackageOpen(false);
                    setImportPackageJson('');
                  }, 'Workspace package imported and queued for reconciliation.');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
              >
                Apply Package
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
