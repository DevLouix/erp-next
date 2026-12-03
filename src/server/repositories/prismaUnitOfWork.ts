import { randomUUID } from 'node:crypto';
import type {
  AuditLogEntry,
  BackupSnapshot,
  BackupSnapshotMeta,
  CustomDomainStatus,
  ErpAppId,
  Instance,
  InstanceResources,
  InstanceStatus,
  JobStatus,
  JobType,
  PlatformSnapshot,
  ProvisioningJob,
  SiteBackup,
  SiteBackupPart,
  SiteBackupSettings,
  SiteBackupStatus,
  User,
  UserRole,
  WebhookSubscription,
  Website,
  WebsiteDomainAlias,
  WebsitePage,
  WebsiteSiteStatus,
  WebsiteStatus,
  WebsiteTemplateId,
} from '../../shared/types.js';
import {
  defaultWebsiteSiteSettings,
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
} from '../../shared/templates.js';
import { SCALING_TIER_SPECS } from '../../shared/validation.js';
import { ConflictError, DuplicateError, NotFoundError } from '../core/errors.js';

function isPrismaCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}
import type {
  AuditRepository,
  BackupRepository,
  CreateInstanceData,
  CreateJobData,
  CreateWebsiteData,
  EncryptedSiteBackupCredentials,
  InstanceCredentialRecord,
  InstanceRepository,
  JobQueueRepository,
  SessionRepository,
  UnitOfWork,
  UpdateInstanceData,
  UpdateWebsiteData,
  UserRepository,
  WebhookRepository,
  WebsiteRepository,
} from './interfaces.js';

// Structural PrismaClient interface so this module compiles both with and without
// generated Prisma artifacts and binds to @prisma/client dynamically at runtime.
/* eslint-disable @typescript-eslint/no-explicit-any */
interface DynamicPrismaClient {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
  $transaction<T>(
    fn: (tx: any) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
  user: any;
  instance: any;
  provisioningJob: any;
  website: any;
  websiteDomainAlias: any;
  siteBackup: any;
  siteBackupSettings: any;
  auditLog: any;
  backupSnapshot: any;
  webhook: any;
  session: any;
  oAuthTransaction: any;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function iso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : value;
}

function isoOpt(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function toUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    oauthSubject: String(row.oauthSubject),
    email: String(row.email),
    name: (row.name as string | null) ?? null,
    role: (row.role as UserRole) ?? 'user',
    disabled: Boolean(row.disabled),
    createdAt: iso(row.createdAt as Date),
    updatedAt: iso(row.updatedAt as Date),
  };
}

function defaultResources(): InstanceResources {
  const spec = SCALING_TIER_SPECS.starter;
  return {
    tier: 'starter',
    workers: spec.workers,
    maxConnections: spec.maxConnections,
    storageQuotaGb: spec.storageQuotaGb,
    storageUsedGb: 3.2,
  };
}

function toInstance(row: Record<string, unknown>): Instance {
  const apps =
    Array.isArray(row.installedApps) && row.installedApps.length > 0
      ? (row.installedApps as ErpAppId[])
      : (['erpnext'] as ErpAppId[]);
  const resources =
    row.resources && typeof row.resources === 'object'
      ? (row.resources as InstanceResources)
      : defaultResources();
  const hostname = String(row.hostname);
  const customDomain = (row.customDomain as string | null) ?? null;
  const customDomainStatus = (row.customDomainStatus as CustomDomainStatus | null) ?? null;
  const activeUrl =
    customDomain && customDomainStatus === 'active'
      ? `https://${customDomain}`
      : `https://${hostname}`;

  return {
    id: String(row.id),
    ownerUserId: String(row.ownerUserId),
    companyName: String(row.companyName),
    siteName: String(row.siteName),
    hostname,
    url: activeUrl,
    customDomain,
    customDomainVerificationToken: (row.customDomainVerificationToken as string | null) ?? null,
    customDomainStatus,
    customDomainCreatedAt: isoOpt(row.customDomainCreatedAt as Date | null),
    customDomainVerifiedAt: isoOpt(row.customDomainVerifiedAt as Date | null),
    customDomainError: (row.customDomainError as string | null) ?? null,
    status: row.status as InstanceStatus,
    errorMessage: (row.errorMessage as string | null) ?? null,
    idempotencyKey: (row.idempotencyKey as string | null) ?? null,
    hasCredentials: Boolean(row.adminPasswordCiphertext),
    hasPendingCredentials: Boolean(row.pendingAdminPasswordCiphertext),
    installedApps: apps,
    resources,
    createdAt: iso(row.createdAt as Date),
    updatedAt: iso(row.updatedAt as Date),
  };
}

