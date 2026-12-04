import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CloudUpload,
  Download,
  FileJson,
  Globe,
  HardDrive,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BackupSnapshotMeta,
  ImportSummary,
  Instance,
  SiteBackup,
  SiteBackupSettings,
  User,
  Website,
} from '../../shared/types.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface BackupsPageProps {
  currentUser: User;
  instances?: Instance[];
  websites?: Website[];
}

export function BackupsPage({
  currentUser,
  instances = [],
  websites = [],
}: BackupsPageProps) {
  const isAdmin = currentUser.role === 'admin';
  const [selectedExportInstanceId, setSelectedExportInstanceId] = useState<string>(
    instances[0]?.id ?? '',
  );
  const [siteBackups, setSiteBackups] = useState<SiteBackup[]>([]);
  const [settings, setSettings] = useState<SiteBackupSettings | null>(null);
  const [snapshots, setSnapshots] = useState<BackupSnapshotMeta[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [automaticEnabled, setAutomaticEnabled] = useState(true);
  const [intervalHours, setIntervalHours] = useState<24 | 168>(24);
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [s3Bucket, setS3Bucket] = useState('');
  const [s3Region, setS3Region] = useState('');
  const [s3AccessKeyId, setS3AccessKeyId] = useState('');
  const [s3SecretAccessKey, setS3SecretAccessKey] = useState('');
  const [clearS3Credentials, setClearS3Credentials] = useState(false);

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [importJson, setImportJson] = useState('');
  const [baseDomainOverride, setBaseDomainOverride] = useState('');
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const bRes = await api.listVisibleSiteBackups();
      setSiteBackups(bRes.backups);
      if (isAdmin) {
        const [sRes, snapRes] = await Promise.all([
          api.getSiteBackupSettings(),
          api.listSnapshots(),
        ]);
        setSettings(sRes.settings);
        setAutomaticEnabled(sRes.settings.automaticEnabled);
        setIntervalHours(sRes.settings.intervalHours);
        setS3Endpoint(sRes.settings.s3Endpoint ?? '');
        setS3Bucket(sRes.settings.s3Bucket ?? '');
        setS3Region(sRes.settings.s3Region ?? '');
        setSnapshots(snapRes.backups);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load backup inventory');
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedExportInstanceId && instances[0]?.id) {
      setSelectedExportInstanceId(instances[0].id);
    }
  }, [instances, selectedExportInstanceId]);

  const selectedExportInstance =
    instances.find((i) => i.id === selectedExportInstanceId) ?? instances[0] ?? null;
  const selectedExportWebsite = selectedExportInstance
    ? websites.find((w) => w.instanceId === selectedExportInstance.id) ?? null
    : null;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateSiteBackupSettings({
        automaticEnabled,
        intervalHours,
        s3Endpoint: s3Endpoint || null,
        s3Bucket: s3Bucket || null,
        s3Region: s3Region || null,
        s3AccessKeyId: clearS3Credentials ? undefined : s3AccessKeyId || undefined,
        s3SecretAccessKey: clearS3Credentials ? undefined : s3SecretAccessKey || undefined,
        clearS3Credentials,
      });
      setSettings(res.settings);
      setS3AccessKeyId('');
      setS3SecretAccessKey('');
      setClearS3Credentials(false);
      setNotice('Automated backup policy and S3 target updated.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save backup settings');
    }
  };

  const handleDownload = async (url: string, fallbackName: string) => {
    setError(null);
    try {
      await api.downloadFile(url, fallbackName);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Download failed');
    }
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.createSnapshot(snapshotLabel || null);
      setSnapshotLabel('');
      setNotice('Stored new platform state snapshot.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Snapshot creation failed');
    }
  };

  const handleImport = async (dryRun: boolean) => {
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(importJson);
      const res = await api.importSnapshot(parsed, dryRun, baseDomainOverride || null);
      setImportSummary(res.summary);
      setNotice(
        dryRun
          ? 'Dry run validation completed without mutating state.'
          : 'Platform snapshot merged cleanly.',
      );
      if (!dryRun) await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid snapshot JSON');
    }
  };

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

      {/* Per-Scope Portable Export & Frappe Reuse (All Users) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Per-Scope Portable Data Export &amp; Frappe Reuse
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Download structured non-secret packages for any of your workspaces, websites, or file manifests to reuse in another instance or import into Frappe.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void handleDownload('/api/exports/storage', 'all-visible-storage-manifest.json')
            }
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            All Visible Storage Catalog
          </button>
        </div>

        {instances.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Create an ERP workspace first to export scoped packages.
          </p>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <select
              value={selectedExportInstance?.id ?? ''}
              onChange={(e) => setSelectedExportInstanceId(e.target.value)}
              className="w-full lg:w-72 min-h-[40px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.companyName} ({inst.siteName})
                </option>
              ))}
            </select>

            {selectedExportInstance && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleDownload(
                      `/api/exports/workspace/${encodeURIComponent(selectedExportInstance.id)}`,
                      `${selectedExportInstance.siteName}-workspace-export.json`,
                    )
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <FileJson className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  Workspace Bundle (.json)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleDownload(
                      `/api/exports/storage?scope=workspace&instanceId=${encodeURIComponent(selectedExportInstance.id)}`,
                      `${selectedExportInstance.siteName}-storage-manifest.json`,
                    )
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Workspace Storage (.json)
                </button>
                {selectedExportWebsite && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownload(
                          `/api/exports/website/${encodeURIComponent(selectedExportWebsite.id)}`,
                          `${selectedExportWebsite.slug}-website-export.json`,
                        )
                      }
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      Website Bundle (.json)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownload(
                          `/api/exports/website/${encodeURIComponent(selectedExportWebsite.id)}?format=frappe`,
                          `${selectedExportWebsite.slug}.frappe-webpages.json`,
                        )
                      }
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Frappe Doc Bundle (.json)
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Site Backups Archive */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Full-Site Bench Backups & Pre-Deletion Archives
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Includes MariaDB SQL dumps, public/private files, and site_config.json manifests.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {siteBackups.length} archive(s)
          </span>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {siteBackups.map((b) => {
            const totalMb = b.parts.reduce((acc, p) => acc + p.sizeBytes, 0) / (1024 * 1024);
            return (
              <div key={b.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                    {b.siteName}
                  </div>
                  <StatusText status={b.status} />
                </div>
                <div className="text-slate-500 font-mono tabular-nums">
                  {b.id} · {totalMb.toFixed(2)} MB · {new Date(b.createdAt).toLocaleDateString()}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {b.parts.map((part) => (
                    <button
                      key={part.kind}
                      type="button"
                      onClick={() =>
                        void handleDownload(
                          `/api/site-backups/${encodeURIComponent(b.id)}/files/${part.kind}`,
                          `${b.siteName}-${part.kind}`,
                        )
                      }
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 font-mono"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {part.kind}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Workspace Site</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Artifacts</th>
                <th className="py-3 px-4 text-right">Total Size</th>
                <th className="py-3 px-6 text-right">Captured</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {siteBackups.map((b) => {
                const totalMb =
                  b.parts.reduce((acc, p) => acc + p.sizeBytes, 0) / (1024 * 1024);
                return (
                  <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-6">
                      <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        {b.siteName}
                      </div>
                      <div className="text-slate-500 font-mono">{b.id}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={b.status} />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-2">
                        {b.parts.map((part) => (
                          <button
                            key={part.kind}
                            type="button"
                            onClick={() =>
                              void handleDownload(
                                `/api/site-backups/${encodeURIComponent(b.id)}/files/${part.kind}`,
                                `${b.siteName}-${part.kind}`,
                              )
                            }
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-mono"
                          >
                            <Download className="w-3 h-3" />
                            {part.kind}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {totalMb.toFixed(2)} MB
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono tabular-nums text-slate-500">
                      {new Date(b.createdAt).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* S3 Off-Host Backup Policy */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CloudUpload className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Off-Host S3 Backup Schedule
                </h3>
              </div>
              {settings && (
                <span className="text-xs text-slate-500 font-mono">
                  {settings.s3CredentialsConfigured ? 'Credentials encrypted' : 'No S3 keys'}
                </span>
              )}
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-3.5">
              <div className="flex items-center justify-between py-2 border-b border-slate-200 dark:border-slate-800">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Automatic scheduled backups
                </label>
                <input
                  type="checkbox"
                  checked={automaticEnabled}
                  onChange={(e) => setAutomaticEnabled(e.target.checked)}
                  className="w-5 h-5 accent-emerald-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Cadence</label>
                  <select
                    value={intervalHours}
                    onChange={(e) => setIntervalHours(Number(e.target.value) as 24 | 168)}
                    className="w-full min-h-[40px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value={24}>Daily (every 24 hours)</option>
                    <option value={168}>Weekly (every 7 days)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">S3 Region</label>
                  <input
                    type="text"
                    value={s3Region}
                    onChange={(e) => setS3Region(e.target.value)}
                    placeholder="eu-central-1"
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">S3 Endpoint</label>
                  <input
                    type="text"
                    value={s3Endpoint}
                    onChange={(e) => setS3Endpoint(e.target.value)}
                    placeholder="https://s3.eu-central-1.amazonaws.com"
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Bucket Name</label>
                  <input
                    type="text"
                    value={s3Bucket}
                    onChange={(e) => setS3Bucket(e.target.value)}
                    placeholder="erpnext-platform-archives"
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  disabled={clearS3Credentials}
                  value={s3AccessKeyId}
                  onChange={(e) => setS3AccessKeyId(e.target.value)}
                  placeholder="Rotate S3 Access Key ID (optional)"
                  className="min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-45"
                />
                <input
                  type="password"
                  disabled={clearS3Credentials}
                  value={s3SecretAccessKey}
                  onChange={(e) => setS3SecretAccessKey(e.target.value)}
                  placeholder="Rotate S3 Secret Key (optional)"
                  className="min-h-[40px] px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-45"
                />
              </div>

              {settings?.s3CredentialsConfigured && (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={clearS3Credentials}
                    onChange={(e) => setClearS3Credentials(e.target.checked)}
                    className="w-4 h-4 accent-red-600"
                  />
                  <span>Clear stored encrypted S3 credentials on save</span>
                </label>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                These S3 settings also power the platform&apos;s File &amp; Media Storage Vault so tenant uploads and website assets persist off-host.
              </p>

              <button
                type="submit"
                className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
              >
                Save Backup Policy
              </button>
            </form>
          </div>

          {/* Platform State Snapshots */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Control Plane Snapshots (JSON)
                </h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleDownload('/api/admin/backup/export', 'erpnext-platform-snapshot.json')
                }
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <FileJson className="w-3.5 h-3.5" />
                Export Live State
              </button>
            </div>

            <form onSubmit={handleCreateSnapshot} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder="Snapshot label (e.g. Pre-upgrade v2.0)"
                className="flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Snapshot
              </button>
            </form>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {snapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="flex items-center justify-between gap-2 p-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {snap.label || snap.id}
                    </div>
                    <div className="text-slate-500 font-mono tabular-nums mt-0.5">
                      v{snap.schemaVersion} · {snap.counts.instances ?? 0} workspaces ·{' '}
                      {new Date(snap.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownload(
                          `/api/admin/backup/${encodeURIComponent(snap.id)}/download`,
                          `erpnext-platform-snapshot-${snap.id}.json`,
                        )
                      }
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-emerald-700"
                      aria-label="Download snapshot"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteSnapshot(snap.id);
                        await loadAll();
                      }}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-600"
                      aria-label="Delete snapshot"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Snapshot Merge / Dry-Run Import */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Import / Merge Snapshot JSON
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Load .json file
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file
                        .text()
                        .then((txt) => {
                          setImportJson(txt);
                          setNotice(`Loaded snapshot file "${file.name}".`);
                        })
                        .catch(() => setError('Unable to read selected JSON file.'));
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <textarea
                rows={3}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder='Paste exported JSON snapshot {"app": "erp-next-platform", ...} or load a .json file above'
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={baseDomainOverride}
                  onChange={(e) => setBaseDomainOverride(e.target.value)}
                  placeholder="Optional base-domain override"
                  className="flex-1 min-h-[40px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  disabled={!importJson.trim()}
                  onClick={() => void handleImport(true)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  Dry Run
                </button>
                <button
                  type="button"
                  disabled={!importJson.trim()}
                  onClick={() => void handleImport(false)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-40 whitespace-nowrap"
                >
                  Import & Merge
                </button>
              </div>
              {importSummary && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono">
                  {importSummary.dryRun ? '[DRY RUN] ' : ''}Users +{importSummary.usersCreated}/~
                  {importSummary.usersUpdated} · Workspaces +{importSummary.instancesCreated}/~
                  {importSummary.instancesUpdated} · Websites {importSummary.websitesSynced}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
