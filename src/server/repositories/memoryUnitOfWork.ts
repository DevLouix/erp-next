import { randomUUID } from 'node:crypto';
import type {
  AuditLogEntry,
  BackupSnapshot,
  BackupSnapshotMeta,
  Instance,
  PlatformSnapshot,
  ProvisioningJob,
  SiteBackup,
  SiteBackupSettings,
  User,
  UserRole,
  WebhookSubscription,
  Website,
  WebsiteDomainAlias,
} from '../../shared/types.js';
import { BACKUP_SCHEMA_VERSION } from '../../shared/types.js';
import { createTemplatePages, defaultWebsiteSiteSettings } from '../../shared/templates.js';
import { encryptCredential } from '../core/crypto.js';
import { ConflictError, DuplicateError, NotFoundError } from '../core/errors.js';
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
  OAuthTransactionRecord,
  SessionCreateInput,
  SessionRepository,
  UnitOfWork,
  UpdateInstanceData,
  UpdateWebsiteData,
  UserRepository,
  WebhookRepository,
  WebsiteRepository,
} from './interfaces.js';

interface InternalInstance extends Instance {
  adminPasswordCiphertext: string | null;
  pendingAdminPasswordCiphertext: string | null;
}

interface InternalWebhook extends WebhookSubscription {
  signingSecret: string;
}

export class MemoryUnitOfWork implements UnitOfWork {
  readonly users: UserRepository;
  readonly instances: InstanceRepository;
  readonly jobs: JobQueueRepository;
  readonly websites: WebsiteRepository;
  readonly backups: BackupRepository;
  readonly audit: AuditRepository;
  readonly webhooks: WebhookRepository;
  readonly sessions: SessionRepository;

  private readonly userMap = new Map<string, User>();
  private readonly instanceMap = new Map<string, InternalInstance>();
  private readonly jobMap = new Map<string, ProvisioningJob>();
  private readonly websiteMap = new Map<string, Website>();
  private readonly siteBackupMap = new Map<string, SiteBackup>();
  private readonly snapshotMap = new Map<string, BackupSnapshot>();
  private readonly webhookMap = new Map<string, InternalWebhook>();
  private readonly oauthTxMap = new Map<string, OAuthTransactionRecord>();
  private readonly sessionMap = new Map<string, SessionCreateInput>();
  private readonly auditEntries: AuditLogEntry[] = [];
  private backupSettings: SiteBackupSettings;
  private s3Credentials: EncryptedSiteBackupCredentials | null = null;

  constructor(
    private readonly baseDomain: string,
    private readonly encryptionKey: string,
  ) {
    this.backupSettings = {
      automaticEnabled: true,
      intervalHours: 24,
      nextRunAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      s3Endpoint: 'https://s3.eu-central-1.amazonaws.com',
      s3Bucket: 'erpnext-platform-archives',
      s3Region: 'eu-central-1',
      s3CredentialsConfigured: true,
      updatedAt: new Date().toISOString(),
    };
    this.s3Credentials = {
      accessKeyCiphertext: encryptCredential('AKIAIOSFODNN7EXAMPLE', this.encryptionKey),
      secretKeyCiphertext: encryptCredential('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', this.encryptionKey),
    };

    this.users = this.buildUserRepo();
    this.instances = this.buildInstanceRepo();
    this.jobs = this.buildJobRepo();
    this.websites = this.buildWebsiteRepo();
    this.backups = this.buildBackupRepo();
    this.audit = this.buildAuditRepo();
    this.webhooks = this.buildWebhookRepo();
    this.sessions = this.buildSessionRepo();

    this.seedInitialState();
  }

  private toPublicInstance(row: InternalInstance): Instance {
    const { adminPasswordCiphertext, pendingAdminPasswordCiphertext, ...rest } = row;
    return {
      ...rest,
      hasCredentials: Boolean(adminPasswordCiphertext),
      hasPendingCredentials: Boolean(pendingAdminPasswordCiphertext),
    };
  }

