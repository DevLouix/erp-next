import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chown, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type {
  FrappeSiteFileEntry,
  Instance,
  ScopedStorageExport,
  SiteBackupSettings,
  StorageBackendKind,
  StorageFolder,
  StorageObject,
  StorageScope,
  StorageSummary,
  StorageVisibility,
  User,
} from '../../shared/types.js';
import { BACKUP_SCHEMA_VERSION } from '../../shared/types.js';
import { decryptCredential } from '../core/crypto.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { InstanceService } from './instanceService.js';

export interface StorageServiceConfig {
  encryptionKey: string;
  storageRoot: string;
  benchPath?: string;
  maxFileBytes: number;
  publicBaseUrl?: string;
  storagePublicBaseUrl?: string;
  provisioningMode: 'frappe-bench' | 'simulated';
}

const ALLOWED_EXTENSION_MIME: Record<string, { mime: string; inlineSafe: boolean; defaultFolder: StorageFolder }> = {
  '.png': { mime: 'image/png', inlineSafe: true, defaultFolder: 'media' },
  '.jpg': { mime: 'image/jpeg', inlineSafe: true, defaultFolder: 'media' },
  '.jpeg': { mime: 'image/jpeg', inlineSafe: true, defaultFolder: 'media' },
  '.webp': { mime: 'image/webp', inlineSafe: true, defaultFolder: 'media' },
  '.gif': { mime: 'image/gif', inlineSafe: true, defaultFolder: 'media' },
  '.avif': { mime: 'image/avif', inlineSafe: true, defaultFolder: 'media' },
  '.ico': { mime: 'image/x-icon', inlineSafe: true, defaultFolder: 'brand' },
  '.svg': { mime: 'image/svg+xml', inlineSafe: true, defaultFolder: 'brand' },
  '.mp4': { mime: 'video/mp4', inlineSafe: true, defaultFolder: 'media' },
  '.webm': { mime: 'video/webm', inlineSafe: true, defaultFolder: 'media' },
  '.pdf': { mime: 'application/pdf', inlineSafe: false, defaultFolder: 'documents' },
  '.csv': { mime: 'text/csv; charset=utf-8', inlineSafe: false, defaultFolder: 'documents' },
  '.txt': { mime: 'text/plain; charset=utf-8', inlineSafe: false, defaultFolder: 'documents' },
  '.md': { mime: 'text/markdown; charset=utf-8', inlineSafe: false, defaultFolder: 'documents' },
  '.json': { mime: 'application/json', inlineSafe: false, defaultFolder: 'documents' },
  '.doc': { mime: 'application/msword', inlineSafe: false, defaultFolder: 'documents' },
  '.docx': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    inlineSafe: false,
    defaultFolder: 'documents',
  },
  '.xls': { mime: 'application/vnd.ms-excel', inlineSafe: false, defaultFolder: 'documents' },
  '.xlsx': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    inlineSafe: false,
    defaultFolder: 'documents',
  },
  '.ppt': { mime: 'application/vnd.ms-powerpoint', inlineSafe: false, defaultFolder: 'documents' },
  '.pptx': {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    inlineSafe: false,
    defaultFolder: 'documents',
  },
  '.zip': { mime: 'application/zip', inlineSafe: false, defaultFolder: 'archives' },
};

const INLINE_SAFE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ico', '.svg']);
const INLINE_SAFE_VIDEO_EXTS = new Set(['.mp4', '.webm']);

export function isInlinePreviewableExtension(filename: string): boolean {
  const ext = extname(filename).toLowerCase();
  return INLINE_SAFE_IMAGE_EXTS.has(ext) || INLINE_SAFE_VIDEO_EXTS.has(ext);
}

export function sanitizeStorageFilename(rawName: string): {
  filename: string;
  extension: string;
  mimeType: string;
  defaultFolder: StorageFolder;
} {
  const base = basename(rawName || 'upload')
    .replace(/[\r\n\0]/g, '')
    .trim();
  const ext = extname(base).toLowerCase();
  const rule = ALLOWED_EXTENSION_MIME[ext];
  if (!rule) {
    throw new ValidationError(
      `Unsupported file extension "${ext || '(none)'}". Allowed: PNG, JPG, WebP, GIF, AVIF, ICO, SVG, MP4, WebM, PDF, CSV, TXT, MD, JSON, Office docs, and ZIP.`,
    );
  }
  const stemRaw = base.slice(0, base.length - ext.length);
  const safeStem = stemRaw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  const filename = `${safeStem || 'asset'}${ext}`;
  return {
    filename,
    extension: ext,
    mimeType: rule.mime,
    defaultFolder: rule.defaultFolder,
  };
}

