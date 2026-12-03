import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Film,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { StorageFolder, StorageObject, StorageSummary } from '../../shared/types.js';
import { api } from '../api.js';

interface MediaPickerModalProps {
  open: boolean;
  title?: string;
  instanceId: string;
  websiteId?: string;
  defaultFolder?: StorageFolder;
  accept?: string;
  mediaFilter?: 'images' | 'videos' | 'all';
  onClose: () => void;
  onSelect: (url: string, file: StorageObject) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function MediaPickerModal({
  open,
  title = 'Media Library & Upload',
  instanceId,
  websiteId,
  defaultFolder = 'media',
  accept = 'image/*,.svg,.ico',
  mediaFilter = 'images',
  onClose,
  onSelect,
}: MediaPickerModalProps) {
  const [files, setFiles] = useState<StorageObject[]>([]);
  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'website' | 'workspace' | 'all'>('website');
  const [syncToFrappe, setSyncToFrappe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listStorageFiles(
        scopeFilter === 'all' ? undefined : { instanceId },
      );
      setFiles(res.files);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load storage media');
    } finally {
      setLoading(false);
    }
  }, [instanceId, scopeFilter]);

  useEffect(() => {
    if (!open) return;
    void loadFiles();
  }, [open, loadFiles]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    let lastUploaded: StorageObject | null = null;
    try {
      for (const file of Array.from(fileList)) {
        const res = await api.uploadStorageFile(file, {
          scope: websiteId ? 'website' : 'workspace',
          instanceId,
          websiteId: websiteId ?? null,
          visibility: 'public',
          folder: defaultFolder,
          syncToFrappe,
        });
        lastUploaded = res.file;
      }
      await loadFiles();
      if (fileList.length === 1 && lastUploaded) {
        const chosenUrl = lastUploaded.publicUrl || lastUploaded.downloadUrl;
        onSelect(chosenUrl, lastUploaded);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (mediaFilter === 'images' && !f.mimeType.startsWith('image/')) return false;
      if (mediaFilter === 'videos' && !f.mimeType.startsWith('video/')) return false;
      if (scopeFilter === 'website' && websiteId && f.websiteId && f.websiteId !== websiteId) {
        return false;
      }
      if (!q) return true;
      return (
        f.filename.toLowerCase().includes(q) ||
        f.originalName.toLowerCase().includes(q) ||
        f.folder.toLowerCase().includes(q)
      );
    });
  }, [files, mediaFilter, scopeFilter, websiteId, search]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {title}
            </h3>
            {summary && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {summary.s3Configured
                  ? `S3 Object Storage (${summary.s3Bucket})`
                  : 'Persistent Storage Vault'}{' '}
                · Max {(summary.maxFileBytes / (1024 * 1024)).toFixed(0)} MB per file
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close media picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Drag & Drop Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleUploadFiles(e.dataTransfer.files);
            }}
            className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors ${
              dragActive
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={accept}
              multiple
              onChange={(e) => void handleUploadFiles(e.target.files)}
              className="hidden"
            />
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-left">
                <div className="w-10 h-10 rounded-lg bg-emerald-700/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CloudUpload className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Drop media files here or browse from device
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Public CDN URL generated automatically ({accept.replaceAll(',', ', ')})
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToFrappe}
                    onChange={(e) => setSyncToFrappe(e.target.checked)}
                    className="rounded border-slate-300 accent-emerald-700"
                  />
                  Mirror to Frappe Site
                </label>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? 'Uploading…' : 'Upload File'}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search uploaded assets by filename..."
                className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    ['website', 'This Site'],
                    ['workspace', 'Workspace'],
                    ['all', 'All Visible'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setScopeFilter(key)}
                    className={`min-h-[34px] px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      scopeFilter === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadFiles()}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                title="Refresh media list"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Grid */}
          {loading && filtered.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-44 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <ImageIcon className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No uploaded assets match this filter
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Upload an image or video above to store it and attach it straight into your page block.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {filtered.map((item) => {
                const selectableUrl = item.publicUrl || item.downloadUrl;
                const previewSrc =
                  item.visibility === 'public' && item.publicUrl
                    ? item.publicUrl
                    : `${item.downloadUrl}?inline=1`;
                const isVideo = item.mimeType.startsWith('video/');

                return (
                  <div
                    key={item.id}
                    className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex flex-col"
                  >
                    <div className="aspect-video bg-slate-100 dark:bg-slate-900 relative overflow-hidden flex items-center justify-center">
                      {isVideo ? (
                        <div className="flex flex-col items-center gap-1 text-slate-500">
                          <Film className="w-6 h-6" />
                          <span className="text-[10px] font-mono uppercase">Video</span>
                        </div>
                      ) : (
                        <img
                          src={previewSrc}
                          alt={item.filename}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      )}
                      {item.visibility !== 'public' && (
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-950/85 text-amber-200 text-[10px] font-mono">
                          Private
                        </span>
                      )}
                    </div>

                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate"
                          title={item.originalName}
                        >
                          {item.originalName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {formatBytes(item.sizeBytes)} · {item.backend.toUpperCase()}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            let finalItem = item;
                            if (item.visibility !== 'public') {
                              const updated = await api.updateStorageFile(item.id, {
                                visibility: 'public',
                              });
                              finalItem = updated.file;
                            }
                            onSelect(finalItem.publicUrl || finalItem.downloadUrl, finalItem);
                            onClose();
                          }}
                          className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                        >
                          <Check className="w-3 h-3" />
                          Use Asset
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteStorageFile(item.id);
                            await loadFiles();
                          }}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600 border border-slate-200 dark:border-slate-800 rounded-md"
                          title="Delete file"
                          aria-label={`Delete ${item.filename}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