  private buildUserRepo(): UserRepository {
    return {
      list: async () =>
        Array.from(this.userMap.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      findById: async (id) => this.userMap.get(id) ?? null,
      findByEmail: async (email) =>
        Array.from(this.userMap.values()).find((u) => u.email.toLowerCase() === email.toLowerCase()) ??
        null,
      upsertFromImport: async (input) => {
        const existing = this.userMap.get(input.id);
        const now = new Date().toISOString();
        if (existing) {
          const updated: User = {
            ...existing,
            email: input.email,
            name: input.name,
            role: input.role,
            disabled: input.disabled,
            updatedAt: now,
          };
          this.userMap.set(updated.id, updated);
          return { user: updated, created: false };
        }
        const created: User = {
          id: input.id,
          oauthSubject: input.oauthSubject,
          email: input.email,
          name: input.name,
          role: input.role,
          disabled: input.disabled,
          createdAt: now,
          updatedAt: now,
        };
        this.userMap.set(created.id, created);
        return { user: created, created: true };
      },
      setRole: async (id, role: UserRole) => {
        const user = this.userMap.get(id);
        if (!user) throw new NotFoundError('User not found');
        const updated = { ...user, role, updatedAt: new Date().toISOString() };
        this.userMap.set(id, updated);
        return updated;
      },
      setDisabled: async (id, disabled: boolean) => {
        const user = this.userMap.get(id);
        if (!user) throw new NotFoundError('User not found');
        const updated = { ...user, disabled, updatedAt: new Date().toISOString() };
        this.userMap.set(id, updated);
        return updated;
      },
    };
  }

  private buildInstanceRepo(): InstanceRepository {
    return {
      listAll: async () =>
        Array.from(this.instanceMap.values())
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((i) => this.toPublicInstance(i)),
      listByOwner: async (ownerUserId) =>
        Array.from(this.instanceMap.values())
          .filter((i) => i.ownerUserId === ownerUserId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((i) => this.toPublicInstance(i)),
      findById: async (id) => {
        const found = this.instanceMap.get(id);
        return found ? this.toPublicInstance(found) : null;
      },
      findBySiteName: async (siteName) => {
        const found = Array.from(this.instanceMap.values()).find((i) => i.siteName === siteName);
        return found ? this.toPublicInstance(found) : null;
      },
      findByOwnerAndIdempotencyKey: async (ownerUserId, key) => {
        const found = Array.from(this.instanceMap.values()).find(
          (i) => i.ownerUserId === ownerUserId && i.idempotencyKey === key,
        );
        return found ? this.toPublicInstance(found) : null;
      },
      findCredentials: async (id): Promise<InstanceCredentialRecord | null> => {
        const found = this.instanceMap.get(id);
        if (!found) return null;
        return {
          adminPasswordCiphertext: found.adminPasswordCiphertext,
          pendingAdminPasswordCiphertext: found.pendingAdminPasswordCiphertext,
        };
      },
      create: async (data: CreateInstanceData) => {
        for (const existing of this.instanceMap.values()) {
          if (existing.siteName === data.siteName || existing.hostname === data.hostname) {
            throw new DuplicateError(`Site ${data.siteName} already exists`);
          }
          if (
            data.idempotencyKey &&
            existing.ownerUserId === data.ownerUserId &&
            existing.idempotencyKey === data.idempotencyKey
          ) {
            throw new DuplicateError('Duplicate idempotency key');
          }
        }
        const now = new Date().toISOString();
        const created: InternalInstance = {
          id: `inst_${randomUUID().slice(0, 8)}`,
          ownerUserId: data.ownerUserId,
          companyName: data.companyName,
          siteName: data.siteName,
          hostname: data.hostname,
          url: `https://${data.hostname}`,
          customDomain: null,
          customDomainVerificationToken: null,
          customDomainStatus: null,
          customDomainCreatedAt: null,
          customDomainVerifiedAt: null,
          customDomainError: null,
          status: 'queued',
          errorMessage: null,
          idempotencyKey: data.idempotencyKey,
          hasCredentials: true,
          hasPendingCredentials: false,
          installedApps: ['erpnext'],
          resources: {
            tier: 'starter',
            workers: 2,
            maxConnections: 40,
            storageQuotaGb: 25,
            storageUsedGb: 1.4,
          },
          adminPasswordCiphertext: data.adminPasswordCiphertext,
          pendingAdminPasswordCiphertext: null,
          createdAt: now,
          updatedAt: now,
        };
        this.instanceMap.set(created.id, created);
        return this.toPublicInstance(created);
      },
      update: async (id: string, patch: UpdateInstanceData) => {
        const existing = this.instanceMap.get(id);
        if (!existing) throw new NotFoundError('Workspace not found');
        if (patch.customDomain) {
          const conflict = Array.from(this.instanceMap.values()).find(
            (i) => i.id !== id && i.customDomain === patch.customDomain,
          );
          if (conflict) {
            throw new DuplicateError(`Custom domain ${patch.customDomain} is already claimed`);
          }
        }
        const updated: InternalInstance = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        this.instanceMap.set(id, updated);
        return this.toPublicInstance(updated);
      },
      delete: async (id: string) => {
        const existing = this.instanceMap.get(id);
        if (!existing) return;
        this.instanceMap.delete(id);
        for (const [webId, web] of this.websiteMap.entries()) {
          if (web.instanceId === id) {
            this.websiteMap.delete(webId);
          }
        }
        for (const [jobId, job] of this.jobMap.entries()) {
          if (job.instanceId === id && (job.status === 'queued' || job.status === 'running')) {
            this.jobMap.set(jobId, {
              ...job,
              status: 'failed',
              lastError: 'Workspace deleted',
              updatedAt: new Date().toISOString(),
            });
          }
        }
      },
    };
  }

  private buildJobRepo(): JobQueueRepository {
    return {
      listAll: async () =>
        Array.from(this.jobMap.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      listByInstance: async (instanceId) =>
        Array.from(this.jobMap.values())
          .filter((j) => j.instanceId === instanceId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      findById: async (id) => this.jobMap.get(id) ?? null,
      findLatestForInstance: async (instanceId) =>
        Array.from(this.jobMap.values())
          .filter((j) => j.instanceId === instanceId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
      enqueue: async (data: CreateJobData) => {
        const now = new Date().toISOString();
        const job: ProvisioningJob = {
          id: `job_${randomUUID().slice(0, 8)}`,
          instanceId: data.instanceId,
          type: data.type,
          siteBackupId: data.siteBackupId ?? null,
          rollbackSiteBackupId: data.rollbackSiteBackupId ?? null,
          aliasId: data.aliasId ?? null,
          appId: data.appId ?? null,
          status: 'queued',
          attempts: 0,
          maxAttempts: data.maxAttempts,
          nextRunAt: now,
          lockedAt: null,
          cleanupBeforeRun: data.cleanupBeforeRun ?? false,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
        this.jobMap.set(job.id, job);
        return job;
      },
      claimNext: async (now: Date) => {
        const candidates = Array.from(this.jobMap.values())
          .filter((j) => j.status === 'queued' && new Date(j.nextRunAt).getTime() <= now.getTime())
          .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt));
        const next = candidates[0];
        if (!next) return null;
        const claimed: ProvisioningJob = {
          ...next,
          status: 'running',
          attempts: next.attempts + 1,
          lockedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        this.jobMap.set(claimed.id, claimed);
        return claimed;
      },
      recoverStale: async (now: Date, lockTimeoutMs: number) => {
        let recovered = 0;
        for (const [id, job] of this.jobMap.entries()) {
          if (job.status === 'running' && job.lockedAt) {
            const age = now.getTime() - new Date(job.lockedAt).getTime();
            if (age > lockTimeoutMs) {
              this.jobMap.set(id, {
                ...job,
                status: 'queued',
                lockedAt: null,
                nextRunAt: now.toISOString(),
                lastError: 'Recovered stale worker lock',
                updatedAt: now.toISOString(),
              });
              recovered += 1;
            }
          }
        }
        return recovered;
      },
      markCompleted: async (id) => {
        const job = this.jobMap.get(id);
        if (!job) throw new NotFoundError('Job not found');
        const updated: ProvisioningJob = {
          ...job,
          status: 'completed',
          lockedAt: null,
          lastError: null,
          updatedAt: new Date().toISOString(),
        };
        this.jobMap.set(id, updated);
        return updated;
      },
      reschedule: async (id, nextRunAt, error) => {
        const job = this.jobMap.get(id);
        if (!job) throw new NotFoundError('Job not found');
        const updated: ProvisioningJob = {
          ...job,
          status: 'queued',
          lockedAt: null,
          nextRunAt: nextRunAt.toISOString(),
          lastError: error,
          updatedAt: new Date().toISOString(),
        };
        this.jobMap.set(id, updated);
        return updated;
      },
      markFailed: async (id, error) => {
        const job = this.jobMap.get(id);
        if (!job) throw new NotFoundError('Job not found');
        const updated: ProvisioningJob = {
          ...job,
          status: 'failed',
          lockedAt: null,
          lastError: error,
          updatedAt: new Date().toISOString(),
        };
        this.jobMap.set(id, updated);
        return updated;
      },
    };
  }

  private buildWebsiteRepo(): WebsiteRepository {
    return {
      listAll: async () =>
        Array.from(this.websiteMap.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      findById: async (id) => this.websiteMap.get(id) ?? null,
      findByInstanceId: async (instanceId) =>
        Array.from(this.websiteMap.values()).find((w) => w.instanceId === instanceId) ?? null,
      findByCustomDomain: async (domain) =>
        Array.from(this.websiteMap.values()).find((w) => w.customDomain === domain) ?? null,
      create: async (data: CreateWebsiteData) => {
        const existing = Array.from(this.websiteMap.values()).find(
          (w) => w.instanceId === data.instanceId || w.slug === data.slug,
        );
        if (existing) throw new DuplicateError('Website already exists for this workspace');
        const now = new Date().toISOString();
        const defaultTagline = 'Connected directly to your ERPNext operational core.';
        const tagline = data.tagline ?? defaultTagline;
        const website: Website = {
          id: `web_${randomUUID().slice(0, 8)}`,
          instanceId: data.instanceId,
          siteName: data.siteName,
          hostname: data.hostname,
          siteStatus: 'queued',
          siteError: null,
          slug: data.slug,
          templateId: data.templateId,
          title: data.title,
          tagline,
          accentColor: data.accentColor,
          logoUrl: '',
          status: 'draft',
          pages: data.pages,
          siteSettings:
            data.siteSettings ??
            defaultWebsiteSiteSettings(
              data.title,
              tagline,
            ),
          redirects: data.redirects ?? [],
          customDomain: null,
          customDomainVerificationToken: null,
          customDomainStatus: null,
          customDomainCreatedAt: null,
          customDomainVerifiedAt: null,
          customDomainError: null,
          domainAliases: [],
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        this.websiteMap.set(website.id, website);
        return website;
      },
      update: async (id: string, patch: UpdateWebsiteData, expectedVersion?: number) => {
        const existing = this.websiteMap.get(id);
        if (!existing) throw new NotFoundError('Website not found');
        if (expectedVersion !== undefined && existing.version !== expectedVersion) {
          throw new ConflictError(
            `Website version conflict (expected v${expectedVersion}, current v${existing.version}). Reload to get the latest state.`,
          );
        }
        const updated: Website = {
          ...existing,
          ...patch,
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
        };
        this.websiteMap.set(id, updated);
        return updated;
      },
      addAlias: async (websiteId: string, domain: string, token: string) => {
        const existing = this.websiteMap.get(websiteId);
        if (!existing) throw new NotFoundError('Website not found');
        if (existing.domainAliases.some((a) => a.domain === domain)) {
          throw new DuplicateError(`Alias ${domain} already exists`);
        }
        const alias: WebsiteDomainAlias = {
          id: `alias_${randomUUID().slice(0, 8)}`,
          websiteId,
          domain,
          verificationToken: token,
          status: 'pending',
          createdAt: new Date().toISOString(),
          verifiedAt: null,
          error: null,
        };
        const updated: Website = {
          ...existing,
          domainAliases: [...existing.domainAliases, alias],
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
        };
        this.websiteMap.set(websiteId, updated);
        return alias;
      },
      updateAlias: async (aliasId, patch) => {
        for (const [webId, web] of this.websiteMap.entries()) {
          const idx = web.domainAliases.findIndex((a) => a.id === aliasId);
          if (idx !== -1) {
            const updatedAlias: WebsiteDomainAlias = { ...web.domainAliases[idx], ...patch };
            const aliases = [...web.domainAliases];
            aliases[idx] = updatedAlias;
            this.websiteMap.set(webId, {
              ...web,
              domainAliases: aliases,
              version: web.version + 1,
              updatedAt: new Date().toISOString(),
            });
            return updatedAlias;
          }
        }
        throw new NotFoundError('Domain alias not found');
      },
      removeAlias: async (websiteId: string, aliasId: string) => {
        const existing = this.websiteMap.get(websiteId);
        if (!existing) throw new NotFoundError('Website not found');
        this.websiteMap.set(websiteId, {
          ...existing,
          domainAliases: existing.domainAliases.filter((a) => a.id !== aliasId),
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
        });
      },
    };
  }

  private buildBackupRepo(): BackupRepository {
    return {
      listAllSiteBackups: async () =>
        Array.from(this.siteBackupMap.values()).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
      listSiteBackupsBySiteName: async (siteName) =>
        Array.from(this.siteBackupMap.values())
          .filter((b) => b.siteName === siteName)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      listSiteBackupsByOwner: async (ownerUserId) => {
        const ownedSites = new Set(
          Array.from(this.instanceMap.values())
            .filter((i) => i.ownerUserId === ownerUserId)
            .map((i) => i.siteName),
        );
        return Array.from(this.siteBackupMap.values())
          .filter((b) => ownedSites.has(b.siteName) || b.createdByUserId === ownerUserId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      findSiteBackup: async (id) => this.siteBackupMap.get(id) ?? null,
      createSiteBackup: async (input) => {
        const backup: SiteBackup = {
          id: `bkp_${randomUUID().slice(0, 8)}`,
          siteName: input.siteName,
          hostname: input.hostname,
          status: 'queued',
          parts: [],
          createdByUserId: input.createdByUserId,
          errorMessage: null,
          createdAt: new Date().toISOString(),
          completedAt: null,
        };
        this.siteBackupMap.set(backup.id, backup);
        return backup;
      },
      updateSiteBackup: async (id, patch) => {
        const existing = this.siteBackupMap.get(id);
        if (!existing) throw new NotFoundError('Site backup not found');
        const updated: SiteBackup = { ...existing, ...patch };
        this.siteBackupMap.set(id, updated);
        return updated;
      },
      getSiteBackupSettings: async () => ({ ...this.backupSettings }),
      updateSiteBackupSettings: async (settings, now, credentials) => {
        if (credentials === null) {
          this.s3Credentials = null;
        } else if (credentials) {
          this.s3Credentials = credentials;
        }
        this.backupSettings = {
          ...settings,
          nextRunAt: settings.automaticEnabled
            ? new Date(now.getTime() + settings.intervalHours * 3600 * 1000).toISOString()
            : null,
          s3CredentialsConfigured: Boolean(this.s3Credentials),
          updatedAt: now.toISOString(),
        };
        return { ...this.backupSettings };
      },
      getSiteBackupCredentials: async () => this.s3Credentials,
      listSnapshots: async () =>
        Array.from(this.snapshotMap.values())
          .map(({ payload: _p, ...meta }) => meta)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      findSnapshot: async (id) => this.snapshotMap.get(id) ?? null,
      createSnapshot: async (input) => {
        const snap: BackupSnapshot = {
          id: `snap_${randomUUID().slice(0, 8)}`,
          label: input.label,
          schemaVersion: input.schemaVersion,
          createdByUserId: input.createdByUserId,
          counts: input.counts,
          payload: input.payload,
          createdAt: new Date().toISOString(),
        };
        this.snapshotMap.set(snap.id, snap);
        const { payload: _p, ...meta } = snap;
        return meta;
      },
      deleteSnapshot: async (id) => {
        this.snapshotMap.delete(id);
      },
    };
  }

  private buildAuditRepo(): AuditRepository {
    return {
      record: async (entry) => {
        const actor = entry.actorUserId ? this.userMap.get(entry.actorUserId) : null;
        const created: AuditLogEntry = {
          id: `aud_${randomUUID().slice(0, 8)}`,
          actorUserId: entry.actorUserId,
          actorEmail: actor?.email ?? entry.actorEmail ?? null,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          metadata: entry.metadata,
          createdAt: new Date().toISOString(),
        };
        this.auditEntries.unshift(created);
        if (this.auditEntries.length > 500) {
          this.auditEntries.length = 500;
        }
        return created;
      },
      list: async (limit) => this.auditEntries.slice(0, limit),
    };
  }

  private buildWebhookRepo(): WebhookRepository {
    const toPublic = (row: InternalWebhook): WebhookSubscription => {
      const { signingSecret: _s, ...pub } = row;
      return pub;
    };
    return {
      list: async () =>
        Array.from(this.webhookMap.values())
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toPublic),
      findById: async (id) => this.webhookMap.get(id) ?? null,
      create: async (input) => {
        const hook: InternalWebhook = {
          id: `whk_${randomUUID().slice(0, 8)}`,
          name: input.name,
          url: input.url,
          events: input.events,
          active: true,
          signingSecret: input.signingSecret,
          signingSecretPreview: `${input.signingSecret.slice(0, 8)}••••`,
          deliveryCount: 0,
          lastDeliveredAt: null,
          lastStatusCode: null,
          createdAt: new Date().toISOString(),
        };
        this.webhookMap.set(hook.id, hook);
        return toPublic(hook);
      },
      recordDelivery: async (id, statusCode) => {
        const hook = this.webhookMap.get(id);
        if (!hook) return;
        this.webhookMap.set(id, {
          ...hook,
          deliveryCount: hook.deliveryCount + 1,
          lastDeliveredAt: new Date().toISOString(),
          lastStatusCode: statusCode,
        });
      },
      toggle: async (id, active) => {
        const hook = this.webhookMap.get(id);
        if (!hook) throw new NotFoundError('Webhook subscription not found');
        const updated = { ...hook, active };
        this.webhookMap.set(id, updated);
        return toPublic(updated);
      },
      delete: async (id) => {
        this.webhookMap.delete(id);
      },
    };
  }

  private buildSessionRepo(): SessionRepository {
    return {
      createOAuthTransaction: async (input) => {
        this.oauthTxMap.set(input.state, input);
      },
      consumeOAuthTransaction: async (state, now) => {
        const tx = this.oauthTxMap.get(state);
        if (!tx) return null;
        this.oauthTxMap.delete(state);
        if (tx.expiresAt.getTime() < now.getTime()) return null;
        return tx;
      },
      deleteExpiredOAuthTransactions: async (now) => {
        for (const [state, tx] of this.oauthTxMap.entries()) {
          if (tx.expiresAt.getTime() < now.getTime()) {
            this.oauthTxMap.delete(state);
          }
        }
      },
      createSession: async (input) => {
        this.sessionMap.set(input.tokenHash, input);
      },
      findSessionUserByTokenHash: async (tokenHash, now) => {
        const sess = this.sessionMap.get(tokenHash);
        if (!sess) return null;
        if (sess.expiresAt.getTime() < now.getTime()) {
          this.sessionMap.delete(tokenHash);
          return null;
        }
        return this.userMap.get(sess.userId) ?? null;
      },
      deleteSessionByTokenHash: async (tokenHash) => {
        this.sessionMap.delete(tokenHash);
      },
    };
  }

  private seedInitialState(): void {
    const now = Date.now();
    const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    const adminUser: User = {
      id: 'usr_admin_1',
      oauthSubject: 'truemoi|admin-001',
      email: 'ops.lead@meridian-erp.io',
      name: 'David Vance',
      role: 'admin',
      disabled: false,
      createdAt: iso(-30 * 86400_000),
      updatedAt: iso(-86400_000),
    };
    const tenantUser: User = {
      id: 'usr_tenant_1',
      oauthSubject: 'truemoi|user-042',
      email: 'finance@solisbiolabs.com',
      name: 'Maya Lin',
      role: 'user',
      disabled: false,
      createdAt: iso(-18 * 86400_000),
      updatedAt: iso(-2 * 86400_000),
    };
    const opsUser: User = {
      id: 'usr_tenant_2',
      oauthSubject: 'truemoi|user-088',
      email: 'it@vanguardprecision.io',
      name: 'Marcus Sterling',
      role: 'user',
      disabled: false,
      createdAt: iso(-12 * 86400_000),
      updatedAt: iso(-3 * 86400_000),
    };
    this.userMap.set(adminUser.id, adminUser);
    this.userMap.set(tenantUser.id, tenantUser);
    this.userMap.set(opsUser.id, opsUser);

    const inst1: InternalInstance = {
      id: 'inst_meridian',
      ownerUserId: adminUser.id,
      companyName: 'Meridian Freight Group',
      siteName: `meridian-freight.${this.baseDomain}`,
      hostname: `meridian-freight.${this.baseDomain}`,
      url: `https://meridian-freight.${this.baseDomain}`,
      customDomain: 'erp.meridianfreight.com',
      customDomainVerificationToken: 'erpnext-verify=9a48c21e0f4b',
      customDomainStatus: 'active',
      customDomainCreatedAt: iso(-15 * 86400_000),
      customDomainVerifiedAt: iso(-15 * 86400_000 + 600_000),
      customDomainError: null,
      status: 'ready',
      errorMessage: null,
      idempotencyKey: 'seed-meridian-01',
      hasCredentials: true,
      hasPendingCredentials: false,
      installedApps: ['erpnext', 'hrms', 'payments', 'insights'],
      resources: {
        tier: 'enterprise',
        workers: 8,
        maxConnections: 300,
        storageQuotaGb: 500,
        storageUsedGb: 84.6,
      },
      adminPasswordCiphertext: encryptCredential('Meridian#Ops2026!', this.encryptionKey),
      pendingAdminPasswordCiphertext: null,
      createdAt: iso(-22 * 86400_000),
      updatedAt: iso(-3600_000),
    };

    const inst2: InternalInstance = {
      id: 'inst_solis',
      ownerUserId: tenantUser.id,
      companyName: 'Solis BioLabs',
      siteName: `solis-biolabs.${this.baseDomain}`,
      hostname: `solis-biolabs.${this.baseDomain}`,
      url: `https://solis-biolabs.${this.baseDomain}`,
      customDomain: 'portal.solisbiolabs.com',
      customDomainVerificationToken: 'erpnext-verify=71dc02fa9e33',
      customDomainStatus: 'pending',
      customDomainCreatedAt: iso(-7200_000),
      customDomainVerifiedAt: null,
      customDomainError: null,
      status: 'ready',
      errorMessage: null,
      idempotencyKey: 'seed-solis-01',
      hasCredentials: true,
      hasPendingCredentials: false,
      installedApps: ['erpnext', 'hrms'],
      resources: {
        tier: 'growth',
        workers: 4,
        maxConnections: 120,
        storageQuotaGb: 100,
        storageUsedGb: 18.2,
      },
      adminPasswordCiphertext: encryptCredential('Solis#BioLab99!', this.encryptionKey),
      pendingAdminPasswordCiphertext: null,
      createdAt: iso(-14 * 86400_000),
      updatedAt: iso(-7200_000),
    };

    const inst3: InternalInstance = {
      id: 'inst_vanguard',
      ownerUserId: opsUser.id,
      companyName: 'Vanguard Precision',
      siteName: `vanguard-precision.${this.baseDomain}`,
      hostname: `vanguard-precision.${this.baseDomain}`,
      url: `https://vanguard-precision.${this.baseDomain}`,
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      status: 'ready',
      errorMessage: null,
      idempotencyKey: 'seed-vanguard-01',
      hasCredentials: true,
      hasPendingCredentials: false,
      installedApps: ['erpnext', 'webshop', 'posawesome'],
      resources: {
        tier: 'growth',
        workers: 4,
        maxConnections: 120,
        storageQuotaGb: 100,
        storageUsedGb: 26.5,
      },
      adminPasswordCiphertext: encryptCredential('Vanguard#CNC2026', this.encryptionKey),
      pendingAdminPasswordCiphertext: null,
      createdAt: iso(-9 * 86400_000),
      updatedAt: iso(-86400_000),
    };

    const inst4: InternalInstance = {
      id: 'inst_kestrel',
      ownerUserId: adminUser.id,
      companyName: 'Kestrel Cold Chain',
      siteName: `kestrel-cold-chain.${this.baseDomain}`,
      hostname: `kestrel-cold-chain.${this.baseDomain}`,
      url: `https://kestrel-cold-chain.${this.baseDomain}`,
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      status: 'failed',
      errorMessage: 'Health check timed out waiting for Frappe gunicorn worker on bench-02 (attempt 5/5)',
      idempotencyKey: 'seed-kestrel-01',
      hasCredentials: true,
      hasPendingCredentials: false,
      installedApps: ['erpnext'],
      resources: {
        tier: 'starter',
        workers: 2,
        maxConnections: 40,
        storageQuotaGb: 25,
        storageUsedGb: 0.8,
      },
      adminPasswordCiphertext: encryptCredential('Kestrel#Cold2026', this.encryptionKey),
      pendingAdminPasswordCiphertext: null,
      createdAt: iso(-2 * 86400_000),
      updatedAt: iso(-5400_000),
    };

    [inst1, inst2, inst3, inst4].forEach((i) => this.instanceMap.set(i.id, i));

    this.webhookMap.set('whk_seed_1', {
      id: 'whk_seed_1',
      name: 'Data Warehouse Sync',
      url: 'https://ingest.meridian-erp.io/webhooks/platform',
      events: ['instance.status_changed', 'backup.completed', 'website.published'],
      active: true,
      signingSecret: 'whsec_meridian_demo_99182384',
      signingSecretPreview: 'whsec_me••••',
      deliveryCount: 14,
      lastDeliveredAt: iso(-3600_000),
      lastStatusCode: 202,
      createdAt: iso(-10 * 86400_000),
    });

    const web1: Website = {
      id: 'web_meridian',
      instanceId: inst1.id,
      siteName: `meridian-freight-web.${this.baseDomain}`,
      hostname: `meridian-freight-web.${this.baseDomain}`,
      siteStatus: 'ready',
      siteError: null,
      slug: 'meridian-freight-site',
      templateId: 'consulting-studio',
      title: 'Meridian Freight Group',
      tagline: 'Real-time global freight forwarding powered by unified ERP accounting.',
      accentColor: '#1F5E43',
      logoUrl: '',
      status: 'published',
      pages: createTemplatePages('consulting-studio', () => `blk_${randomUUID().slice(0, 8)}`),
      siteSettings: {
        ...defaultWebsiteSiteSettings(
          'Meridian Freight Group',
          'Real-time global freight forwarding powered by unified ERP accounting.',
        ),
        headerCtaLabel: 'Client Desk',
        headerCtaHref: '/work',
      },
      redirects: [
        {
          id: 'redir_meridian_1',
          sourcePath: '/case-studies',
          targetUrl: '/work',
          statusCode: 301,
          enabled: true,
          preserveQuery: true,
        },
      ],
      customDomain: 'www.meridianfreight.com',
      customDomainVerificationToken: 'erpnext-web=44b192cc',
      customDomainStatus: 'active',
      customDomainCreatedAt: iso(-12 * 86400_000),
      customDomainVerifiedAt: iso(-12 * 86400_000 + 300_000),
      customDomainError: null,
      domainAliases: [
        {
          id: 'alias_meridian_eu',
          websiteId: 'web_meridian',
          domain: 'eu.meridianfreight.com',
          verificationToken: 'erpnext-alias=8810aa',
          status: 'active',
          createdAt: iso(-10 * 86400_000),
          verifiedAt: iso(-10 * 86400_000 + 180_000),
          error: null,
        },
      ],
      version: 4,
      createdAt: iso(-14 * 86400_000),
      updatedAt: iso(-86400_000),
    };

    const web2: Website = {
      id: 'web_vanguard',
      instanceId: inst3.id,
      siteName: `vanguard-precision-web.${this.baseDomain}`,
      hostname: `vanguard-precision-web.${this.baseDomain}`,
      siteStatus: 'ready',
      siteError: null,
      slug: 'vanguard-precision-site',
      templateId: 'modern-manufacturing',
      title: 'Vanguard Precision CNC',
      tagline: 'AS9100 aerospace machining with real-time BOM traceability.',
      accentColor: '#1E40AF',
      logoUrl: '',
      status: 'draft',
      pages: createTemplatePages('modern-manufacturing', () => `blk_${randomUUID().slice(0, 8)}`),
      siteSettings: defaultWebsiteSiteSettings(
        'Vanguard Precision CNC',
        'AS9100 aerospace machining with real-time BOM traceability.',
      ),
      redirects: [],
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      domainAliases: [],
      version: 1,
      createdAt: iso(-5 * 86400_000),
      updatedAt: iso(-43200_000),
    };

    this.websiteMap.set(web1.id, web1);
    this.websiteMap.set(web2.id, web2);

    const bkp1: SiteBackup = {
      id: 'bkp_meridian_1',
      siteName: inst1.siteName,
      hostname: inst1.hostname,
      status: 'completed',
      parts: [
        {
          kind: 'database',
          relativePath: `sites/${inst1.siteName}/private/backups/20261201_020000-database.sql.gz`,
          sizeBytes: 48_392_104,
          s3ObjectKey: `backups/${inst1.siteName}/20261201-db.sql.gz`,
        },
        {
          kind: 'public-files',
          relativePath: `sites/${inst1.siteName}/private/backups/20261201_020000-files.tar`,
          sizeBytes: 19_482_220,
          s3ObjectKey: `backups/${inst1.siteName}/20261201-files.tar`,
        },
        {
          kind: 'private-files',
          relativePath: `sites/${inst1.siteName}/private/backups/20261201_020000-private-files.tar`,
          sizeBytes: 6_120_480,
          s3ObjectKey: `backups/${inst1.siteName}/20261201-private.tar`,
        },
        {
          kind: 'site-config',
          relativePath: `sites/${inst1.siteName}/private/backups/20261201_020000-site_config_backup.json`,
          sizeBytes: 2_480,
          s3ObjectKey: `backups/${inst1.siteName}/20261201-config.json`,
        },
      ],
      createdByUserId: adminUser.id,
      errorMessage: null,
      createdAt: iso(-21600_000),
      completedAt: iso(-21480_000),
    };

    const bkp2: SiteBackup = {
      id: 'bkp_solis_1',
      siteName: inst2.siteName,
      hostname: inst2.hostname,
      status: 'completed',
      parts: [
        {
          kind: 'database',
          relativePath: `sites/${inst2.siteName}/private/backups/20261130_220000-database.sql.gz`,
          sizeBytes: 24_910_040,
        },
        {
          kind: 'site-config',
          relativePath: `sites/${inst2.siteName}/private/backups/20261130_220000-site_config_backup.json`,
          sizeBytes: 2_190,
        },
      ],
      createdByUserId: tenantUser.id,
      errorMessage: null,
      createdAt: iso(-43200_000),
      completedAt: iso(-43110_000),
    };

    this.siteBackupMap.set(bkp1.id, bkp1);
    this.siteBackupMap.set(bkp2.id, bkp2);

    const initialPayload: PlatformSnapshot = {
      app: 'erp-next-platform',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: iso(-86400_000),
      users: Array.from(this.userMap.values()).map((u) => ({
        id: u.id,
        oauthSubject: u.oauthSubject,
        email: u.email,
        name: u.name,
        role: u.role,
        disabled: u.disabled,
        createdAt: u.createdAt,
      })),
      instances: [inst1, inst2, inst3, inst4].map((i) => ({
        id: i.id,
        ownerUserId: i.ownerUserId,
        companyName: i.companyName,
        siteName: i.siteName,
        hostname: i.hostname,
        customDomain: i.customDomain,
        status: i.status,
        errorMessage: i.errorMessage,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
      })),
      jobs: [],
      websites: [web1, web2].map((w) => ({
        instanceSiteName: w.instanceId === inst1.id ? inst1.siteName : inst3.siteName,
        templateId: w.templateId,
        title: w.title,
        tagline: w.tagline,
        accentColor: w.accentColor,
        logoUrl: w.logoUrl,
        status: w.status,
        pages: w.pages,
        siteSettings: w.siteSettings,
        redirects: w.redirects,
        customDomain: w.customDomain,
        domainAliases: w.domainAliases.map((a) => a.domain),
      })),
    };

    const seedSnapshot: BackupSnapshot = {
      id: 'snap_baseline_01',
      label: 'Pre-unification baseline snapshot',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      createdByUserId: adminUser.id,
      counts: { users: 3, instances: 4, websites: 2 },
      payload: initialPayload,
      createdAt: iso(-86400_000),
    };
    this.snapshotMap.set(seedSnapshot.id, seedSnapshot);

    const seedAudits: AuditLogEntry[] = [
      {
        id: 'aud_seed_1',
        actorUserId: adminUser.id,
        actorEmail: adminUser.email,
        action: 'instance.ready',
        targetType: 'instance',
        targetId: inst1.id,
        metadata: { hostname: inst1.hostname, attempts: 1 },
        createdAt: iso(-22 * 86400_000 + 90_000),
      },
      {
        id: 'aud_seed_2',
        actorUserId: adminUser.id,
        actorEmail: adminUser.email,
        action: 'website.published',
        targetType: 'website',
        targetId: web1.id,
        metadata: { version: 4, customDomain: web1.customDomain },
        createdAt: iso(-86400_000),
      },
      {
        id: 'aud_seed_3',
        actorUserId: tenantUser.id,
        actorEmail: tenantUser.email,
        action: 'backup.completed',
        targetType: 'site_backup',
        targetId: bkp2.id,
        metadata: { siteName: inst2.siteName, parts: 2 },
        createdAt: iso(-43110_000),
      },
    ];
    this.auditEntries.push(...seedAudits);
  }
}