function toJob(row: Record<string, unknown>): ProvisioningJob {
  return {
    id: String(row.id),
    instanceId: String(row.instanceId),
    type: row.type as JobType,
    siteBackupId: (row.siteBackupId as string | null) ?? null,
    rollbackSiteBackupId: (row.rollbackSiteBackupId as string | null) ?? null,
    aliasId: (row.aliasId as string | null) ?? null,
    appId: (row.appId as ErpAppId | null) ?? null,
    status: row.status as JobStatus,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.maxAttempts ?? 5),
    nextRunAt: iso(row.nextRunAt as Date),
    lockedAt: isoOpt(row.lockedAt as Date | null),
    cleanupBeforeRun: Boolean(row.cleanupBeforeRun),
    lastError: (row.lastError as string | null) ?? null,
    createdAt: iso(row.createdAt as Date),
    updatedAt: iso(row.updatedAt as Date),
  };
}

function toWebsiteAlias(row: Record<string, unknown>): WebsiteDomainAlias {
  return {
    id: String(row.id),
    websiteId: String(row.websiteId),
    domain: String(row.domain),
    verificationToken: String(row.verificationToken),
    status: row.status as WebsiteDomainAlias['status'],
    createdAt: iso(row.createdAt as Date),
    verifiedAt: isoOpt(row.verifiedAt as Date | null),
    error: (row.error as string | null) ?? null,
  };
}

function toWebsite(row: Record<string, unknown>): Website {
  const aliases = Array.isArray(row.domainAliases)
    ? (row.domainAliases as Record<string, unknown>[]).map(toWebsiteAlias)
    : [];
  const title = String(row.title);
  const tagline = String(row.tagline ?? '');
  return {
    id: String(row.id),
    instanceId: String(row.instanceId),
    siteName: String(row.siteName),
    hostname: String(row.hostname),
    siteStatus: row.siteStatus as WebsiteSiteStatus,
    siteError: (row.siteError as string | null) ?? null,
    slug: String(row.slug),
    templateId: row.templateId as WebsiteTemplateId,
    title,
    tagline,
    accentColor: String(row.accentColor ?? '#0D9488'),
    logoUrl: String(row.logoUrl ?? ''),
    status: row.status as WebsiteStatus,
    pages: normalizeWebsitePages(row.pages),
    siteSettings: normalizeWebsiteSiteSettings(row.siteSettings, title, tagline),
    redirects: normalizeWebsiteRedirects(row.redirects),
    customDomain: (row.customDomain as string | null) ?? null,
    customDomainVerificationToken: (row.customDomainVerificationToken as string | null) ?? null,
    customDomainStatus: (row.customDomainStatus as CustomDomainStatus | null) ?? null,
    customDomainCreatedAt: isoOpt(row.customDomainCreatedAt as Date | null),
    customDomainVerifiedAt: isoOpt(row.customDomainVerifiedAt as Date | null),
    customDomainError: (row.customDomainError as string | null) ?? null,
    domainAliases: aliases,
    version: Number(row.version ?? 1),
    createdAt: iso(row.createdAt as Date),
    updatedAt: iso(row.updatedAt as Date),
  };
}

function toSiteBackup(row: Record<string, unknown>): SiteBackup {
  return {
    id: String(row.id),
    siteName: String(row.siteName),
    hostname: String(row.hostname),
    status: row.status as SiteBackupStatus,
    parts: Array.isArray(row.parts) ? (row.parts as SiteBackupPart[]) : [],
    createdByUserId: (row.createdByUserId as string | null) ?? null,
    errorMessage: (row.errorMessage as string | null) ?? null,
    createdAt: iso(row.createdAt as Date),
    completedAt: isoOpt(row.completedAt as Date | null),
  };
}

function toSiteBackupSettings(row: Record<string, unknown>): SiteBackupSettings {
  const intervalRaw = Number(row.intervalHours ?? 24);
  const intervalHours: 24 | 168 = intervalRaw === 168 ? 168 : 24;
  return {
    automaticEnabled: Boolean(row.automaticEnabled),
    intervalHours,
    nextRunAt: isoOpt(row.nextRunAt as Date | null),
    s3Endpoint: (row.s3Endpoint as string | null) ?? null,
    s3Bucket: (row.s3Bucket as string | null) ?? null,
    s3Region: (row.s3Region as string | null) ?? null,
    s3CredentialsConfigured: Boolean(row.s3AccessKeyCiphertext && row.s3SecretKeyCiphertext),
    updatedAt: iso(row.updatedAt as Date),
  };
}

