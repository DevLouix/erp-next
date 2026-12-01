import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Store } from './store.js';
import { DuplicateError, ValidationError } from './errors.js';
import type {
  AuditLogEntry,
  EncryptedSiteBackupCredentials,
  EncryptedInstanceCredentials,
  BackupSnapshot,
  BackupSnapshotMeta,
  CreateInstanceInput,
  CreateJobInput,
  CustomDomainStatus,
  ImportInstanceInput,
  Instance,
  InstanceStatus,
  JobType,
  OAuthTransaction,
  PlatformSnapshot,
  ProvisioningJob,
  Session,
  SiteBackup,
  SiteBackupPart,
  SiteBackupSettings,
  User,
  UserRole,
  Website,
  WebsiteDomainAlias,
  WebsitePatch,
} from './types.js';
import { websiteSchema } from '../websites/types.js';

function toUser(row: {
  id: string;
  oauthSubject: string;
  email: string;
  name: string | null;
  role: string;
  disabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): User {
  return { ...row, role: row.role as UserRole };
}

function toInstance(row: {
  id: string;
  ownerUserId: string;
  companyName: string;
  siteName: string;
  hostname: string;
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainStatus: string | null;
  customDomainCreatedAt: Date | null;
  customDomainVerifiedAt: Date | null;
  customDomainError: string | null;
  status: string;
  errorMessage: string | null;
  idempotencyKey: string | null;
  adminPasswordCiphertext?: string | null;
  pendingAdminPasswordCiphertext?: string | null;
  createdAt: Date;
  updatedAt: Date;
}): Instance {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    companyName: row.companyName,
    siteName: row.siteName,
    hostname: row.hostname,
    customDomain: row.customDomain,
    customDomainVerificationToken: row.customDomainVerificationToken,
    customDomainStatus: row.customDomainStatus as CustomDomainStatus | null,
    customDomainCreatedAt: row.customDomainCreatedAt,
    customDomainVerifiedAt: row.customDomainVerifiedAt,
    customDomainError: row.customDomainError,
    status: row.status as InstanceStatus,
    errorMessage: row.errorMessage,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toWebsite(row: {
  id: string;
  instanceId: string;
  siteName: string;
  hostname: string;
  siteStatus: string;
  siteError: string | null;
  slug: string;
  templateId: string;
  title: string;
  tagline: string;
  accentColor: string;
  logoUrl: string;
  status: string;
  pages: unknown;
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainStatus: string | null;
  customDomainCreatedAt: Date | null;
  customDomainVerifiedAt: Date | null;
  customDomainError: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}): Website {
  return websiteSchema.parse({
    ...row,
    pages: row.pages,
  });
}

function toWebsiteDomainAlias(row: {
  id: string;
  websiteId: string;
  domain: string;
  verificationToken: string;
  status: string;
  createdAt: Date;
  verifiedAt: Date | null;
  error: string | null;
}): WebsiteDomainAlias {
  return { ...row, status: row.status as WebsiteDomainAlias['status'] };
}

function toJob(row: {
  id: string;
  instanceId: string;
  type: string;
  siteBackupId: string | null;
  rollbackSiteBackupId: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextRunAt: Date;
  lockedAt: Date | null;
  cleanupBeforeRun: boolean;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ProvisioningJob {
  return {
    ...row,
    type: row.type as JobType,
    status: row.status as ProvisioningJob['status'],
  };
}

const siteBackupPartSchema = z.object({
  kind: z.enum(['database', 'public-files', 'private-files', 'site-config']),
  relativePath: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  s3ObjectKey: z.string().optional(),
});

function toSiteBackup(row: {
  id: string;
  siteName: string;
  hostname: string;
  status: string;
  parts: unknown;
  createdByUserId: string | null;
  errorMessage: string | null;
  createdAt: Date;
  completedAt: Date | null;
}): SiteBackup {
  return {
    ...row,
    status: row.status as SiteBackup['status'],
    parts: z.array(siteBackupPartSchema).parse(row.parts),
  };
}

function toSiteBackupSettings(row: {
  automaticEnabled: boolean;
  intervalHours: number;
  nextRunAt: Date | null;
  s3Endpoint: string | null;
  s3Bucket: string | null;
  s3Region: string | null;
  s3AccessKeyCiphertext?: string | null;
  s3SecretKeyCiphertext?: string | null;
  updatedAt: Date;
}): SiteBackupSettings {
  const {
    s3AccessKeyCiphertext,
    s3SecretKeyCiphertext,
    ...settings
  } = row;
  return {
    ...settings,
    s3CredentialsConfigured: Boolean(s3AccessKeyCiphertext && s3SecretKeyCiphertext),
  };
}

function toSession(row: {
  id: string;
  tokenHash: string;
  userId: string;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date;
  createdAt: Date;
}): Session {
  return row;
}

function toBackupMeta(row: {
  id: string;
  label: string | null;
  schemaVersion: number;
  createdByUserId: string | null;
  counts: unknown;
  createdAt: Date;
}): BackupSnapshotMeta {
  return {
    id: row.id,
    label: row.label,
    schemaVersion: row.schemaVersion,
    createdByUserId: row.createdByUserId,
    counts: (row.counts as Record<string, number> | null) ?? {},
    createdAt: row.createdAt,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

export class PrismaStore implements Store {
  constructor(private readonly prisma: PrismaClient) {}

  async findUserByOauthSubject(oauthSubject: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { oauthSubject } });
    return row ? toUser(row) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? toUser(row) : null;
  }

  async createUser(input: {
    oauthSubject: string;
    email: string;
    name: string | null;
    role: UserRole;
  }): Promise<User> {
    try {
      const row = await this.prisma.user.create({ data: input });
      return toUser(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new DuplicateError('oauth_subject', input.oauthSubject);
      throw err;
    }
  }

  async updateUser(
    id: string,
    patch: Partial<{ email: string; name: string | null; role: UserRole; disabled: boolean }>,
  ): Promise<User> {
    const row = await this.prisma.user.update({ where: { id }, data: patch });
    return toUser(row);
  }

  async listUsers(): Promise<User[]> {
    const rows = await this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(toUser);
  }

  async countUsers(): Promise<number> {
    return this.prisma.user.count();
  }

  async createInstance(input: CreateInstanceInput): Promise<Instance> {
    try {
      const row = await this.prisma.instance.create({
        data: {
          ownerUserId: input.ownerUserId,
          companyName: input.companyName,
          siteName: input.siteName,
          hostname: input.hostname,
          idempotencyKey: input.idempotencyKey,
          adminPasswordCiphertext: input.adminPasswordCiphertext,
        },
      });
      return toInstance(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        const target = (err as { meta?: { target?: string[] } }).meta?.target ?? [];
        const field = target.find((t) => t.includes('hostname'))
          ? 'hostname'
          : target.find((t) => t.includes('idempotency'))
            ? 'idempotency_key'
            : 'site_name';
        throw new DuplicateError(field, field === 'hostname' ? input.hostname : input.siteName);
      }
      throw err;
    }
  }

  async findInstanceById(id: string): Promise<Instance | null> {
    const row = await this.prisma.instance.findUnique({ where: { id } });
    return row ? toInstance(row) : null;
  }

  async findInstanceByOwnerAndIdempotencyKey(
    ownerUserId: string,
    idempotencyKey: string,
  ): Promise<Instance | null> {
    const row = await this.prisma.instance.findUnique({
      where: { owner_idempotency_key: { ownerUserId, idempotencyKey } },
    });
    return row ? toInstance(row) : null;
  }

  async findInstanceBySiteName(siteName: string): Promise<Instance | null> {
    const row = await this.prisma.instance.findUnique({ where: { siteName } });
    return row ? toInstance(row) : null;
  }

  async findInstanceByHostname(hostname: string): Promise<Instance | null> {
    const row = await this.prisma.instance.findUnique({ where: { hostname } });
    return row ? toInstance(row) : null;
  }

  async findInstanceByCustomDomain(domain: string): Promise<Instance | null> {
    const row = await this.prisma.instance.findUnique({ where: { customDomain: domain } });
    return row ? toInstance(row) : null;
  }

  async findInstanceCredentials(instanceId: string): Promise<EncryptedInstanceCredentials | null> {
    const row = await this.prisma.instance.findUnique({
      where: { id: instanceId },
      select: {
        adminPasswordCiphertext: true,
        pendingAdminPasswordCiphertext: true,
      },
    });
    return row ?? null;
  }

  async queueInstanceCredentialChange(
    instanceId: string,
    passwordCiphertext: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      if (!instance || instance.status !== 'ready') {
        throw new ValidationError('Only ready instances can change login credentials');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);

      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const now = new Date();
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'credentials',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: now,
              lockedAt: null,
              cleanupBeforeRun: false,
              lastError: null,
              siteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'credentials', maxAttempts },
          });
      await tx.instance.update({
        where: { id: instanceId },
        data: { pendingAdminPasswordCiphertext: passwordCiphertext },
      });
      return toJob(job);
    });
  }

  async listInstancesByOwner(ownerUserId: string): Promise<Instance[]> {
    const rows = await this.prisma.instance.findMany({
      where: { ownerUserId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toInstance);
  }

  async listAllInstances(): Promise<Instance[]> {
    const rows = await this.prisma.instance.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(toInstance);
  }

  async updateInstance(
    id: string,
    patch: Partial<{
      companyName: string;
      status: InstanceStatus;
      errorMessage: string | null;
      customDomain: string | null;
      customDomainVerificationToken: string | null;
      customDomainStatus: CustomDomainStatus | null;
      customDomainCreatedAt: Date | null;
      customDomainVerifiedAt: Date | null;
      customDomainError: string | null;
    }>,
  ): Promise<Instance> {
    try {
      const row = await this.prisma.instance.update({ where: { id }, data: patch });
      return toInstance(row);
    } catch (err) {
      if (isUniqueViolation(err) && patch.customDomain) {
        throw new DuplicateError('custom_domain', patch.customDomain);
      }
      throw err;
    }
  }

  async queueCustomDomainJob(
    instanceId: string,
    patch: Partial<Pick<Instance, 'customDomainStatus' | 'customDomainVerifiedAt' | 'customDomainError'>>,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      if (!instance || instance.status !== 'ready') {
        throw new ValidationError('Custom domains can only be changed on a ready instance');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const now = new Date();
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'domain',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: now,
              lockedAt: null,
              cleanupBeforeRun: false,
              lastError: null,
              siteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'domain', maxAttempts },
          });
      await tx.instance.update({ where: { id: instanceId }, data: patch });
      return toJob(job);
    });
  }

  async completeCustomDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (completed.count === 0) return false;
      await tx.instance.update({
        where: { id: instanceId },
        data: removing
          ? {
              customDomain: null,
              customDomainVerificationToken: null,
              customDomainStatus: null,
              customDomainCreatedAt: null,
              customDomainVerifiedAt: null,
              customDomainError: null,
            }
          : { customDomainStatus: 'active', customDomainError: null },
      });
      return true;
    });
  }

  async recordCustomDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt,
          lastError: error,
        },
      });
      if (failed.count === 0) return false;
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      if (instance) {
        await tx.instance.update({
          where: { id: instanceId },
          data: {
            customDomainStatus: exhausted && instance.customDomainStatus !== 'removing'
              ? 'failed'
              : instance.customDomainStatus,
            customDomainError: error,
          },
        });
      }
      return true;
    });
  }

  async createWebsite(
    input: Pick<Website, 'instanceId' | 'siteName' | 'hostname' | 'slug' | 'templateId' | 'title' | 'pages'>,
    maxAttempts: number,
  ): Promise<Website> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const website = await tx.website.create({
          data: {
            ...input,
            pages: input.pages as Prisma.InputJsonValue,
          },
        });
        await tx.provisioningJob.create({
          data: { instanceId: input.instanceId, type: 'website-provision', maxAttempts },
        });
        return website;
      });
      return toWebsite(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        const target = (err as { meta?: { target?: string[] } }).meta?.target ?? [];
        throw new DuplicateError(
          target.some((field) => field.includes('slug')) ? 'website_slug' : 'website_instance',
          target.some((field) => field.includes('slug')) ? input.slug : input.instanceId,
        );
      }
      throw err;
    }
  }

  async queueWebsiteProvisioningJob(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const website = await tx.website.findUnique({ where: { instanceId } });
      if (!website || !['failed', 'queued'].includes(website.siteStatus)) {
        throw new ValidationError('This website cannot be provisioned in its current state');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'website-provision',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: new Date(),
              lockedAt: null,
              cleanupBeforeRun: website.siteStatus === 'failed',
              lastError: null,
              siteBackupId: null,
              rollbackSiteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'website-provision', maxAttempts },
          });
      await tx.website.update({
        where: { id: website.id },
        data: { siteStatus: 'provisioning', siteError: null, version: { increment: 1 } },
      });
      return toJob(job);
    });
  }

  async completeWebsiteProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const website = await tx.website.findUnique({ where: { instanceId } });
      if (!website) return false;
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-provision',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (!completed.count) return false;
      await tx.website.update({
        where: { id: website.id },
        data: { siteStatus: 'ready', siteError: null, version: { increment: 1 } },
      });
      return true;
    });
  }

  async recordWebsiteProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-provision',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (!failed.count) return false;
      await tx.website.updateMany({
        where: { instanceId },
        data: {
          siteStatus: exhausted ? 'failed' : 'provisioning',
          siteError: error,
          version: { increment: 1 },
        },
      });
      return true;
    });
  }

  async findWebsiteById(id: string): Promise<Website | null> {
    const row = await this.prisma.website.findUnique({ where: { id } });
    return row ? toWebsite(row) : null;
  }

  async findWebsiteByInstanceId(instanceId: string): Promise<Website | null> {
    const row = await this.prisma.website.findUnique({ where: { instanceId } });
    return row ? toWebsite(row) : null;
  }

  async findWebsiteBySlug(slug: string): Promise<Website | null> {
    const row = await this.prisma.website.findUnique({ where: { slug } });
    return row ? toWebsite(row) : null;
  }

  async findWebsiteByCustomDomain(domain: string): Promise<Website | null> {
    const row = await this.prisma.website.findUnique({ where: { customDomain: domain } });
    return row ? toWebsite(row) : null;
  }

  async listWebsiteDomainAliases(websiteId: string): Promise<WebsiteDomainAlias[]> {
    const rows = await this.prisma.websiteDomainAlias.findMany({
      where: { websiteId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toWebsiteDomainAlias);
  }

  async findWebsiteDomainAliasByDomain(domain: string): Promise<WebsiteDomainAlias | null> {
    const row = await this.prisma.websiteDomainAlias.findUnique({ where: { domain } });
    return row ? toWebsiteDomainAlias(row) : null;
  }

  async findWebsiteDomainAliasForOperation(instanceId: string): Promise<WebsiteDomainAlias | null> {
    const row = await this.prisma.websiteDomainAlias.findFirst({
      where: {
        website: { instanceId },
        status: { in: ['configuring', 'removing'] },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return row ? toWebsiteDomainAlias(row) : null;
  }

  async createWebsiteDomainAlias(
    websiteId: string,
    domain: string,
    verificationToken: string,
    expectedVersion: number,
  ): Promise<WebsiteDomainAlias> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const website = await tx.website.findUnique({ where: { id: websiteId } });
        if (!website) throw new ValidationError('Website not found');
        if (website.version !== expectedVersion) {
          throw new ValidationError('This website changed in another session. Reload and try again.');
        }
        const pages = websiteSchema.shape.pages.parse(website.pages);
        const aliasCount = await tx.websiteDomainAlias.count({ where: { websiteId } });
        if (
          website.status !== 'published' ||
          !website.customDomain ||
          !pages.some((page) => page.slug === 'home' && page.status === 'published')
        ) {
          throw new ValidationError('A website domain alias requires a primary domain and a published homepage');
        }
        if (aliasCount >= 20) throw new ValidationError('A website can have up to 20 domain aliases');
        const [instanceHost, instanceDomain, websitePrimary, otherAlias] = await Promise.all([
          tx.instance.findUnique({ where: { hostname: domain }, select: { id: true } }),
          tx.instance.findUnique({ where: { customDomain: domain }, select: { id: true } }),
          tx.website.findUnique({ where: { customDomain: domain }, select: { id: true } }),
          tx.websiteDomainAlias.findUnique({ where: { domain }, select: { id: true } }),
        ]);
        if (website.customDomain === domain || instanceHost || instanceDomain || websitePrimary || otherAlias) {
          throw new DuplicateError('custom_domain', domain);
        }
        const changed = await tx.website.updateMany({
          where: { id: websiteId, version: expectedVersion },
          data: { version: { increment: 1 } },
        });
        if (!changed.count) {
          throw new ValidationError('This website changed in another session. Reload and try again.');
        }
        return toWebsiteDomainAlias(await tx.websiteDomainAlias.create({
          data: { websiteId, domain, verificationToken },
        }));
      });
    } catch (err) {
      if (err instanceof ValidationError || err instanceof DuplicateError) throw err;
      if (isUniqueViolation(err)) throw new DuplicateError('custom_domain', domain);
      throw err;
    }
  }

  async deleteWebsiteDomainAlias(id: string, expectedVersion: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const alias = await tx.websiteDomainAlias.findUnique({ where: { id } });
      if (!alias) throw new ValidationError('Website domain not found');
      const changed = await tx.website.updateMany({
        where: { id: alias.websiteId, version: expectedVersion },
        data: { version: { increment: 1 } },
      });
      if (!changed.count) {
        throw new ValidationError('This website changed in another session. Reload and try again.');
      }
      await tx.websiteDomainAlias.delete({ where: { id } });
    });
  }

  async queueWebsiteDomainAliasJob(
    instanceId: string,
    aliasId: string,
    status: 'configuring' | 'removing',
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      const website = await tx.website.findUnique({ where: { instanceId } });
      const alias = await tx.websiteDomainAlias.findUnique({ where: { id: aliasId } });
      const pages = website ? websiteSchema.shape.pages.parse(website.pages) : [];
      if (
        !instance ||
        instance.status !== 'ready' ||
        !website ||
        website.siteStatus !== 'ready' ||
        website.status !== 'published' ||
        !website.customDomain ||
        website.customDomainStatus !== 'active' ||
        !pages.some((page) => page.slug === 'home' && page.status === 'published') ||
        !alias ||
        alias.websiteId !== website.id
      ) {
        throw new ValidationError('A website domain alias requires an active primary domain and a published homepage');
      }
      if (website.version !== expectedVersion) {
        throw new ValidationError('This website changed in another session. Reload and try again.');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'website-domain',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: new Date(),
              lockedAt: null,
              cleanupBeforeRun: false,
              lastError: null,
              siteBackupId: null,
              rollbackSiteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'website-domain', maxAttempts },
          });
      await tx.websiteDomainAlias.update({
        where: { id: aliasId },
        data: { status, error: null },
      });
      await tx.website.update({
        where: { id: website.id },
        data: { version: { increment: 1 } },
      });
      return toJob(job);
    });
  }

  async completeWebsiteDomainAliasJob(
    jobId: string,
    instanceId: string,
    aliasId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const alias = await tx.websiteDomainAlias.findUnique({ where: { id: aliasId } });
      const website = alias ? await tx.website.findUnique({ where: { id: alias.websiteId } }) : null;
      if (!alias || !website || website.instanceId !== instanceId) return false;
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (!completed.count) return false;
      if (removing) {
        await tx.websiteDomainAlias.delete({ where: { id: aliasId } });
      } else {
        await tx.websiteDomainAlias.update({
          where: { id: aliasId },
          data: { status: 'active', verifiedAt: alias.verifiedAt ?? new Date(), error: null },
        });
      }
      await tx.website.update({
        where: { id: website.id },
        data: { version: { increment: 1 } },
      });
      return true;
    });
  }

  async recordWebsiteDomainAliasFailure(
    jobId: string,
    instanceId: string,
    aliasId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const alias = await tx.websiteDomainAlias.findUnique({ where: { id: aliasId } });
      const website = alias ? await tx.website.findUnique({ where: { id: alias.websiteId } }) : null;
      if (!alias || !website || website.instanceId !== instanceId) return false;
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (!failed.count) return false;
      if (exhausted) {
        await tx.websiteDomainAlias.update({
          where: { id: aliasId },
          data: { status: 'failed', error },
        });
        await tx.website.update({
          where: { id: website.id },
          data: { version: { increment: 1 } },
        });
      }
      return true;
    });
  }

  async listWebsites(): Promise<Website[]> {
    const rows = await this.prisma.website.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(toWebsite);
  }

  async updateWebsite(
    id: string,
    patch: WebsitePatch,
    expectedVersion?: number,
  ): Promise<Website> {
    if (patch.customDomain) {
      const alias = await this.prisma.websiteDomainAlias.findUnique({
        where: { domain: patch.customDomain },
        select: { id: true },
      });
      if (alias) throw new DuplicateError('custom_domain', patch.customDomain);
    }
    const data: Prisma.WebsiteUpdateInput = {
      ...patch,
      ...(patch.pages ? { pages: patch.pages as Prisma.InputJsonValue } : {}),
      version: { increment: 1 },
    };
    try {
      if (expectedVersion !== undefined) {
        const result = await this.prisma.website.updateMany({
          where: { id, version: expectedVersion },
          data,
        });
        if (result.count === 0) {
          throw new ValidationError('This website changed in another session. Reload and try again.');
        }
        const row = await this.prisma.website.findUnique({ where: { id } });
        if (!row) throw new Error(`Website not found: ${id}`);
        return toWebsite(row);
      }
      return toWebsite(await this.prisma.website.update({ where: { id }, data }));
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      if (isUniqueViolation(err) && patch.customDomain) {
        throw new DuplicateError('custom_domain', patch.customDomain);
      }
      throw err;
    }
  }

  async queueWebsitePublishJob(
    instanceId: string,
    patch: WebsitePatch,
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<Website> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      const website = await tx.website.findUnique({ where: { instanceId } });
      if (!instance || instance.status !== 'ready' || !website || website.siteStatus !== 'ready') {
        throw new ValidationError('The linked website site must be ready before publishing');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const data: Prisma.WebsiteUpdateInput = {
        ...patch,
        ...(patch.pages ? { pages: patch.pages as Prisma.InputJsonValue } : {}),
        siteStatus: 'publishing',
        siteError: null,
        version: { increment: 1 },
      };
      const changed = await tx.website.updateMany({
        where: { id: website.id, version: expectedVersion },
        data,
      });
      if (!changed.count) {
        throw new ValidationError('This website changed in another session. Reload and try again.');
      }
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (latest) {
        await tx.provisioningJob.update({
          where: { id: latest.id },
          data: {
            type: 'website-publish',
            status: 'queued',
            attempts: 0,
            maxAttempts,
            nextRunAt: new Date(),
            lockedAt: null,
            cleanupBeforeRun: false,
            lastError: null,
            siteBackupId: null,
            rollbackSiteBackupId: null,
          },
        });
      } else {
        await tx.provisioningJob.create({
          data: { instanceId, type: 'website-publish', maxAttempts },
        });
      }
      const updated = await tx.website.findUnique({ where: { id: website.id } });
      if (!updated) throw new Error(`Website not found: ${website.id}`);
      return toWebsite(updated);
    });
  }

  async completeWebsitePublishJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const website = await tx.website.findUnique({ where: { instanceId } });
      if (!website) return false;
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-publish',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (!completed.count) return false;
      await tx.website.update({
        where: { id: website.id },
        data: { siteStatus: 'ready', siteError: null, version: { increment: 1 } },
      });
      return true;
    });
  }

  async recordWebsitePublishFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-publish',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (!failed.count) return false;
      await tx.website.updateMany({
        where: { instanceId },
        data: {
          siteStatus: exhausted ? 'ready' : 'publishing',
          siteError: error,
          version: { increment: 1 },
        },
      });
      return true;
    });
  }

  async queueWebsiteDomainJob(
    instanceId: string,
    patch: WebsitePatch,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      const website = await tx.website.findUnique({ where: { instanceId } });
      const pages = website ? websiteSchema.shape.pages.parse(website.pages) : [];
      if (
        !instance ||
        instance.status !== 'ready' ||
        !website ||
        website.siteStatus !== 'ready' ||
        website.status !== 'published' ||
        !pages.some((page) => page.slug === 'home' && page.status === 'published')
      ) {
        throw new ValidationError('A website domain requires a ready site with a published homepage');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'website-domain',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: new Date(),
              lockedAt: null,
              cleanupBeforeRun: false,
              lastError: null,
              siteBackupId: null,
              rollbackSiteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'website-domain', maxAttempts },
          });
      await tx.website.update({
        where: { id: website.id },
        data: { ...patch, version: { increment: 1 } },
      });
      return toJob(job);
    });
  }

  async completeWebsiteDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const website = await tx.website.findUnique({ where: { instanceId } });
      if (!website) return false;
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (completed.count === 0) return false;
      await tx.website.update({
        where: { id: website.id },
        data: removing
          ? {
              customDomain: null,
              customDomainVerificationToken: null,
              customDomainStatus: null,
              customDomainCreatedAt: null,
              customDomainVerifiedAt: null,
              customDomainError: null,
              version: { increment: 1 },
            }
          : { customDomainStatus: 'active', customDomainError: null, version: { increment: 1 } },
      });
      return true;
    });
  }

  async recordWebsiteDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'website-domain',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (failed.count === 0) return false;
      if (exhausted) {
        await tx.website.updateMany({
          where: { instanceId },
          data: { customDomainStatus: 'failed', customDomainError: error, version: { increment: 1 } },
        });
      }
      return true;
    });
  }

  async queueInstanceDeletion(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      if (!instance) throw new Error(`Instance not found: ${instanceId}`);
      const active = await tx.provisioningJob.findFirst({
        where: {
          instanceId,
          status: { in: ['queued', 'running'] },
        },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instanceId);
      const latest = await tx.provisioningJob.findFirst({
        where: { instanceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const now = new Date();
      const job = latest
        ? await tx.provisioningJob.update({
            where: { id: latest.id },
            data: {
              type: 'delete',
              status: 'queued',
              attempts: 0,
              maxAttempts,
              nextRunAt: now,
              lockedAt: null,
              cleanupBeforeRun: false,
              lastError: null,
              siteBackupId: null,
            },
          })
        : await tx.provisioningJob.create({
            data: { instanceId, type: 'delete', maxAttempts },
          });
      await tx.instance.update({
        where: { id: instanceId },
        data: { status: 'deleting', errorMessage: null },
      });
      return toJob(job);
    });
  }

  async stopProvisioning(instanceId: string, error: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const instance = await tx.instance.findUnique({ where: { id: instanceId } });
      if (!instance || !['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status)) {
        return false;
      }
      const latestJob = await tx.provisioningJob.findFirst({
        where: { instanceId, type: 'provision' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!latestJob || !['queued', 'running'].includes(latestJob.status)) return false;
      const stopped = await tx.provisioningJob.updateMany({
        where: {
          id: latestJob.id,
          type: 'provision',
          status: { in: ['queued', 'running'] },
        },
        data: {
          status: 'failed',
          lockedAt: null,
          cleanupBeforeRun: true,
          lastError: error,
        },
      });
      if (stopped.count === 0) return false;
      await tx.instance.updateMany({
        where: {
          id: instanceId,
          status: { in: ['queued', 'provisioning', 'installing', 'configuring'] },
        },
        data: { status: 'failed', errorMessage: error },
      });
      return true;
    });
  }

  async deleteInstance(id: string): Promise<void> {
    await this.prisma.instance.delete({ where: { id } });
  }

  async queueSiteBackup(
    instance: Instance,
    actorUserId: string,
    maxAttempts: number,
  ): Promise<SiteBackup> {
    return this.prisma.$transaction(async (tx) => {
      const active = await tx.provisioningJob.findFirst({
        where: {
          instanceId: instance.id,
          status: { in: ['queued', 'running'] },
        },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instance.id);
      const backup = await tx.siteBackup.create({
        data: {
          siteName: instance.siteName,
          hostname: instance.hostname,
          createdByUserId: actorUserId,
        },
      });
      await tx.provisioningJob.create({
        data: {
          instanceId: instance.id,
          type: 'backup',
          siteBackupId: backup.id,
          maxAttempts,
        },
      });
      return toSiteBackup(backup);
    });
  }

  async queueSiteRestore(
    instance: Instance,
    sourceBackupId: string,
    actorUserId: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.instance.findUnique({
        where: { id: instance.id },
        select: { status: true },
      });
      if (!current || current.status !== 'ready') {
        throw new ValidationError('Only a ready workspace can be restored');
      }
      const source = await tx.siteBackup.findUnique({ where: { id: sourceBackupId } });
      if (!source || source.status !== 'completed' || source.siteName !== instance.siteName) {
        throw new ValidationError('The selected backup is not available for this workspace');
      }
      const active = await tx.provisioningJob.findFirst({
        where: { instanceId: instance.id, status: { in: ['queued', 'running'] } },
      });
      if (active) throw new DuplicateError('active_job_for_instance', instance.id);

      const rollback = await tx.siteBackup.create({
        data: {
          siteName: instance.siteName,
          hostname: instance.hostname,
          createdByUserId: actorUserId,
        },
      });
      const job = await tx.provisioningJob.create({
        data: {
          instanceId: instance.id,
          type: 'restore',
          siteBackupId: source.id,
          rollbackSiteBackupId: rollback.id,
          maxAttempts,
        },
      });
      await tx.instance.update({
        where: { id: instance.id },
        data: { status: 'restoring', errorMessage: null },
      });
      return toJob(job);
    });
  }

  async createSiteBackupRecord(
    siteName: string,
    hostname: string,
    actorUserId: string | null,
  ): Promise<SiteBackup> {
    const backup = await this.prisma.siteBackup.create({
      data: { siteName, hostname, createdByUserId: actorUserId },
    });
    return toSiteBackup(backup);
  }

  async updateSiteBackup(
    id: string,
    patch: Partial<{
      status: SiteBackup['status'];
      parts: SiteBackupPart[];
      errorMessage: string | null;
      completedAt: Date | null;
    }>,
  ): Promise<SiteBackup> {
    const { parts, ...fields } = patch;
    const jsonParts: Prisma.InputJsonValue[] | undefined = parts?.map((part) => ({
      kind: part.kind,
      relativePath: part.relativePath,
      sizeBytes: part.sizeBytes,
      ...(part.s3ObjectKey ? { s3ObjectKey: part.s3ObjectKey } : {}),
    }));
    const backup = await this.prisma.siteBackup.update({
      where: { id },
      data: { ...fields, ...(jsonParts ? { parts: jsonParts } : {}) },
    });
    return toSiteBackup(backup);
  }

  async findSiteBackup(id: string): Promise<SiteBackup | null> {
    const backup = await this.prisma.siteBackup.findUnique({ where: { id } });
    return backup ? toSiteBackup(backup) : null;
  }

  async listSiteBackups(siteName: string): Promise<SiteBackup[]> {
    const backups = await this.prisma.siteBackup.findMany({
      where: { siteName },
      orderBy: { createdAt: 'desc' },
    });
    return backups.map(toSiteBackup);
  }

  async listAllSiteBackups(): Promise<SiteBackup[]> {
    const backups = await this.prisma.siteBackup.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return backups.map(toSiteBackup);
  }

  async listSiteBackupsByOwner(ownerUserId: string): Promise<SiteBackup[]> {
    const backups = await this.prisma.siteBackup.findMany({
      where: { createdByUserId: ownerUserId },
      orderBy: { createdAt: 'desc' },
    });
    return backups.map(toSiteBackup);
  }

  async getSiteBackupSettings(): Promise<SiteBackupSettings> {
    const settings = await this.prisma.siteBackupSettings.findUnique({ where: { id: 1 } });
    return settings ? toSiteBackupSettings(settings) : {
      automaticEnabled: false,
      intervalHours: 24,
      nextRunAt: null,
      s3Endpoint: null,
      s3Bucket: null,
      s3Region: null,
      s3CredentialsConfigured: false,
      updatedAt: new Date(0),
    };
  }

  async updateSiteBackupSettings(
    settings: Pick<
      SiteBackupSettings,
      'automaticEnabled' | 'intervalHours' | 's3Endpoint' | 's3Bucket' | 's3Region'
    >,
    now: Date,
    credentials?: EncryptedSiteBackupCredentials | null,
  ): Promise<SiteBackupSettings> {
    const nextRunAt = settings.automaticEnabled
      ? new Date(now.getTime() + settings.intervalHours * 60 * 60 * 1000)
      : null;
    const result = await this.prisma.siteBackupSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        ...settings,
        nextRunAt,
        ...(credentials
          ? {
              s3AccessKeyCiphertext: credentials.accessKeyCiphertext,
              s3SecretKeyCiphertext: credentials.secretKeyCiphertext,
            }
          : {}),
      },
      update: {
        ...settings,
        nextRunAt,
        ...(credentials === null
          ? { s3AccessKeyCiphertext: null, s3SecretKeyCiphertext: null }
          : credentials
            ? {
                s3AccessKeyCiphertext: credentials.accessKeyCiphertext,
                s3SecretKeyCiphertext: credentials.secretKeyCiphertext,
              }
            : {}),
      },
    });
    return toSiteBackupSettings(result);
  }

  async getSiteBackupCredentials(): Promise<EncryptedSiteBackupCredentials | null> {
    const row = await this.prisma.siteBackupSettings.findUnique({
      where: { id: 1 },
      select: { s3AccessKeyCiphertext: true, s3SecretKeyCiphertext: true },
    });
    if (!row?.s3AccessKeyCiphertext || !row.s3SecretKeyCiphertext) return null;
    return {
      accessKeyCiphertext: row.s3AccessKeyCiphertext,
      secretKeyCiphertext: row.s3SecretKeyCiphertext,
    };
  }

  async queueScheduledSiteBackups(now: Date, maxAttempts: number): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const settings = await tx.siteBackupSettings.findUnique({ where: { id: 1 } });
      if (!settings?.automaticEnabled || !settings.nextRunAt || settings.nextRunAt > now) {
        return 0;
      }
      const claimed = await tx.siteBackupSettings.updateMany({
        where: {
          id: 1,
          automaticEnabled: true,
          nextRunAt: { lte: now },
        },
        data: {
          nextRunAt: new Date(now.getTime() + settings.intervalHours * 60 * 60 * 1000),
        },
      });
      if (claimed.count === 0) return 0;

      const instances = await tx.instance.findMany({ where: { status: 'ready' } });
      let queued = 0;
      for (const instance of instances) {
        const active = await tx.provisioningJob.findFirst({
          where: {
            instanceId: instance.id,
            status: { in: ['queued', 'running'] },
          },
        });
        if (active) continue;
        const backup = await tx.siteBackup.create({
          data: {
            siteName: instance.siteName,
            hostname: instance.hostname,
            createdByUserId: instance.ownerUserId,
          },
        });
        await tx.provisioningJob.create({
          data: {
            instanceId: instance.id,
            type: 'backup',
            siteBackupId: backup.id,
            maxAttempts,
          },
        });
        queued += 1;
      }
      return queued;
    });
  }

  async importInstance(input: ImportInstanceInput): Promise<Instance> {
    const row = await this.prisma.instance.upsert({
      where: { siteName: input.siteName },
      create: {
        ownerUserId: input.ownerUserId,
        companyName: input.companyName,
        siteName: input.siteName,
        hostname: input.hostname,
        customDomain: input.customDomain ?? null,
        customDomainStatus: input.customDomain ? 'pending' : null,
        customDomainVerificationToken: input.customDomainVerificationToken ?? null,
        customDomainCreatedAt: input.customDomain ? new Date() : null,
        customDomainVerifiedAt: null,
        customDomainError: null,
        status: input.status,
        errorMessage: input.errorMessage,
        adminPasswordCiphertext: input.adminPasswordCiphertext ?? null,
      },
      update: {
        ownerUserId: input.ownerUserId,
        companyName: input.companyName,
        hostname: input.hostname,
        customDomain: input.customDomain ?? null,
        customDomainStatus: input.customDomain ? 'pending' : null,
        customDomainVerificationToken: input.customDomainVerificationToken ?? null,
        customDomainCreatedAt: input.customDomain ? new Date() : null,
        customDomainVerifiedAt: null,
        customDomainError: null,
        status: input.status,
        errorMessage: input.errorMessage,
        ...(input.adminPasswordCiphertext === undefined
          ? {}
          : {
              adminPasswordCiphertext: input.adminPasswordCiphertext,
              pendingAdminPasswordCiphertext: null,
            }),
      },
    });
    return toInstance(row);
  }

  async createJob(input: CreateJobInput): Promise<ProvisioningJob> {
    const row = await this.prisma.provisioningJob.create({
      data: {
        instanceId: input.instanceId,
        maxAttempts: input.maxAttempts,
        type: input.type ?? 'provision',
        siteBackupId: input.siteBackupId ?? null,
        rollbackSiteBackupId: input.rollbackSiteBackupId ?? null,
      },
    });
    return toJob(row);
  }

  async claimNextJob(now: Date): Promise<ProvisioningJob | null> {
    // Atomically claim one due job. FOR UPDATE SKIP LOCKED lets multiple
    // workers run safely without blocking or double-processing.
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM provisioning_jobs
        WHERE status = 'queued' AND next_run_at <= ${now}
        ORDER BY next_run_at ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `;
      const picked = rows[0];
      if (!picked) return null;
      const row = await tx.provisioningJob.update({
        where: { id: picked.id },
        data: {
          status: 'running',
          attempts: { increment: 1 },
          lockedAt: now,
          updatedAt: now,
        },
      });
      return toJob(row);
    });
  }

  async recoverStaleJobs(now: Date, lockTimeoutMs: number): Promise<number> {
    const cutoff = new Date(now.getTime() - lockTimeoutMs);
    const stale = await this.prisma.provisioningJob.findMany({
      where: { status: 'running', lockedAt: { lt: cutoff } },
    });
    let recovered = 0;
    for (const job of stale) {
      const exhausted = job.attempts >= job.maxAttempts;
      const message = exhausted
        ? 'Provisioning timed out and exceeded the retry limit'
        : 'Provisioning timed out; retrying';
      const updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.provisioningJob.updateMany({
          where: { id: job.id, status: 'running', lockedAt: { lt: cutoff } },
          data: {
            status: exhausted ? 'failed' : 'queued',
            lockedAt: null,
            nextRunAt: exhausted ? job.nextRunAt : now,
            cleanupBeforeRun: job.type === 'provision',
            lastError: message,
          },
        });
        if (changed.count === 0) return false;
        if (job.type === 'provision') {
          await tx.instance.updateMany({
            where: {
              id: job.instanceId,
              status: { in: ['queued', 'provisioning', 'installing', 'configuring'] },
            },
            data: {
              status: exhausted ? 'failed' : 'queued',
              errorMessage: message,
            },
          });
        } else if (job.type === 'credentials' && exhausted) {
          await tx.instance.updateMany({
            where: { id: job.instanceId },
            data: { pendingAdminPasswordCiphertext: null },
          });
        } else if (job.type === 'domain' && exhausted) {
          const instance = await tx.instance.findUnique({ where: { id: job.instanceId } });
          if (instance) {
            await tx.instance.update({
              where: { id: instance.id },
              data: {
                customDomainStatus: instance.customDomainStatus === 'removing' ? 'removing' : 'failed',
                customDomainError: message,
              },
            });
          }
        } else if (job.type === 'restore' && exhausted) {
          await tx.instance.updateMany({
            where: { id: job.instanceId, status: 'restoring' },
            data: {
              status: 'failed',
              errorMessage: message,
            },
          });
        }
        return true;
      });
      if (updated) recovered += 1;
    }
    return recovered;
  }

  async completeProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'provision',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: 'succeeded',
          lockedAt: null,
          cleanupBeforeRun: false,
          lastError: null,
        },
      });
      if (completed.count === 0) return false;
      await tx.instance.update({
        where: { id: instanceId },
        data: { status: 'ready', errorMessage: null },
      });
      return true;
    });
  }

  async completeInstanceCredentialChange(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'credentials',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (completed.count === 0) return false;
      const credentials = await tx.instance.findUnique({
        where: { id: instanceId },
        select: { pendingAdminPasswordCiphertext: true },
      });
      if (!credentials?.pendingAdminPasswordCiphertext) {
        throw new Error('Pending instance credential was not found');
      }
      await tx.instance.update({
        where: { id: instanceId },
        data: {
          adminPasswordCiphertext: credentials.pendingAdminPasswordCiphertext,
          pendingAdminPasswordCiphertext: null,
        },
      });
      return true;
    });
  }

  async completeSiteRestoreJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const completed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'restore',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: { status: 'succeeded', lockedAt: null, lastError: null },
      });
      if (completed.count === 0) return false;
      await tx.instance.update({
        where: { id: instanceId },
        data: { status: 'ready', errorMessage: null },
      });
      return true;
    });
  }

  async recordSiteRestoreFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
    rollbackSucceeded: boolean,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'restore',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (updated.count === 0) return false;
      await tx.instance.update({
        where: { id: instanceId },
        data: {
          status: exhausted ? (rollbackSucceeded ? 'ready' : 'failed') : 'restoring',
          errorMessage: exhausted && rollbackSucceeded
            ? `Restore failed; workspace data is intact: ${error}`
            : error,
        },
      });
      return true;
    });
  }

  async recordInstanceCredentialChangeFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'credentials',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          lastError: error,
        },
      });
      if (updated.count === 0) return false;
      if (exhausted) {
        await tx.instance.update({
          where: { id: instanceId },
          data: { pendingAdminPasswordCiphertext: null },
        });
      }
      return true;
    });
  }

  async recordProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const failed = await tx.provisioningJob.updateMany({
        where: {
          id: jobId,
          instanceId,
          type: 'provision',
          status: 'running',
          attempts: claim.attempts,
          lockedAt: claim.lockedAt,
        },
        data: {
          status: exhausted ? 'failed' : 'queued',
          lockedAt: null,
          nextRunAt: exhausted ? undefined : nextRunAt,
          cleanupBeforeRun: true,
          lastError: error,
        },
      });
      if (failed.count === 0) return false;
      await tx.instance.update({
        where: { id: instanceId },
        data: {
          status: exhausted ? 'failed' : 'queued',
          errorMessage: error,
        },
      });
      return true;
    });
  }

  async completeJob(id: string): Promise<ProvisioningJob> {
    const row = await this.prisma.provisioningJob.update({
      where: { id },
      data: { status: 'succeeded', lockedAt: null, lastError: null },
    });
    return toJob(row);
  }

  async rescheduleJob(id: string, nextRunAt: Date, error: string | null): Promise<ProvisioningJob> {
    const row = await this.prisma.provisioningJob.update({
      where: { id },
      data: { status: 'queued', lockedAt: null, nextRunAt, lastError: error },
    });
    return toJob(row);
  }

  async failJob(id: string, error: string): Promise<ProvisioningJob> {
    const row = await this.prisma.provisioningJob.update({
      where: { id },
      data: { status: 'failed', lockedAt: null, lastError: error },
    });
    return toJob(row);
  }

  async findJobById(id: string): Promise<ProvisioningJob | null> {
    const row = await this.prisma.provisioningJob.findUnique({ where: { id } });
    return row ? toJob(row) : null;
  }

  async findLatestJobForInstance(instanceId: string): Promise<ProvisioningJob | null> {
    const row = await this.prisma.provisioningJob.findFirst({
      where: { instanceId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toJob(row) : null;
  }

  async listAllJobs(): Promise<ProvisioningJob[]> {
    const rows = await this.prisma.provisioningJob.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(toJob);
  }

  async resetJobForRetry(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    const latest = await this.findLatestJobForInstance(instanceId);
    const now = new Date();
    if (!latest) return this.createJob({ instanceId, maxAttempts });
    const row = await this.prisma.provisioningJob.update({
      where: { id: latest.id },
      data: {
        status: 'queued',
        type: 'provision',
        attempts: 0,
        maxAttempts,
        nextRunAt: now,
        lockedAt: null,
        cleanupBeforeRun: true,
        lastError: null,
        siteBackupId: null,
      },
    });
    return toJob(row);
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    accessToken: string | null;
    refreshToken: string | null;
    expiresAt: Date;
  }): Promise<Session> {
    const row = await this.prisma.session.create({ data: input });
    return toSession(row);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<Session | null> {
    const row = await this.prisma.session.findUnique({ where: { tokenHash } });
    return row ? toSession(row) : null;
  }

  async updateSessionTokens(
    id: string,
    tokens: { accessToken: string | null; refreshToken: string | null; expiresAt: Date },
  ): Promise<void> {
    await this.prisma.session.update({ where: { id }, data: tokens });
  }

  async deleteSession(id: string): Promise<void> {
    await this.prisma.session.delete({ where: { id } }).catch(() => undefined);
  }

  async deleteSessionsByUser(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId } });
  }

  async deleteExpiredSessions(now: Date): Promise<number> {
    const res = await this.prisma.session.deleteMany({ where: { expiresAt: { lte: now } } });
    return res.count;
  }

  async createOAuthTransaction(tx: OAuthTransaction): Promise<void> {
    await this.prisma.oAuthTransaction.create({ data: tx });
  }

  async consumeOAuthTransaction(state: string, now: Date): Promise<OAuthTransaction | null> {
    const row = await this.prisma.oAuthTransaction.findUnique({ where: { state } });
    if (!row) return null;
    await this.prisma.oAuthTransaction.delete({ where: { state } }).catch(() => undefined);
    if (row.expiresAt.getTime() <= now.getTime()) return null;
    return row;
  }

  async deleteExpiredOAuthTransactions(now: Date): Promise<number> {
    const res = await this.prisma.oAuthTransaction.deleteMany({ where: { expiresAt: { lte: now } } });
    return res.count;
  }

  async recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorUserId: entry.actorUserId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        metadata: (entry.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async listAudit(limit: number): Promise<AuditLogEntry[]> {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      actorUserId: r.actorUserId,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      metadata: (r.metadata as Record<string, unknown> | null) ?? null,
      createdAt: r.createdAt,
    }));
  }

  async createBackup(input: {
    label: string | null;
    createdByUserId: string | null;
    schemaVersion: number;
    counts: Record<string, number>;
    payload: PlatformSnapshot;
  }): Promise<BackupSnapshotMeta> {
    const row = await this.prisma.backupSnapshot.create({
      data: {
        label: input.label,
        createdByUserId: input.createdByUserId,
        schemaVersion: input.schemaVersion,
        counts: input.counts as Prisma.InputJsonValue,
        payload: input.payload as unknown as Prisma.InputJsonValue,
      },
    });
    return toBackupMeta(row);
  }

  async listBackups(): Promise<BackupSnapshotMeta[]> {
    const rows = await this.prisma.backupSnapshot.findMany({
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
    return rows.map(toBackupMeta);
  }

  async findBackupById(id: string): Promise<BackupSnapshot | null> {
    const row = await this.prisma.backupSnapshot.findUnique({ where: { id } });
    if (!row) return null;
    return {
      ...toBackupMeta(row),
      payload: row.payload as unknown as PlatformSnapshot,
    };
  }

  async deleteBackup(id: string): Promise<void> {
    await this.prisma.backupSnapshot.delete({ where: { id } }).catch(() => undefined);
  }
}