interface S3TargetContext {
  settings: SiteBackupSettings;
  client: S3Client;
  bucket: string;
}

export class StorageService {
  private readonly uow: UnitOfWork;
  private readonly instances: InstanceService;
  private readonly eventBus: DomainEventBus;
  private readonly config: StorageServiceConfig;
  private readonly metaDir: string;
  private readonly objectsDir: string;
  private s3SyncAttempted = false;

  constructor(
    uow: UnitOfWork,
    instances: InstanceService,
    eventBus: DomainEventBus,
    config: StorageServiceConfig,
  ) {
    this.uow = uow;
    this.instances = instances;
    this.eventBus = eventBus;
    this.config = config;
    const root = resolve(config.storageRoot);
    this.metaDir = join(root, '_meta');
    this.objectsDir = join(root, 'objects');
  }

  private assertConfinedPath(baseDir: string, targetPath: string): void {
    const resolvedBase = resolve(baseDir);
    const resolvedTarget = resolve(targetPath);
    const rel = relative(resolvedBase, resolvedTarget);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || !resolvedTarget.startsWith(resolvedBase + sep)) {
      throw new ValidationError('Invalid confined storage path');
    }
  }

  private async ensureDirs(): Promise<void> {
    await mkdir(this.metaDir, { recursive: true, mode: 0o750 });
    await mkdir(this.objectsDir, { recursive: true, mode: 0o750 });
  }

  private async getS3Context(): Promise<S3TargetContext | null> {
    const [settings, encryptedCreds] = await Promise.all([
      this.uow.backups.getSiteBackupSettings(),
      this.uow.backups.getSiteBackupCredentials(),
    ]);
    if (!settings.s3Endpoint || !settings.s3Bucket || !settings.s3Region || !encryptedCreds) {
      return null;
    }
    const client = new S3Client({
      endpoint: settings.s3Endpoint,
      region: settings.s3Region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: decryptCredential(encryptedCreds.accessKeyCiphertext, this.config.encryptionKey),
        secretAccessKey: decryptCredential(
          encryptedCreds.secretKeyCiphertext,
          this.config.encryptionKey,
        ),
      },
    });
    return { settings, client, bucket: settings.s3Bucket };
  }

  private buildUrls(
    id: string,
    filename: string,
    visibility: StorageVisibility,
  ): { publicUrl: string | null; downloadUrl: string } {
    const safeName = encodeURIComponent(filename);
    const relativeMediaPath = `/media/${encodeURIComponent(id)}/${safeName}`;
    const publicBase = this.config.storagePublicBaseUrl?.replace(/\/+$/, '');
    return {
      publicUrl:
        visibility === 'public'
          ? publicBase
            ? `${publicBase}${relativeMediaPath}`
            : relativeMediaPath
          : null,
      downloadUrl: `/api/storage/files/${encodeURIComponent(id)}/content`,
    };
  }

  private normalizeObjectUrls(obj: StorageObject): StorageObject {
    const urls = this.buildUrls(obj.id, obj.filename, obj.visibility);
    return {
      ...obj,
      publicUrl: urls.publicUrl,
      downloadUrl: urls.downloadUrl,
    };
  }

  private async atomicWriteFile(filePath: string, data: Buffer | string, mode = 0o600): Promise<void> {
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, data, { mode, flag: 'wx' });
      await rename(tempPath, filePath);
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }

  private async saveMetadata(record: StorageObject, s3Ctx: S3TargetContext | null): Promise<void> {
    await this.ensureDirs();
    const metaPath = join(this.metaDir, `${record.id}.json`);
    this.assertConfinedPath(this.metaDir, metaPath);
    const payload = JSON.stringify(record, null, 2);
    await this.atomicWriteFile(metaPath, payload, 0o600);

    if (s3Ctx) {
      await s3Ctx.client.send(
        new PutObjectCommand({
          Bucket: s3Ctx.bucket,
          Key: `platform-storage/_meta/${record.id}.json`,
          Body: payload,
          ContentType: 'application/json',
          ServerSideEncryption: 'AES256',
        }),
      );
    }
  }

  private async syncMetadataFromS3Once(): Promise<void> {
    if (this.s3SyncAttempted) return;
    this.s3SyncAttempted = true;
    const s3Ctx = await this.getS3Context().catch(() => null);
    if (!s3Ctx) return;

    try {
      await this.ensureDirs();
      let continuationToken: string | undefined;
      do {
        const listed = await s3Ctx.client.send(
          new ListObjectsV2Command({
            Bucket: s3Ctx.bucket,
            Prefix: 'platform-storage/_meta/',
            ContinuationToken: continuationToken,
          }),
        );
        for (const item of listed.Contents ?? []) {
          if (!item.Key || !item.Key.endsWith('.json')) continue;
          const id = basename(item.Key, '.json');
          if (!/^[a-zA-Z0-9_-]+$/.test(id)) continue;
          const localMetaPath = join(this.metaDir, `${id}.json`);
          const existsLocally = await lstat(localMetaPath).catch(() => null);
          if (existsLocally) continue;
          const obj = await s3Ctx.client.send(
            new GetObjectCommand({ Bucket: s3Ctx.bucket, Key: item.Key }),
          );
          if (obj.Body instanceof Readable) {
            const chunks: Buffer[] = [];
            for await (const chunk of obj.Body) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StorageObject;
            await this.atomicWriteFile(localMetaPath, JSON.stringify(parsed, null, 2), 0o600);
          }
        }
        continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (continuationToken);
    } catch {
      // Allow re-attempt on future call if S3 was temporarily unreachable
      this.s3SyncAttempted = false;
    } finally {
      s3Ctx.client.destroy();
    }
  }

  private async readAllMetadata(): Promise<StorageObject[]> {
    await this.ensureDirs();
    await this.syncMetadataFromS3Once();
    const entries = await readdir(this.metaDir, { withFileTypes: true }).catch(() => []);
    const records: StorageObject[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
      const metaPath = join(this.metaDir, entry.name);
      this.assertConfinedPath(this.metaDir, metaPath);
      try {
        const raw = await readFile(metaPath, 'utf8');
        const parsed = JSON.parse(raw) as StorageObject;
        if (parsed && parsed.id) {
          records.push(this.normalizeObjectUrls(parsed));
        }
      } catch {
        // Ignore malformed sidecar files
      }
    }
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findById(id: string): Promise<StorageObject | null> {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    await this.ensureDirs();
    const metaPath = join(this.metaDir, `${id}.json`);
    this.assertConfinedPath(this.metaDir, metaPath);
    try {
      const raw = await readFile(metaPath, 'utf8');
      return this.normalizeObjectUrls(JSON.parse(raw) as StorageObject);
    } catch {
      const s3Ctx = await this.getS3Context().catch(() => null);
      if (!s3Ctx) return null;
      try {
        const obj = await s3Ctx.client.send(
          new GetObjectCommand({ Bucket: s3Ctx.bucket, Key: `platform-storage/_meta/${id}.json` }),
        );
        if (obj.Body instanceof Readable) {
          const chunks: Buffer[] = [];
          for await (const chunk of obj.Body) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StorageObject;
          await this.atomicWriteFile(metaPath, JSON.stringify(parsed, null, 2), 0o600);
          return this.normalizeObjectUrls(parsed);
        }
      } catch {
        return null;
      } finally {
        s3Ctx.client.destroy();
      }
      return null;
    }
  }

  async getSummary(actor: User): Promise<StorageSummary> {
    const [settings, encryptedCreds, files] = await Promise.all([
      this.uow.backups.getSiteBackupSettings(),
      this.uow.backups.getSiteBackupCredentials(),
      this.listVisible(actor),
    ]);
    const s3Configured = Boolean(
      settings.s3Endpoint && settings.s3Bucket && settings.s3Region && encryptedCreds,
    );
    const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
    return {
      backend: s3Configured ? 's3' : 'local',
      s3Configured,
      s3Bucket: settings.s3Bucket ?? null,
      s3Endpoint: settings.s3Endpoint ?? null,
      localRootConfigured: Boolean(this.config.storageRoot),
      maxFileBytes: this.config.maxFileBytes,
      totalObjects: files.length,
      totalBytes,
      publicObjects: files.filter((f) => f.visibility === 'public').length,
      frappeSyncedObjects: files.filter((f) => Boolean(f.frappeSyncedAt)).length,
    };
  }

  async listVisible(
    actor: User,
    filters?: {
      scope?: StorageScope;
      instanceId?: string;
      websiteId?: string;
      folder?: StorageFolder;
      visibility?: StorageVisibility;
    },
  ): Promise<StorageObject[]> {
    const [all, ownedInstances] = await Promise.all([
      this.readAllMetadata(),
      actor.role === 'admin' ? Promise.resolve(null) : this.instances.listFor(actor),
    ]);
    const ownedIds = ownedInstances ? new Set(ownedInstances.map((i) => i.id)) : null;

    return all.filter((item) => {
      if (ownedIds) {
        if (item.scope === 'platform') {
          return item.visibility === 'public' || item.ownerUserId === actor.id;
        }
        if (!item.instanceId || !ownedIds.has(item.instanceId)) {
          return false;
        }
      }
      if (filters?.scope && item.scope !== filters.scope) return false;
      if (filters?.instanceId && item.instanceId !== filters.instanceId) return false;
      if (filters?.websiteId && item.websiteId !== filters.websiteId) return false;
      if (filters?.folder && item.folder !== filters.folder) return false;
      if (filters?.visibility && item.visibility !== filters.visibility) return false;
      return true;
    });
  }

  async getFor(actor: User, id: string): Promise<StorageObject> {
    const item = await this.findById(id);
    if (!item) throw new NotFoundError('Stored file not found');
    if (actor.role === 'admin') return item;
    if (item.scope === 'platform') {
      if (item.visibility === 'public' || item.ownerUserId === actor.id) return item;
      throw new ForbiddenError('Administrator role required for private platform files');
    }
    if (!item.instanceId) throw new ForbiddenError('Access denied');
    await this.instances.getFor(actor, item.instanceId);
    return item;
  }

  async recalculateInstanceStorage(instanceId: string): Promise<{
    instance: Instance | null;
    storageBytes: number;
    storageUsedGb: number;
  }> {
    const instance = await this.uow.instances.findById(instanceId);
    if (!instance) {
      return { instance: null, storageBytes: 0, storageUsedGb: 0 };
    }
    const [allObjects, siteBackups] = await Promise.all([
      this.readAllMetadata(),
      this.uow.backups.listSiteBackupsBySiteName(instance.siteName),
    ]);
    const vaultBytes = allObjects
      .filter((o) => o.instanceId === instance.id)
      .reduce((acc, o) => acc + (Number.isFinite(o.sizeBytes) ? o.sizeBytes : 0), 0);
    const backupBytes = siteBackups
      .filter((b) => b.status === 'completed')
      .reduce(
        (acc, b) =>
          acc +
          b.parts.reduce((pAcc, part) => pAcc + (Number.isFinite(part.sizeBytes) ? part.sizeBytes : 0), 0),
        0,
      );
    const storageBytes = vaultBytes + backupBytes;
    const rawGb = Number((storageBytes / (1024 * 1024 * 1024)).toFixed(3));
    const storageUsedGb = storageBytes > 0 ? Math.max(0.01, rawGb) : 0;

    const updated = await this.uow.instances.update(instance.id, {
      resources: {
        ...instance.resources,
        storageUsedGb,
      },
    });
    return { instance: updated, storageBytes, storageUsedGb };
  }

  async recalculateWorkspaceUsage(
    actor: User,
    instanceId: string,
  ): Promise<{ instance: Instance; storageBytes: number; storageUsedGb: number }> {
    await this.instances.getFor(actor, instanceId);
    const result = await this.recalculateInstanceStorage(instanceId);
    if (!result.instance) {
      throw new NotFoundError('Workspace not found');
    }
    return {
      instance: result.instance,
      storageBytes: result.storageBytes,
      storageUsedGb: result.storageUsedGb,
    };
  }

  async uploadFile(
    actor: User,
    input: {
      originalName: string;
      buffer: Buffer;
      scope: StorageScope;
      instanceId?: string | null;
      websiteId?: string | null;
      visibility?: StorageVisibility;
      folder?: StorageFolder;
      syncToFrappe?: boolean;
    },
  ): Promise<StorageObject> {
    if (!input.buffer || input.buffer.byteLength === 0) {
      throw new ValidationError('Uploaded file is empty');
    }
    if (input.buffer.byteLength > this.config.maxFileBytes) {
      const limitMb = Math.round(this.config.maxFileBytes / (1024 * 1024));
      throw new ValidationError(`File exceeds the ${limitMb} MB maximum upload limit`);
    }

    const { filename, mimeType, defaultFolder } = sanitizeStorageFilename(input.originalName);
    const scope = input.scope;
    const folder = input.folder ?? defaultFolder;
    const visibility: StorageVisibility =
      input.visibility ?? (scope === 'website' ? 'public' : 'private');

    let instanceId: string | null = input.instanceId ?? null;
    let websiteId: string | null = input.websiteId ?? null;
    let targetSiteName: string | null = null;

    if (scope === 'platform') {
      if (actor.role !== 'admin') {
        throw new ForbiddenError('Administrator role required for platform-wide storage');
      }
      instanceId = null;
      websiteId = null;
    } else if (scope === 'website') {
      if (websiteId) {
        const site = await this.uow.websites.findById(websiteId);
        if (!site) throw new NotFoundError('Target website not found');
        instanceId = site.instanceId;
      }
      if (!instanceId) {
        throw new ValidationError('Website uploads must specify an instanceId or websiteId');
      }
      const instance = await this.instances.getFor(actor, instanceId);
      targetSiteName = instance.siteName;
      if (!websiteId) {
        const site = await this.uow.websites.findByInstanceId(instance.id);
        websiteId = site?.id ?? null;
      }
    } else {
      if (!instanceId) {
        throw new ValidationError('Workspace uploads must specify an instanceId');
      }
      const instance = await this.instances.getFor(actor, instanceId);
      targetSiteName = instance.siteName;
      websiteId = null;
    }

    if (instanceId) {
      const inst = await this.uow.instances.findById(instanceId);
      if (inst) {
        const quotaBytes = inst.resources.storageQuotaGb * 1024 * 1024 * 1024;
        const usedBytes = inst.resources.storageUsedGb * 1024 * 1024 * 1024;
        if (usedBytes + input.buffer.byteLength > quotaBytes) {
          throw new ValidationError(
            `Workspace storage quota (${inst.resources.storageQuotaGb} GB) exceeded. Upgrade scaling tier or remove unused files.`,
          );
        }
      }
    }

    const id = `obj_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const sha256 = createHash('sha256').update(input.buffer).digest('hex');
    const now = new Date().toISOString();
    const s3Ctx = await this.getS3Context();
    const backend: StorageBackendKind = s3Ctx ? 's3' : 'local';
    const storageKey = s3Ctx
      ? `platform-storage/${scope}/${instanceId ?? 'global'}/${id}-${filename}`
      : `${id}-${filename}`;

    await this.ensureDirs();
    const localBlobPath = join(this.objectsDir, `${id}-${filename}`);
    this.assertConfinedPath(this.objectsDir, localBlobPath);

    try {
      await this.atomicWriteFile(localBlobPath, input.buffer, visibility === 'public' ? 0o644 : 0o600);

      if (s3Ctx) {
        await s3Ctx.client.send(
          new PutObjectCommand({
            Bucket: s3Ctx.bucket,
            Key: storageKey,
            Body: input.buffer,
            ContentLength: input.buffer.byteLength,
            ContentType: mimeType,
            ServerSideEncryption: 'AES256',
          }),
        );
      }

      let frappeFileUrl: string | null = null;
      let frappeSyncedAt: string | null = null;
      if (input.syncToFrappe && targetSiteName && this.config.benchPath) {
        const mirrored = await this.writeToFrappeSiteFiles(
          targetSiteName,
          visibility,
          `${id.slice(0, 10)}-${filename}`,
          input.buffer,
        ).catch(() => null);
        if (mirrored) {
          frappeFileUrl = mirrored.siteUrl;
          frappeSyncedAt = now;
        }
      }

      const urls = this.buildUrls(id, filename, visibility);
      const record: StorageObject = {
        id,
        scope,
        instanceId,
        websiteId,
        ownerUserId: actor.id,
        folder,
        visibility,
        filename,
        originalName: basename(input.originalName || filename).slice(0, 180),
        mimeType,
        sizeBytes: input.buffer.byteLength,
        sha256,
        backend,
        storageKey,
        publicUrl: urls.publicUrl,
        downloadUrl: urls.downloadUrl,
        frappeFileUrl,
        frappeSyncedAt,
        createdAt: now,
        updatedAt: now,
      };

      await this.saveMetadata(record, s3Ctx);
      if (instanceId) {
        await this.recalculateInstanceStorage(instanceId);
      }

      await this.eventBus.emit({
        type: 'storage.uploaded',
        module: 'storage',
        actorUserId: actor.id,
        targetType: 'storage_object',
        targetId: record.id,
        summary: `Uploaded ${record.filename} (${Math.max(1, Math.round(record.sizeBytes / 1024))} KB) to ${backend.toUpperCase()} storage`,
        metadata: {
          scope: record.scope,
          instanceId: record.instanceId,
          visibility: record.visibility,
          backend,
        },
      });

      return record;
    } finally {
      s3Ctx?.client.destroy();
    }
  }

  async updateMetadata(
    actor: User,
    id: string,
    patch: { visibility?: StorageVisibility; folder?: StorageFolder; filename?: string },
  ): Promise<StorageObject> {
    const existing = await this.getFor(actor, id);
    let nextFilename = existing.filename;
    let nextMimeType = existing.mimeType;
    if (patch.filename && patch.filename !== existing.filename) {
      const sanitized = sanitizeStorageFilename(patch.filename);
      nextFilename = sanitized.filename;
      nextMimeType = sanitized.mimeType;
    }
    const nextVisibility = patch.visibility ?? existing.visibility;
    const nextFolder = patch.folder ?? existing.folder;
    const urls = this.buildUrls(existing.id, nextFilename, nextVisibility);

    const updated: StorageObject = {
      ...existing,
      filename: nextFilename,
      mimeType: nextMimeType,
      visibility: nextVisibility,
      folder: nextFolder,
      publicUrl: urls.publicUrl,
      downloadUrl: urls.downloadUrl,
      updatedAt: new Date().toISOString(),
    };

    const s3Ctx = await this.getS3Context().catch(() => null);
    try {
      await this.saveMetadata(updated, s3Ctx);
    } finally {
      s3Ctx?.client.destroy();
    }

    await this.eventBus.emit({
      type: 'storage.updated',
      module: 'storage',
      actorUserId: actor.id,
      targetType: 'storage_object',
      targetId: updated.id,
      summary: `Updated storage visibility/metadata for ${updated.filename}`,
      metadata: { visibility: updated.visibility, folder: updated.folder },
    });

    return updated;
  }

  async copyToWorkspace(
    actor: User,
    sourceId: string,
    options: {
      targetInstanceId: string;
      visibility?: StorageVisibility;
      folder?: StorageFolder;
      syncToFrappe?: boolean;
    },
  ): Promise<StorageObject> {
    const source = await this.getFor(actor, sourceId);
    const targetInstance = await this.instances.getFor(actor, options.targetInstanceId);
    const { buffer } = await this.readFileBuffer(source.id);

    const copied = await this.uploadFile(actor, {
      originalName: source.originalName,
      buffer,
      scope: 'workspace',
      instanceId: targetInstance.id,
      visibility: options.visibility ?? source.visibility,
      folder: options.folder ?? source.folder,
      syncToFrappe: options.syncToFrappe && targetInstance.status === 'ready',
    });

    await this.eventBus.emit({
      type: 'storage.copied',
      module: 'storage',
      actorUserId: actor.id,
      targetType: 'storage_object',
      targetId: copied.id,
      summary: `Reused ${source.filename} into ${targetInstance.companyName}`,
      metadata: {
        sourceFileId: source.id,
        targetInstanceId: targetInstance.id,
        visibility: copied.visibility,
      },
    });

    return copied;
  }

  async exportScopedCatalog(
    actor: User,
    filters?: { scope?: StorageScope; instanceId?: string; websiteId?: string },
  ): Promise<ScopedStorageExport> {
    if (filters?.instanceId) {
      await this.instances.getFor(actor, filters.instanceId);
    }
    if (filters?.websiteId) {
      const site = await this.uow.websites.findById(filters.websiteId);
      if (!site) throw new NotFoundError('Website not found');
      await this.instances.getFor(actor, site.instanceId);
    }
    const items = await this.listVisible(actor, filters);
    const totalBytes = items.reduce((acc, f) => acc + f.sizeBytes, 0);

    await this.eventBus.emit({
      type: 'export.generated',
      module: 'storage',
      actorUserId: actor.id,
      targetType: 'storage_scope',
      targetId: filters?.instanceId ?? filters?.websiteId ?? filters?.scope ?? 'all',
      summary: `Exported storage manifest (${items.length} file(s))`,
      metadata: { count: items.length, scope: filters?.scope ?? 'all' },
    });

    return {
      app: 'erp-next-platform',
      scope: 'storage',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      filter: {
        ...(filters?.scope ? { scope: filters.scope } : {}),
        ...(filters?.instanceId ? { instanceId: filters.instanceId } : {}),
        ...(filters?.websiteId ? { websiteId: filters.websiteId } : {}),
      },
      totalObjects: items.length,
      totalBytes,
      files: items.map((f) => ({
        id: f.id,
        scope: f.scope,
        folder: f.folder,
        visibility: f.visibility,
        filename: f.filename,
        originalName: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        publicUrl: f.publicUrl,
        downloadUrl: f.downloadUrl,
        frappeFileUrl: f.frappeFileUrl,
        createdAt: f.createdAt,
      })),
    };
  }

  async deleteFile(actor: User, id: string): Promise<void> {
    const existing = await this.getFor(actor, id);
    await this.ensureDirs();
    const metaPath = join(this.metaDir, `${existing.id}.json`);
    const localPrefix = `${existing.id}-`;
    this.assertConfinedPath(this.metaDir, metaPath);

    await rm(metaPath, { force: true }).catch(() => undefined);
    const blobEntries = await readdir(this.objectsDir).catch(() => []);
    for (const entry of blobEntries) {
      if (entry.startsWith(localPrefix)) {
        const candidate = join(this.objectsDir, entry);
        this.assertConfinedPath(this.objectsDir, candidate);
        await rm(candidate, { force: true }).catch(() => undefined);
      }
    }

    const s3Ctx = await this.getS3Context().catch(() => null);
    if (s3Ctx) {
      try {
        await s3Ctx.client.send(
          new DeleteObjectCommand({
            Bucket: s3Ctx.bucket,
            Key: `platform-storage/_meta/${existing.id}.json`,
          }),
        );
        if (existing.backend === 's3') {
          await s3Ctx.client.send(
            new DeleteObjectCommand({ Bucket: s3Ctx.bucket, Key: existing.storageKey }),
          );
        }
      } catch {
        // Best-effort remote S3 cleanup
      } finally {
        s3Ctx.client.destroy();
      }
    }

    if (existing.instanceId) {
      await this.recalculateInstanceStorage(existing.instanceId);
    }

    await this.eventBus.emit({
      type: 'storage.deleted',
      module: 'storage',
      actorUserId: actor.id,
      targetType: 'storage_object',
      targetId: existing.id,
      summary: `Removed file ${existing.filename} from storage`,
      metadata: { scope: existing.scope, instanceId: existing.instanceId },
    });
  }

  async openFileStream(
    id: string,
  ): Promise<{ item: StorageObject; stream: Readable; cleanup: () => void }> {
    const item = await this.findById(id);
    if (!item) throw new NotFoundError('Stored file not found');

    await this.ensureDirs();
    const blobName = basename(item.storageKey);
    const localPath = join(this.objectsDir, blobName);
    this.assertConfinedPath(this.objectsDir, localPath);

    const localStat = await lstat(localPath).catch(() => null);
    if (localStat && localStat.isFile() && !localStat.isSymbolicLink()) {
      const stream = createReadStream(localPath);
      return { item, stream, cleanup: () => undefined };
    }

    if (item.backend === 's3') {
      const s3Ctx = await this.getS3Context();
      if (!s3Ctx) {
        throw new NotFoundError('S3 credentials unavailable for this archived storage object');
      }
      try {
        const res = await s3Ctx.client.send(
          new GetObjectCommand({ Bucket: s3Ctx.bucket, Key: item.storageKey }),
        );
        if (!(res.Body instanceof Readable)) {
          s3Ctx.client.destroy();
          throw new NotFoundError('Unable to stream object from S3');
        }
        const stream = res.Body;
        const cleanup = () => s3Ctx.client.destroy();
        return { item, stream, cleanup };
      } catch (err) {
        s3Ctx.client.destroy();
        throw err;
      }
    }

    throw new NotFoundError('Stored binary file missing from disk');
  }

  async readFileBuffer(id: string): Promise<{ item: StorageObject; buffer: Buffer }> {
    const { item, stream, cleanup } = await this.openFileStream(id);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return { item, buffer: Buffer.concat(chunks) };
    } finally {
      cleanup();
    }
  }

  private async writeToFrappeSiteFiles(
    siteName: string,
    visibility: 'public' | 'private',
    rawFilename: string,
    content: Buffer,
  ): Promise<{ filename: string; siteUrl: string }> {
    if (!this.config.benchPath) {
      throw new ValidationError('Frappe Bench storage path is not configured in this environment');
    }
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(siteName) || siteName.includes('..')) {
      throw new ValidationError('Invalid Frappe site name');
    }
    const siteDir = resolve(this.config.benchPath, 'sites', siteName);
    const siteStat = await lstat(siteDir).catch(() => null);
    if (!siteStat || !siteStat.isDirectory() || siteStat.isSymbolicLink()) {
      throw new ValidationError(
        `Frappe site directory (${siteName}) is not mounted on this host. Configure a shared frappe-sites volume or run Sync from the worker.`,
      );
    }

    const base = sanitizeStorageFilename(rawFilename).filename;
    const filesDir = resolve(siteDir, visibility, 'files');
    await mkdir(filesDir, { recursive: true, mode: 0o755 });
    await chown(filesDir, 1000, 0).catch(() => undefined);
    const destPath = resolve(filesDir, base);
    this.assertConfinedPath(filesDir, destPath);
    await this.atomicWriteFile(destPath, content, visibility === 'public' ? 0o644 : 0o640);
    await chown(destPath, 1000, 0).catch(() => undefined);
    return {
      filename: base,
      siteUrl: visibility === 'public' ? `/files/${base}` : `/private/files/${base}`,
    };
  }

  async syncToFrappeSite(actor: User, objectId: string): Promise<StorageObject> {
    const existing = await this.getFor(actor, objectId);
    if (!existing.instanceId) {
      throw new ValidationError('Only workspace or website files can be synced to a Frappe Bench site');
    }
    const instance = await this.instances.getFor(actor, existing.instanceId);
    if (instance.status !== 'ready') {
      throw new ValidationError('Wait until the workspace reaches ready state before syncing to Frappe');
    }

    const { buffer } = await this.readFileBuffer(existing.id);
    const targetName = `${existing.id.slice(0, 10)}-${existing.filename}`;
    const result = await this.writeToFrappeSiteFiles(
      instance.siteName,
      existing.visibility,
      targetName,
      buffer,
    );

    const updated: StorageObject = {
      ...existing,
      frappeFileUrl: result.siteUrl,
      frappeSyncedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const s3Ctx = await this.getS3Context().catch(() => null);
    try {
      await this.saveMetadata(updated, s3Ctx);
    } finally {
      s3Ctx?.client.destroy();
    }

    await this.eventBus.emit({
      type: 'storage.synced_to_frappe',
      module: 'storage',
      actorUserId: actor.id,
      targetType: 'storage_object',
      targetId: updated.id,
      summary: `Synced ${updated.filename} to Frappe ${updated.visibility} site files (${result.siteUrl})`,
      metadata: { instanceId: instance.id, siteName: instance.siteName, siteUrl: result.siteUrl },
    });

    return updated;
  }

  async listFrappeSiteFiles(actor: User, instanceId: string): Promise<{
    mounted: boolean;
    siteName: string;
    files: FrappeSiteFileEntry[];
  }> {
    const instance = await this.instances.getFor(actor, instanceId);
    if (!this.config.benchPath) {
      return { mounted: false, siteName: instance.siteName, files: [] };
    }
    const siteDir = resolve(this.config.benchPath, 'sites', instance.siteName);
    const siteStat = await lstat(siteDir).catch(() => null);
    if (!siteStat || !siteStat.isDirectory() || siteStat.isSymbolicLink()) {
      return { mounted: false, siteName: instance.siteName, files: [] };
    }

    const files: FrappeSiteFileEntry[] = [];
    for (const visibility of ['public', 'private'] as const) {
      const filesDir = resolve(siteDir, visibility, 'files');
      const entries = await readdir(filesDir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const stat = await lstat(join(filesDir, entry.name)).catch(() => null);
        if (!stat || !stat.isFile() || stat.isSymbolicLink()) continue;
        files.push({
          name: entry.name,
          visibility,
          sizeBytes: stat.size,
          updatedAt: new Date(stat.mtimeMs).toISOString(),
          siteUrl:
            visibility === 'public'
              ? `/files/${encodeURIComponent(entry.name)}`
              : `/private/files/${encodeURIComponent(entry.name)}`,
        });
      }
    }
    return {
      mounted: true,
      siteName: instance.siteName,
      files: files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }
}