function toWebhook(row: Record<string, unknown>): WebhookSubscription & { signingSecret: string } {
  const secret = String(row.signingSecret ?? '');
  return {
    id: String(row.id),
    name: String(row.name),
    url: String(row.url),
    events: Array.isArray(row.events) ? (row.events as string[]) : [],
    active: Boolean(row.active),
    signingSecret: secret,
    signingSecretPreview: `${secret.slice(0, 8)}••••`,
    deliveryCount: Number(row.deliveryCount ?? 0),
    lastDeliveredAt: isoOpt(row.lastDeliveredAt as Date | null),
    lastStatusCode: (row.lastStatusCode as number | null) ?? null,
    createdAt: iso(row.createdAt as Date),
  };
}

/**
 * Production PostgreSQL UnitOfWork backed by Prisma Client and `prisma/schema.prisma`.
 * Shared consistently across both `platform-api` and `platform-worker` containers.
 */
export class PrismaUnitOfWork implements UnitOfWork {
  readonly users: UserRepository;
  readonly instances: InstanceRepository;
  readonly jobs: JobQueueRepository;
  readonly websites: WebsiteRepository;
  readonly backups: BackupRepository;
  readonly audit: AuditRepository;
  readonly webhooks: WebhookRepository;
  readonly sessions: SessionRepository;

