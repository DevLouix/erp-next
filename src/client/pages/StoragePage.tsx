import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Copy,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  Instance,
  StorageFolder,
  StorageObject,
  StorageScope,
  StorageSummary,
  StorageVisibility,
  User,
} from '../../shared/types.js';
import { api, ApiClientError } from '../api.js';

interface StoragePageProps {
  currentUser: User;
  instances: Instance[];
  onNavigateBackups?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StoragePage({ currentUser, instances, onNavigateBackups }: StoragePageProps) {
  const isAdmin = currentUser.role === 'admin';
  const [files, setFiles] = useState<StorageObject[]>([]);
  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [targetScope, setTargetScope] = useState<StorageScope>(
    instances.length > 0 ? 'workspace' : 'platform',
  );
  const [targetInstanceId, setTargetInstanceId] = useState<string>(instances[0]?.id ?? '');
  const [uploadVisibility, setUploadVisibility] = useState<StorageVisibility>('private');
  const [uploadFolder, setUploadFolder] = useState<StorageFolder>('general');
  const [syncToFrappe, setSyncToFrappe] = useState(false);

  const [search, setSearch] = useState('');
  const [filterInstanceId, setFilterInstanceId] = useState<string>('all');
  const [filterVisibility, setFilterVisibility] = useState<'all' | StorageVisibility>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyingFileId, setCopyingFileId] = useState<string | null>(null);
  const [copyTargetId, setCopyTargetId] = useState<string>(instances[0]?.id ?? '');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!targetInstanceId && instances[0]?.id) {
      setTargetInstanceId(instances[0].id);
      setTargetScope('workspace');
    }
  }, [instances, targetInstanceId]);

  const loadStorage = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listStorageFiles();
      setFiles(res.files);
      setSummary(res.summary);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load storage vault');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStorage();
  }, [loadStorage]);

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (targetScope !== 'platform' && !targetInstanceId) {
      setError('Select a target workspace before uploading workspace/website files.');
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const uploadedNames: string[] = [];
      for (const file of Array.from(fileList)) {
        const res = await api.uploadStorageFile(file, {
          scope: targetScope,
          instanceId: targetScope === 'platform' ? null : targetInstanceId,
          visibility: uploadVisibility,
          folder: uploadFolder,
          syncToFrappe: targetScope !== 'platform' && syncToFrappe,
        });
        uploadedNames.push(res.file.filename);
      }
      setNotice(`Uploaded ${uploadedNames.length} file(s): ${uploadedNames.join(', ')}`);
      await loadStorage();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (filterInstanceId === 'platform' && f.scope !== 'platform') return false;
      if (filterInstanceId !== 'all' && filterInstanceId !== 'platform' && f.instanceId !== filterInstanceId) {
        return false;
      }
      if (filterVisibility !== 'all' && f.visibility !== filterVisibility) return false;
      if (!q) return true;
      return (
        f.filename.toLowerCase().includes(q) ||
        f.originalName.toLowerCase().includes(q) ||
        f.mimeType.toLowerCase().includes(q) ||
        f.folder.toLowerCase().includes(q)
      );
    });
  }, [files, filterInstanceId, filterVisibility, search]);

  const instanceNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const inst of instances) {
      map.set(inst.id, inst.companyName);
    }
    return map;
  }, [instances]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Enterprise File & Media Storage Vault
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Unified storage across S3 Object Storage, Persistent Platform Volumes, Website Media CDN, and Frappe Bench site files.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStorage()}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Storage
        </button>
      </div>

      {/* Telemetry Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Storage Driver</div>
          <div className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            {summary?.s3Configured ? (
              <>
                <CloudUpload className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="truncate">S3 ({summary.s3Bucket})</span>
              </>
            ) : (
              <>
                <HardDrive className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
                <span>Persistent Local Vault</span>
              </>
            )}
          </div>
          {isAdmin && !summary?.s3Configured && onNavigateBackups && (
            <button
              type="button"
              onClick={onNavigateBackups}
              className="mt-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              Configure S3 bucket in Backups & DR →
            </button>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Stored Objects</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.totalObjects ?? files.length}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {summary?.publicObjects ?? 0} public CDN assets
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Vault Volume</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatBytes(summary?.totalBytes ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            Max {summary ? `${(summary.maxFileBytes / (1024 * 1024)).toFixed(0)} MB` : '20 MB'}/file
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Frappe Site Bridge</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.frappeSyncedObjects ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Mirrored into Frappe /files</div>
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

      {/* Upload Dropzone Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Scope</label>
            <select
              value={targetScope}
              onChange={(e) => {
                const next = e.target.value as StorageScope;
                setTargetScope(next);
                if (next === 'website') setUploadVisibility('public');
              }}
              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="workspace">Workspace Files</option>
              <option value="website">Website Media (Public CDN)</option>
              {isAdmin && <option value="platform">Platform Shared Assets</option>}
            </select>
          </div>

          {targetScope !== 'platform' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Workspace</label>
              <select
                value={targetInstanceId}
                onChange={(e) => setTargetInstanceId(e.target.value)}
                className="w-full min-h-[40px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {instances.length === 0 ? (
                  <option value="">No workspaces yet</option>
                ) : (
                  instances.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.companyName} ({inst.siteName})
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Folder</label>
            <select
              value={uploadFolder}
              onChange={(e) => setUploadFolder(e.target.value as StorageFolder)}
              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="general">General</option>
              <option value="media">Media & Photos</option>
              <option value="brand">Brand & Logos</option>
              <option value="documents">Documents & PDFs</option>
              <option value="archives">Archives & Exports</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Access</label>
            <select
              value={uploadVisibility}
              onChange={(e) => setUploadVisibility(e.target.value as StorageVisibility)}
              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="private">Private (Authenticated Only)</option>
              <option value="public">Public (Website CDN URL)</option>
            </select>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleUpload(e.dataTransfer.files);
          }}
          className={`border-2 border-dashed rounded-xl p-6 transition-colors ${
            dragActive
              ? 'border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/30'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => void handleUpload(e.target.files)}
            className="hidden"
          />
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-700/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Drag and drop files here, or click to select from your device
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Images, brand kits, MP4/WebM video, PDFs, Office docs, CSV, JSON, and ZIP archives.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {targetScope !== 'platform' && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToFrappe}
                    onChange={(e) => setSyncToFrappe(e.target.checked)}
                    className="rounded border-slate-300 accent-emerald-700"
                  />
                  Also sync into Frappe site files
                </label>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <CloudUpload className="w-4 h-4" />
                {uploading ? 'Uploading…' : 'Choose Files'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Stored Files Directory */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter stored files by name, MIME type, or folder..."
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterInstanceId}
              onChange={(e) => setFilterInstanceId(e.target.value)}
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Workspaces & Assets</option>
              {isAdmin && <option value="platform">Platform Shared</option>}
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.companyName}
                </option>
              ))}
            </select>

            <select
              value={filterVisibility}
              onChange={(e) => setFilterVisibility(e.target.value as 'all' | StorageVisibility)}
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Visibility</option>
              <option value="public">Public CDN</option>
              <option value="private">Private</option>
            </select>

            <button
              type="button"
              onClick={() => {
                const params = new URLSearchParams();
                if (filterInstanceId === 'platform') {
                  params.set('scope', 'platform');
                } else if (filterInstanceId !== 'all') {
                  params.set('scope', 'workspace');
                  params.set('instanceId', filterInstanceId);
                }
                const qs = params.toString();
                void api.downloadFile(
                  qs ? `/api/exports/storage?${qs}` : '/api/exports/storage',
                  `storage-manifest-${filterInstanceId}.json`,
                );
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FileJson className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              Export Catalog
            </button>
          </div>
        </div>

        {filteredFiles.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FolderOpen className="w-7 h-7 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No files stored matching this filter
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload documents, brand logos, website images, or archives above.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6 font-medium">File</th>
                  <th className="py-3 px-4 font-medium">Workspace / Scope</th>
                  <th className="py-3 px-4 font-medium">Access</th>
                  <th className="py-3 px-4 font-medium text-right">Size</th>
                  <th className="py-3 px-4 font-medium">Backend</th>
                  <th className="py-3 px-6 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredFiles.map((file) => {
                  const isImage = file.mimeType.startsWith('image/');
                  return (
                    <tr key={file.id} className="hover:bg-slate-50 dark:hover:bg-slate-950/60">
                      <td className="py-3 px-6">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                            {isImage ? (
                              <img
                                src={
                                  file.visibility === 'public' && file.publicUrl
                                    ? file.publicUrl
                                    : `${file.downloadUrl}?inline=1`
                                }
                                alt=""
                                className="w-full h-full object-cover"
                                loading="lazy"
                              />
                            ) : file.mimeType.startsWith('video/') ? (
                              <ImageIcon className="w-4 h-4 text-slate-500" />
                            ) : (
                              <FileText className="w-4 h-4 text-slate-500" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                              {file.originalName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate max-w-[260px]">
                              {file.folder} · {file.mimeType}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        <div className="font-medium">
                          {file.instanceId
                            ? instanceNameMap.get(file.instanceId) ?? file.instanceId
                            : 'Platform Global'}
                        </div>
                        {file.frappeFileUrl && (
                          <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                            Frappe: {file.frappeFileUrl}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={async () => {
                            const nextVis: StorageVisibility =
                              file.visibility === 'public' ? 'private' : 'public';
                            await api.updateStorageFile(file.id, { visibility: nextVis });
                            await loadStorage();
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                            file.visibility === 'public'
                              ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                          title="Click to toggle public vs private access"
                        >
                          {file.visibility === 'public' ? (
                            <Globe className="w-3 h-3" />
                          ) : (
                            <Lock className="w-3 h-3" />
                          )}
                          {file.visibility}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 uppercase whitespace-nowrap">
                        {file.backend}
                      </td>
                      <td className="py-3 px-6">
                        <div className="flex flex-col items-end gap-2">
                          <div className="flex items-center justify-end gap-1.5">
                            {file.publicUrl && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(file.publicUrl!);
                                  setCopiedId(file.id);
                                  setTimeout(() => setCopiedId(null), 1600);
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                title="Copy public CDN URL"
                              >
                                {copiedId === file.id ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                URL
                              </button>
                            )}
                            {instances.some((inst) => inst.id !== file.instanceId) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const candidates = instances.filter((i) => i.id !== file.instanceId);
                                  if (copyingFileId === file.id) {
                                    setCopyingFileId(null);
                                  } else {
                                    setCopyingFileId(file.id);
                                    setCopyTargetId(candidates[0]?.id ?? '');
                                  }
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                title="Copy / reuse in another workspace"
                              >
                                <Share2 className="w-3 h-3" />
                                Reuse
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void api.downloadFile(file.downloadUrl, file.filename)}
                              className="min-w-[34px] min-h-[34px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-md text-slate-600 dark:text-slate-300 hover:text-emerald-700"
                              title="Download file"
                              aria-label={`Download ${file.filename}`}
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteStorageFile(file.id);
                                await loadStorage();
                              }}
                              className="min-w-[34px] min-h-[34px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-md text-slate-400 hover:text-red-600"
                              title="Delete file"
                              aria-label={`Delete ${file.filename}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {copyingFileId === file.id && (
                            <div className="flex items-center gap-1.5">
                              <select
                                value={copyTargetId}
                                onChange={(e) => setCopyTargetId(e.target.value)}
                                className="min-h-[32px] px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                              >
                                {instances
                                  .filter((i) => i.id !== file.instanceId)
                                  .map((inst) => (
                                    <option key={inst.id} value={inst.id}>
                                      {inst.companyName}
                                    </option>
                                  ))}
                              </select>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!copyTargetId) return;
                                  setError(null);
                                  setNotice(null);
                                  try {
                                    await api.copyStorageFile(file.id, {
                                      targetInstanceId: copyTargetId,
                                    });
                                    setCopyingFileId(null);
                                    setNotice(`Copied "${file.filename}" to selected workspace.`);
                                    await loadStorage();
                                  } catch (err) {
                                    setError(
                                      err instanceof ApiClientError ? err.message : 'Copy failed',
                                    );
                                  }
                                }}
                                className="min-h-[32px] px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                              >
                                Copy
                              </button>
                            </div>
                          )}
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