  private constructor(private readonly prisma: DynamicPrismaClient) {
    this.users = {
      list: async () => {
        const rows = await prisma.user.findMany({ orderBy: { createdAt: 'desc' } });
        return rows.map(toUser);
      },
      findById: async (id) => {
        const row = await prisma.user.findUnique({ where: { id } });
        return row ? toUser(row) : null;
      },
      findByEmail: async (email) => {
        const row = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
        });
        return row ? toUser(row) : null;
      },
      upsertFromImport: async (input) => {
        const existing = await prisma.user.findUnique({
          where: { oauthSubject: input.oauthSubject },
        });
        if (existing) {
          const updated = await prisma.user.update({
            where: { id: existing.id },
            data: {
              email: input.email,
              name: input.name,
              role: input.role,
              disabled: input.disabled,
            },
          });
          return { user: toUser(updated), created: false };
        }
        const created = await prisma.user.create({
          data: {
            id: input.id,
            oauthSubject: input.oauthSubject,
            email: input.email,
            name: input.name,
            role: input.role,
            disabled: input.disabled,
          },
        });
        return { user: toUser(created), created: true };
      },
      setRole: async (id, role) => {
        const row = await prisma.user.update({ where: { id }, data: { role } });
        return toUser(row);
      },
      setDisabled: async (id, disabled) => {
        const row = await prisma.user.update({ where: { id }, data: { disabled } });
        return toUser(row);
      },
    };

    this.instances = {
      listAll: async () => {
        const rows = await prisma.instance.findMany({ orderBy: { createdAt: 'desc' } });
        return rows.map(toInstance);
      },
      listByOwner: async (ownerUserId) => {
        const rows = await prisma.instance.findMany({
          where: { ownerUserId },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toInstance);
      },
      findById: async (id) => {
        const row = await prisma.instance.findUnique({ where: { id } });
        return row ? toInstance(row) : null;
      },
      findBySiteName: async (siteName) => {
        const row = await prisma.instance.findUnique({ where: { siteName } });
        return row ? toInstance(row) : null;
      },
      findByOwnerAndIdempotencyKey: async (ownerUserId, key) => {
        const row = await prisma.instance.findFirst({
          where: { ownerUserId, idempotencyKey: key },
        });
        return row ? toInstance(row) : null;
      },
      findCredentials: async (id): Promise<InstanceCredentialRecord | null> => {
        const row = await prisma.instance.findUnique({
          where: { id },
          select: {
            adminPasswordCiphertext: true,
            pendingAdminPasswordCiphertext: true,
          },
        });
        return row ?? null;
      },
      create: async (data: CreateInstanceData) => {
        try {
          const row = await prisma.instance.create({
            data: {
              ownerUserId: data.ownerUserId,
              companyName: data.companyName,
              siteName: data.siteName,
              hostname: data.hostname,
              adminPasswordCiphertext: data.adminPasswordCiphertext,
              idempotencyKey: data.idempotencyKey,
              installedApps: ['erpnext'],
              resources: defaultResources(),
              status: 'queued',
            },
          });
          return toInstance(row);
        } catch (err) {
          if (isPrismaCode(err, 'P2002') || (err instanceof Error && err.message.includes('Unique constraint'))) {
            throw new DuplicateError(`Workspace "${data.siteName}" already exists`);
          }
          throw err;
        }
      },
      update: async (id, patch: UpdateInstanceData) => {
        const dbPatch: Record<string, unknown> = {};
        if (patch.companyName !== undefined) dbPatch.companyName = patch.companyName;
        if (patch.status !== undefined) dbPatch.status = patch.status;
        if (patch.errorMessage !== undefined) dbPatch.errorMessage = patch.errorMessage;
        if (patch.customDomain !== undefined) dbPatch.customDomain = patch.customDomain;
        if (patch.customDomainVerificationToken !== undefined)
          dbPatch.customDomainVerificationToken = patch.customDomainVerificationToken;
        if (patch.customDomainStatus !== undefined)
          dbPatch.customDomainStatus = patch.customDomainStatus;
        if (patch.customDomainCreatedAt !== undefined)
          dbPatch.customDomainCreatedAt = patch.customDomainCreatedAt
            ? new Date(patch.customDomainCreatedAt)
            : null;
        if (patch.customDomainVerifiedAt !== undefined)
          dbPatch.customDomainVerifiedAt = patch.customDomainVerifiedAt
            ? new Date(patch.customDomainVerifiedAt)
            : null;
        if (patch.customDomainError !== undefined)
          dbPatch.customDomainError = patch.customDomainError;
        if (patch.adminPasswordCiphertext !== undefined)
          dbPatch.adminPasswordCiphertext = patch.adminPasswordCiphertext;
        if (patch.pendingAdminPasswordCiphertext !== undefined)
          dbPatch.pendingAdminPasswordCiphertext = patch.pendingAdminPasswordCiphertext;
        if (patch.installedApps !== undefined) dbPatch.installedApps = patch.installedApps;
        if (patch.resources !== undefined) dbPatch.resources = patch.resources;

        try {
          const updated = await prisma.instance.update({ where: { id }, data: dbPatch });
          return toInstance(updated);
        } catch (err) {
          if (isPrismaCode(err, 'P2002')) {
            throw new ConflictError('That custom domain is already in use by another workspace');
          }
          if (isPrismaCode(err, 'P2025')) {
            throw new NotFoundError('Workspace not found');
          }
          throw err;
        }
      },
      delete: async (id) => {
        await prisma.instance.deleteMany({ where: { id } });
      },
    };

    this.jobs = {
      listAll: async () => {
        const rows = await prisma.provisioningJob.findMany({ orderBy: { createdAt: 'desc' } });
        return rows.map(toJob);
      },
      listByInstance: async (instanceId) => {
        const rows = await prisma.provisioningJob.findMany({
          where: { instanceId },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toJob);
      },
      findById: async (id) => {
        const row = await prisma.provisioningJob.findUnique({ where: { id } });
        return row ? toJob(row) : null;
      },
      findLatestForInstance: async (instanceId) => {
        const row = await prisma.provisioningJob.findFirst({
          where: { instanceId },
          orderBy: { createdAt: 'desc' },
        });
        return row ? toJob(row) : null;
      },
      enqueue: async (data: CreateJobData) => {
        const row = await prisma.provisioningJob.create({
          data: {
            instanceId: data.instanceId,
            type: data.type,
            maxAttempts: data.maxAttempts,
            siteBackupId: data.siteBackupId ?? null,
            rollbackSiteBackupId: data.rollbackSiteBackupId ?? null,
            aliasId: data.aliasId ?? null,
            appId: data.appId ?? null,
            cleanupBeforeRun: data.cleanupBeforeRun ?? false,
            status: 'queued',
          },
        });
        return toJob(row);
      },
      claimNext: async (now) => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const candidate = await prisma.provisioningJob.findFirst({
            where: {
              status: 'queued',
              nextRunAt: { lte: now },
            },
            orderBy: { nextRunAt: 'asc' },
          });
          if (!candidate) return null;
          const claimed = await prisma.provisioningJob.updateMany({
            where: {
              id: candidate.id,
              status: 'queued',
            },
            data: {
              status: 'running',
              attempts: { increment: 1 },
              lockedAt: now,
            },
          });
          if (claimed.count === 1) {
            const updated = await prisma.provisioningJob.findUnique({ where: { id: candidate.id } });
            return updated ? toJob(updated) : null;
          }
        }
        return null;
      },
      recoverStale: async (now, lockTimeoutMs) => {
        const cutoff = new Date(now.getTime() - lockTimeoutMs);
        const res = await prisma.provisioningJob.updateMany({
          where: {
            status: 'running',
            lockedAt: { lte: cutoff },
          },
          data: {
            status: 'queued',
            lockedAt: null,
            nextRunAt: now,
          },
        });
        return res.count;
      },
      markCompleted: async (id) => {
        const row = await prisma.provisioningJob.update({
          where: { id },
          data: { status: 'completed', lockedAt: null, lastError: null },
        });
        return toJob(row);
      },
      reschedule: async (id, nextRunAt, error) => {
        const row = await prisma.provisioningJob.update({
          where: { id },
          data: { status: 'queued', lockedAt: null, nextRunAt, lastError: error },
        });
        return toJob(row);
      },
      markFailed: async (id, error) => {
        const row = await prisma.provisioningJob.update({
          where: { id },
          data: { status: 'failed', lockedAt: null, lastError: error },
        });
        return toJob(row);
      },
    };

    this.websites = {
      listAll: async () => {
        const rows = await prisma.website.findMany({
          include: { domainAliases: true },
          orderBy: { updatedAt: 'desc' },
        });
        return rows.map(toWebsite);
      },
      findById: async (id) => {
        const row = await prisma.website.findUnique({
          where: { id },
          include: { domainAliases: true },
        });
        return row ? toWebsite(row) : null;
      },
      findByInstanceId: async (instanceId) => {
        const row = await prisma.website.findUnique({
          where: { instanceId },
          include: { domainAliases: true },
        });
        return row ? toWebsite(row) : null;
      },
      findByCustomDomain: async (domain) => {
        const row = await prisma.website.findFirst({
          where: {
            OR: [
              { customDomain: domain },
              { domainAliases: { some: { domain, status: 'active' } } },
            ],
          },
          include: { domainAliases: true },
        });
        return row ? toWebsite(row) : null;
      },
      create: async (data: CreateWebsiteData) => {
        try {
          const row = await prisma.website.create({
            data: {
              instanceId: data.instanceId,
              siteName: data.siteName,
              hostname: data.hostname,
              slug: data.slug,
              templateId: data.templateId,
              title: data.title,
              ...(data.tagline !== undefined ? { tagline: data.tagline } : {}),
              accentColor: data.accentColor,
              pages: data.pages,
              siteSettings: data.siteSettings ?? defaultWebsiteSiteSettings(data.title, data.tagline ?? ''),
              redirects: data.redirects ?? [],
            },
            include: { domainAliases: true },
          });
          return toWebsite(row);
        } catch (err) {
          if (isPrismaCode(err, 'P2002')) {
            throw new ConflictError('A website already exists for this workspace or hostname');
          }
          throw err;
        }
      },
      update: async (id, patch: UpdateWebsiteData, expectedVersion) => {
        const current = await prisma.website.findUnique({
          where: { id },
          include: { domainAliases: true },
        });
        if (!current) throw new NotFoundError(`Website "${id}" was not found`);
        if (expectedVersion !== undefined && current.version !== expectedVersion) {
          throw new ConflictError('Website was modified concurrently. Please reload and retry.');
        }
        const dbPatch: Record<string, unknown> = {
          version: { increment: 1 },
        };
        if (patch.title !== undefined) dbPatch.title = patch.title;
        if (patch.tagline !== undefined) dbPatch.tagline = patch.tagline;
        if (patch.accentColor !== undefined) dbPatch.accentColor = patch.accentColor;
        if (patch.logoUrl !== undefined) dbPatch.logoUrl = patch.logoUrl;
        if (patch.templateId !== undefined) dbPatch.templateId = patch.templateId;
        if (patch.status !== undefined) dbPatch.status = patch.status;
        if (patch.siteStatus !== undefined) dbPatch.siteStatus = patch.siteStatus;
        if (patch.siteError !== undefined) dbPatch.siteError = patch.siteError;
        if (patch.pages !== undefined) dbPatch.pages = patch.pages;
        if (patch.siteSettings !== undefined) dbPatch.siteSettings = patch.siteSettings;
        if (patch.redirects !== undefined) dbPatch.redirects = patch.redirects;
        if (patch.customDomain !== undefined) dbPatch.customDomain = patch.customDomain;
        if (patch.customDomainVerificationToken !== undefined)
          dbPatch.customDomainVerificationToken = patch.customDomainVerificationToken;
        if (patch.customDomainStatus !== undefined)
          dbPatch.customDomainStatus = patch.customDomainStatus;
        if (patch.customDomainCreatedAt !== undefined)
          dbPatch.customDomainCreatedAt = patch.customDomainCreatedAt
            ? new Date(patch.customDomainCreatedAt)
            : null;
        if (patch.customDomainVerifiedAt !== undefined)
          dbPatch.customDomainVerifiedAt = patch.customDomainVerifiedAt
            ? new Date(patch.customDomainVerifiedAt)
            : null;
        if (patch.customDomainError !== undefined)
          dbPatch.customDomainError = patch.customDomainError;

        try {
          const updated = await prisma.website.update({
            where: { id },
            data: dbPatch,
            include: { domainAliases: true },
          });
          return toWebsite(updated);
        } catch (err) {
          if (isPrismaCode(err, 'P2002')) {
            throw new ConflictError('That custom domain is already attached to another website');
          }
          if (isPrismaCode(err, 'P2025')) {
            throw new NotFoundError(`Website "${id}" was not found`);
          }
          throw err;
        }
      },
      addAlias: async (websiteId, domain, token) => {
        try {
          const row = await prisma.websiteDomainAlias.create({
            data: {
              websiteId,
              domain,
              verificationToken: token,
              status: 'pending',
            },
          });
          return toWebsiteAlias(row);
        } catch (err) {
          if (isPrismaCode(err, 'P2002')) {
            throw new ConflictError(`Domain alias "${domain}" is already registered`);
          }
          throw err;
        }
      },
      updateAlias: async (aliasId, patch) => {
        const dbPatch: Record<string, unknown> = {};
        if (patch.status !== undefined) dbPatch.status = patch.status;
        if (patch.error !== undefined) dbPatch.error = patch.error;
        if (patch.verifiedAt !== undefined)
          dbPatch.verifiedAt = patch.verifiedAt ? new Date(patch.verifiedAt) : null;
        try {
          const row = await prisma.websiteDomainAlias.update({
            where: { id: aliasId },
            data: dbPatch,
          });
          return toWebsiteAlias(row);
        } catch (err) {
          if (isPrismaCode(err, 'P2025')) {
            throw new NotFoundError('Domain alias not found');
          }
          throw err;
        }
      },
      removeAlias: async (_websiteId, aliasId) => {
        await prisma.websiteDomainAlias.deleteMany({ where: { id: aliasId } });
      },
    };

    this.backups = {
      listAllSiteBackups: async () => {
        const rows = await prisma.siteBackup.findMany({ orderBy: { createdAt: 'desc' } });
        return rows.map(toSiteBackup);
      },
      listSiteBackupsBySiteName: async (siteName) => {
        const rows = await prisma.siteBackup.findMany({
          where: { siteName },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toSiteBackup);
      },
      listSiteBackupsByOwner: async (ownerUserId) => {
        const owned = await prisma.instance.findMany({
          where: { ownerUserId },
          select: { siteName: true },
        });
        const siteNames = owned.map((i: { siteName: string }) => i.siteName);
        if (siteNames.length === 0) return [];
        const rows = await prisma.siteBackup.findMany({
          where: { siteName: { in: siteNames } },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toSiteBackup);
      },
      findSiteBackup: async (id) => {
        const row = await prisma.siteBackup.findUnique({ where: { id } });
        return row ? toSiteBackup(row) : null;
      },
      createSiteBackup: async (input) => {
        const row = await prisma.siteBackup.create({
          data: {
            siteName: input.siteName,
            hostname: input.hostname,
            createdByUserId: input.createdByUserId,
            status: 'queued',
            parts: [],
          },
        });
        return toSiteBackup(row);
      },
      updateSiteBackup: async (id, patch) => {
        const dbPatch: Record<string, unknown> = {};
        if (patch.status !== undefined) dbPatch.status = patch.status;
        if (patch.parts !== undefined) dbPatch.parts = patch.parts;
        if (patch.errorMessage !== undefined) dbPatch.errorMessage = patch.errorMessage;
        if (patch.completedAt !== undefined)
          dbPatch.completedAt = patch.completedAt ? new Date(patch.completedAt) : null;
        const row = await prisma.siteBackup.update({ where: { id }, data: dbPatch });
        return toSiteBackup(row);
      },
      getSiteBackupSettings: async () => {
        const row = await prisma.siteBackupSettings.upsert({
          where: { id: 1 },
          update: {},
          create: { id: 1, automaticEnabled: false, intervalHours: 24 },
        });
        return toSiteBackupSettings(row);
      },
      updateSiteBackupSettings: async (settings, now, credentials) => {
        const nextRunAt = settings.automaticEnabled
          ? new Date(now.getTime() + settings.intervalHours * 3_600_000)
          : null;
        const data: Record<string, unknown> = {
          automaticEnabled: settings.automaticEnabled,
          intervalHours: settings.intervalHours,
          nextRunAt,
          s3Endpoint: settings.s3Endpoint,
          s3Bucket: settings.s3Bucket,
          s3Region: settings.s3Region,
        };
        if (credentials === null) {
          data.s3AccessKeyCiphertext = null;
          data.s3SecretKeyCiphertext = null;
        } else if (credentials) {
          data.s3AccessKeyCiphertext = credentials.accessKeyCiphertext;
          data.s3SecretKeyCiphertext = credentials.secretKeyCiphertext;
        }
        const row = await prisma.siteBackupSettings.upsert({
          where: { id: 1 },
          update: data,
          create: { id: 1, ...data },
        });
        return toSiteBackupSettings(row);
      },
      getSiteBackupCredentials: async (): Promise<EncryptedSiteBackupCredentials | null> => {
        const row = await prisma.siteBackupSettings.findUnique({ where: { id: 1 } });
        if (!row?.s3AccessKeyCiphertext || !row?.s3SecretKeyCiphertext) return null;
        return {
          accessKeyCiphertext: row.s3AccessKeyCiphertext,
          secretKeyCiphertext: row.s3SecretKeyCiphertext,
        };
      },
      listSnapshots: async (): Promise<BackupSnapshotMeta[]> => {
        const rows = await prisma.backupSnapshot.findMany({
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            label: true,
            schemaVersion: true,
            createdByUserId: true,
            counts: true,
            createdAt: true,
          },
        });
        return rows.map((row: Record<string, unknown>) => ({
          id: String(row.id),
          label: (row.label as string | null) ?? null,
          schemaVersion: Number(row.schemaVersion ?? 1),
          createdByUserId: (row.createdByUserId as string | null) ?? null,
          counts: (row.counts as Record<string, number>) ?? {},
          createdAt: iso(row.createdAt as Date),
        }));
      },
      findSnapshot: async (id): Promise<BackupSnapshot | null> => {
        const row = await prisma.backupSnapshot.findUnique({ where: { id } });
        if (!row) return null;
        return {
          id: String(row.id),
          label: (row.label as string | null) ?? null,
          schemaVersion: Number(row.schemaVersion ?? 1),
          createdByUserId: (row.createdByUserId as string | null) ?? null,
          counts: (row.counts as Record<string, number>) ?? {},
          payload: row.payload as PlatformSnapshot,
          createdAt: iso(row.createdAt as Date),
        };
      },
      createSnapshot: async (input): Promise<BackupSnapshotMeta> => {
        const row = await prisma.backupSnapshot.create({
          data: {
            label: input.label,
            createdByUserId: input.createdByUserId,
            schemaVersion: input.schemaVersion,
            counts: input.counts,
            payload: input.payload,
          },
        });
        return {
          id: String(row.id),
          label: (row.label as string | null) ?? null,
          schemaVersion: Number(row.schemaVersion ?? 1),
          createdByUserId: (row.createdByUserId as string | null) ?? null,
          counts: (row.counts as Record<string, number>) ?? {},
          createdAt: iso(row.createdAt as Date),
        };
      },
      deleteSnapshot: async (id) => {
        await prisma.backupSnapshot.delete({ where: { id } });
      },
    };

    this.audit = {
      record: async (entry): Promise<AuditLogEntry> => {
        const row = await prisma.auditLog.create({
          data: {
            actorUserId: entry.actorUserId,
            action: entry.action,
            targetType: entry.targetType,
            targetId: entry.targetId,
            metadata: entry.metadata ?? null,
          },
        });
        return {
          id: String(row.id),
          actorUserId: (row.actorUserId as string | null) ?? null,
          action: String(row.action),
          targetType: (row.targetType as string | null) ?? null,
          targetId: (row.targetId as string | null) ?? null,
          metadata: (row.metadata as Record<string, unknown> | null) ?? null,
          createdAt: iso(row.createdAt as Date),
        };
      },
      list: async (limit): Promise<AuditLogEntry[]> => {
        const rows = await prisma.auditLog.findMany({
          take: limit,
          orderBy: { createdAt: 'desc' },
        });
        return rows.map((row: Record<string, unknown>) => ({
          id: String(row.id),
          actorUserId: (row.actorUserId as string | null) ?? null,
          action: String(row.action),
          targetType: (row.targetType as string | null) ?? null,
          targetId: (row.targetId as string | null) ?? null,
          metadata: (row.metadata as Record<string, unknown> | null) ?? null,
          createdAt: iso(row.createdAt as Date),
        }));
      },
    };

    this.webhooks = {
      list: async () => {
        const rows = await prisma.webhook.findMany({ orderBy: { createdAt: 'desc' } });
        return rows.map((row: Record<string, unknown>) => {
          const { signingSecret: _s, ...pub } = toWebhook(row);
          return pub;
        });
      },
      findById: async (id) => {
        const row = await prisma.webhook.findUnique({ where: { id } });
        return row ? toWebhook(row) : null;
      },
      create: async (input) => {
        const row = await prisma.webhook.create({
          data: {
            id: `whk_${randomUUID().slice(0, 8)}`,
            name: input.name,
            url: input.url,
            events: input.events,
            active: true,
            signingSecret: input.signingSecret,
          },
        });
        const { signingSecret: _s, ...pub } = toWebhook(row);
        return pub;
      },
      recordDelivery: async (id, statusCode) => {
        await prisma.webhook.update({
          where: { id },
          data: {
            deliveryCount: { increment: 1 },
            lastDeliveredAt: new Date(),
            lastStatusCode: statusCode,
          },
        });
      },
      toggle: async (id, active) => {
        const row = await prisma.webhook.update({ where: { id }, data: { active } });
        const { signingSecret: _s, ...pub } = toWebhook(row);
        return pub;
      },
      delete: async (id) => {
        await prisma.webhook.delete({ where: { id } });
      },
    };

    this.sessions = {
      createOAuthTransaction: async (input) => {
        await prisma.oAuthTransaction.create({
          data: {
            state: input.state,
            codeVerifier: input.codeVerifier,
            nonce: input.nonce,
            redirectUri: input.redirectUri,
            createdAt: input.createdAt,
            expiresAt: input.expiresAt,
          },
        });
      },
      consumeOAuthTransaction: async (state, now) => {
        return prisma.$transaction(
          async (tx) => {
            const row = await tx.oAuthTransaction.findUnique({ where: { state } });
            if (!row) return null;
            await tx.oAuthTransaction.delete({ where: { state } });
            const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
            if (expiresAt.getTime() < now.getTime()) return null;
            return {
              state: String(row.state),
              codeVerifier: String(row.codeVerifier),
              nonce: String(row.nonce),
              redirectUri: String(row.redirectUri),
              createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
              expiresAt,
            };
          },
          { maxWait: 10_000, timeout: 15_000 },
        );
      },
      deleteExpiredOAuthTransactions: async (now) => {
        await prisma.oAuthTransaction.deleteMany({
          where: { expiresAt: { lt: now } },
        });
      },
      createSession: async (input) => {
        await prisma.session.create({
          data: {
            tokenHash: input.tokenHash,
            userId: input.userId,
            accessToken: input.accessToken ?? null,
            refreshToken: input.refreshToken ?? null,
            expiresAt: input.expiresAt,
          },
        });
      },
      findSessionUserByTokenHash: async (tokenHash, now) => {
        const row = await prisma.session.findUnique({
          where: { tokenHash },
          include: { user: true },
        });
        if (!row) return null;
        const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
        if (expiresAt.getTime() < now.getTime()) {
          await prisma.session.delete({ where: { tokenHash } }).catch(() => undefined);
          return null;
        }
        return row.user ? toUser(row.user) : null;
      },
      deleteSessionByTokenHash: async (tokenHash) => {
        await prisma.session.deleteMany({ where: { tokenHash } });
      },
    };
  }

  static async create(databaseUrl?: string): Promise<PrismaUnitOfWork> {
    const prismaModuleName = '@prisma/client';
    const mod = (await import(/* @vite-ignore */ prismaModuleName)) as {
      PrismaClient: new (opts?: unknown) => DynamicPrismaClient;
    };
    const client = new mod.PrismaClient(
      databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined,
    );
    await client.$connect();
    return new PrismaUnitOfWork(client);
  }

  async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
