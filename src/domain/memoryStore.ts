import { randomUUID } from 'node:crypto';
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
  OAuthTransaction,
  PlatformSnapshot,
  ProvisioningJob,
  SiteBackup,
  SiteBackupPart,
  SiteBackupSettings,
  Session,
  User,
  UserRole,
  Website,
  WebsiteDomainAlias,
  WebsitePatch,
} from './types.js';
import type { Store } from './store.js';
import { DuplicateError, ValidationError } from './errors.js';

interface UserPatch {
  email?: string;
  name?: string | null;
  role?: UserRole;
  disabled?: boolean;
}

interface InstancePatch {
  companyName?: string;
  status?: InstanceStatus;
  errorMessage?: string | null;
  customDomain?: string | null;
  customDomainVerificationToken?: string | null;
  customDomainStatus?: CustomDomainStatus | null;
  customDomainCreatedAt?: Date | null;
  customDomainVerifiedAt?: Date | null;
  customDomainError?: string | null;
}

/**
 * In-memory Store used by tests. Mirrors the PostgreSQL semantics closely,
 * including one-job-per-instance and atomic claiming.
 */
export class MemoryStore implements Store {
  private users = new Map<string, User>();
  private instances = new Map<string, Instance>();
  private websites = new Map<string, Website>();
  private websiteDomainAliases = new Map<string, WebsiteDomainAlias>();
  private instanceCredentials = new Map<string, EncryptedInstanceCredentials>();
  private jobs = new Map<string, ProvisioningJob>();
  private siteBackups = new Map<string, SiteBackup>();
  private siteBackupSettings: SiteBackupSettings = {
    automaticEnabled: false,
    intervalHours: 24,
    nextRunAt: null,
    s3Endpoint: null,
    s3Bucket: null,
    s3Region: null,
    s3CredentialsConfigured: false,
    updatedAt: new Date(0),
  };
  private siteBackupCredentials: EncryptedSiteBackupCredentials | null = null;
  private sessions = new Map<string, Session>();
  private oauthTransactions = new Map<string, OAuthTransaction>();
  private audits: AuditLogEntry[] = [];
  private backups: BackupSnapshot[] = [];
  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq.toString().padStart(4, '0')}`;
  }

  async findUserByOauthSubject(oauthSubject: string): Promise<User | null> {
    for (const u of this.users.values()) if (u.oauthSubject === oauthSubject) return u;
    return null;
  }

  async findUserById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(input: {
    oauthSubject: string;
    email: string;
    name: string | null;
    role: UserRole;
  }): Promise<User> {
    const now = new Date();
    const user: User = {
      id: this.nextId('usr'),
      oauthSubject: input.oauthSubject,
      email: input.email,
      name: input.name,
      role: input.role,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return user;
  }

  async updateUser(id: string, patch: UserPatch): Promise<User> {
    const user = this.users.get(id);
    if (!user) throw new Error(`User not found: ${id}`);
    const updated: User = { ...user, ...patch, updatedAt: new Date() };
    this.users.set(id, updated);
    return updated;
  }

  async listUsers(): Promise<User[]> {
    return [...this.users.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async countUsers(): Promise<number> {
    return this.users.size;
  }

  async createInstance(input: CreateInstanceInput): Promise<Instance> {
    for (const existing of this.instances.values()) {
      if (existing.siteName === input.siteName) throw new DuplicateError('site_name', input.siteName);
      if (existing.hostname === input.hostname) throw new DuplicateError('hostname', input.hostname);
      if (
        input.idempotencyKey &&
        existing.ownerUserId === input.ownerUserId &&
        existing.idempotencyKey === input.idempotencyKey
      ) {
        throw new DuplicateError('idempotency_key', input.idempotencyKey);
      }
    }
    const now = new Date();
    const instance: Instance = {
      id: this.nextId('ins'),
      ownerUserId: input.ownerUserId,
      companyName: input.companyName,
      siteName: input.siteName,
      hostname: input.hostname,
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      status: 'queued',
      errorMessage: null,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };
    this.instances.set(instance.id, instance);
    this.instanceCredentials.set(instance.id, {
      adminPasswordCiphertext: input.adminPasswordCiphertext,
      pendingAdminPasswordCiphertext: null,
    });
    return instance;
  }

  async findInstanceById(id: string): Promise<Instance | null> {
    return this.instances.get(id) ?? null;
  }

  async findInstanceByOwnerAndIdempotencyKey(
    ownerUserId: string,
    idempotencyKey: string,
  ): Promise<Instance | null> {
    for (const i of this.instances.values()) {
      if (i.ownerUserId === ownerUserId && i.idempotencyKey === idempotencyKey) return i;
    }
    return null;
  }

  async findInstanceBySiteName(siteName: string): Promise<Instance | null> {
    for (const i of this.instances.values()) if (i.siteName === siteName) return i;
    return null;
  }

  async findInstanceByHostname(hostname: string): Promise<Instance | null> {
    for (const i of this.instances.values()) if (i.hostname === hostname) return i;
    return null;
  }

  async findInstanceByCustomDomain(domain: string): Promise<Instance | null> {
    for (const instance of this.instances.values()) {
      if (instance.customDomain === domain) return instance;
    }
    return null;
  }

  async findInstanceCredentials(instanceId: string): Promise<EncryptedInstanceCredentials | null> {
    return this.instanceCredentials.get(instanceId) ?? null;
  }

  async queueInstanceCredentialChange(
    instanceId: string,
    passwordCiphertext: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    const instance = this.instances.get(instanceId);
    if (!instance || instance.status !== 'ready') {
      throw new ValidationError('Only ready instances can change login credentials');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && (latest.status === 'queued' || latest.status === 'running')) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const job = latest
      ? await this.patchJob(latest.id, {
          type: 'credentials',
          status: 'queued',
          attempts: 0,
          maxAttempts,
          nextRunAt: new Date(),
          lockedAt: null,
          cleanupBeforeRun: false,
          lastError: null,
          siteBackupId: null,
        })
      : await this.createJob({ instanceId, maxAttempts, type: 'credentials' });
    const credentials = this.instanceCredentials.get(instanceId) ?? {
      adminPasswordCiphertext: null,
      pendingAdminPasswordCiphertext: null,
    };
    this.instanceCredentials.set(instanceId, {
      ...credentials,
      pendingAdminPasswordCiphertext: passwordCiphertext,
    });
    return job;
  }

  async listInstancesByOwner(ownerUserId: string): Promise<Instance[]> {
    return [...this.instances.values()]
      .filter((i) => i.ownerUserId === ownerUserId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listAllInstances(): Promise<Instance[]> {
    return [...this.instances.values()].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async updateInstance(id: string, patch: InstancePatch): Promise<Instance> {
    const instance = this.instances.get(id);
    if (!instance) throw new Error(`Instance not found: ${id}`);
    if (patch.customDomain) {
      const conflicting = await this.findInstanceByCustomDomain(patch.customDomain);
      if (conflicting && conflicting.id !== id) {
        throw new DuplicateError('custom_domain', patch.customDomain);
      }
    }
    const updated: Instance = { ...instance, ...patch, updatedAt: new Date() };
    this.instances.set(id, updated);
    return updated;
  }

  async queueCustomDomainJob(
    instanceId: string,
    patch: Partial<Pick<Instance, 'customDomainStatus' | 'customDomainVerifiedAt' | 'customDomainError'>>,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    const instance = this.instances.get(instanceId);
    if (!instance || instance.status !== 'ready') {
      throw new ValidationError('Custom domains can only be changed on a ready instance');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && (latest.status === 'queued' || latest.status === 'running')) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const job = latest
      ? await this.patchJob(latest.id, {
          type: 'domain',
          status: 'queued',
          attempts: 0,
          maxAttempts,
          nextRunAt: new Date(),
          lockedAt: null,
          cleanupBeforeRun: false,
          lastError: null,
          siteBackupId: null,
        })
      : await this.createJob({ instanceId, maxAttempts, type: 'domain' });
    this.instances.set(instanceId, { ...instance, ...patch, updatedAt: new Date() });
    return job;
  }

  async completeCustomDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'domain' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: 'succeeded',
      lockedAt: null,
      lastError: null,
      updatedAt: now,
    });
    this.instances.set(instanceId, removing
      ? {
          ...instance,
          customDomain: null,
          customDomainVerificationToken: null,
          customDomainStatus: null,
          customDomainCreatedAt: null,
          customDomainVerifiedAt: null,
          customDomainError: null,
          updatedAt: now,
        }
      : { ...instance, customDomainStatus: 'active', customDomainError: null, updatedAt: now });
    return true;
  }

  async completeSiteRestoreJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'restore' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: 'succeeded',
      lockedAt: null,
      lastError: null,
      updatedAt: new Date(),
    });
    this.instances.set(instanceId, {
      ...instance,
      status: 'ready',
      errorMessage: null,
      updatedAt: new Date(),
    });
    return true;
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
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'restore' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: now,
    });
    this.instances.set(instanceId, {
      ...instance,
      status: exhausted ? (rollbackSucceeded ? 'ready' : 'failed') : 'restoring',
      errorMessage: exhausted && rollbackSucceeded
        ? `Restore failed; workspace data is intact: ${error}`
        : error,
      updatedAt: now,
    });
    return true;
  }

  async recordCustomDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'domain' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt,
      lastError: error,
      updatedAt: now,
    });
    this.instances.set(instanceId, {
      ...instance,
      customDomainStatus: exhausted && instance.customDomainStatus !== 'removing'
        ? 'failed'
        : instance.customDomainStatus,
      customDomainError: error,
      updatedAt: now,
    });
    return true;
  }

  async createWebsite(
    input: Pick<Website, 'instanceId' | 'siteName' | 'hostname' | 'slug' | 'templateId' | 'title' | 'pages'>,
    maxAttempts: number,
  ): Promise<Website> {
    if (!this.instances.has(input.instanceId)) throw new Error(`Instance not found: ${input.instanceId}`);
    for (const website of this.websites.values()) {
      if (website.instanceId === input.instanceId) throw new DuplicateError('website_instance', input.instanceId);
      if (website.slug === input.slug) throw new DuplicateError('website_slug', input.slug);
      if (website.siteName === input.siteName) throw new DuplicateError('website_site_name', input.siteName);
      if (website.hostname === input.hostname) throw new DuplicateError('website_hostname', input.hostname);
    }
    const now = new Date();
    const website: Website = {
      id: this.nextId('site'),
      ...input,
      siteStatus: 'queued',
      siteError: null,
      tagline: '',
      accentColor: '#46685f',
      logoUrl: '',
      status: 'draft',
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.websites.set(website.id, website);
    await this.createJob({ instanceId: input.instanceId, maxAttempts, type: 'website-provision' });
    return website;
  }

  async queueWebsiteProvisioningJob(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (!website || !['failed', 'queued'].includes(website.siteStatus)) {
      throw new ValidationError('This website cannot be provisioned in its current state');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && ['queued', 'running'].includes(latest.status)) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const job = latest
      ? await this.patchJob(latest.id, {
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
        })
      : await this.createJob({ instanceId, maxAttempts, type: 'website-provision' });
    await this.updateWebsite(website.id, { siteStatus: 'provisioning', siteError: null });
    return job;
  }

  async completeWebsiteProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-provision' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, { ...job, status: 'succeeded', lockedAt: null, lastError: null, updatedAt: new Date() });
    await this.updateWebsite(website.id, { siteStatus: 'ready', siteError: null });
    return true;
  }

  async recordWebsiteProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-provision' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: new Date(),
    });
    await this.updateWebsite(website.id, {
      siteStatus: exhausted ? 'failed' : 'provisioning',
      siteError: error,
    });
    return true;
  }

  async queueWebsitePublishJob(
    instanceId: string,
    patch: WebsitePatch,
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<Website> {
    const website = await this.findWebsiteByInstanceId(instanceId);
    const instance = this.instances.get(instanceId);
    if (!website || !instance || instance.status !== 'ready' || website.siteStatus !== 'ready') {
      throw new ValidationError('The linked website site must be ready before publishing');
    }
    if (website.version !== expectedVersion) {
      throw new ValidationError('This website changed in another session. Reload and try again.');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && ['queued', 'running'].includes(latest.status)) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const updated = await this.updateWebsite(
      website.id,
      { ...patch, siteStatus: 'publishing', siteError: null },
      expectedVersion,
    );
    if (latest) {
      await this.patchJob(latest.id, {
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
      });
    } else {
      await this.createJob({ instanceId, maxAttempts, type: 'website-publish' });
    }
    return updated;
  }

  async completeWebsitePublishJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-publish' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, { ...job, status: 'succeeded', lockedAt: null, lastError: null, updatedAt: new Date() });
    await this.updateWebsite(website.id, { siteStatus: 'ready', siteError: null });
    return true;
  }

  async recordWebsitePublishFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-publish' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: new Date(),
    });
    await this.updateWebsite(website.id, {
      siteStatus: exhausted ? 'ready' : 'publishing',
      siteError: error,
    });
    return true;
  }

  async findWebsiteById(id: string): Promise<Website | null> {
    return this.websites.get(id) ?? null;
  }

  async findWebsiteByInstanceId(instanceId: string): Promise<Website | null> {
    for (const website of this.websites.values()) {
      if (website.instanceId === instanceId) return website;
    }
    return null;
  }

  async findWebsiteBySlug(slug: string): Promise<Website | null> {
    for (const website of this.websites.values()) {
      if (website.slug === slug) return website;
    }
    return null;
  }

  async findWebsiteByCustomDomain(domain: string): Promise<Website | null> {
    for (const website of this.websites.values()) {
      if (website.customDomain === domain) return website;
    }
    return null;
  }

  async listWebsiteDomainAliases(websiteId: string): Promise<WebsiteDomainAlias[]> {
    return [...this.websiteDomainAliases.values()]
      .filter((alias) => alias.websiteId === websiteId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async findWebsiteDomainAliasByDomain(domain: string): Promise<WebsiteDomainAlias | null> {
    return [...this.websiteDomainAliases.values()].find((alias) => alias.domain === domain) ?? null;
  }

  async findWebsiteDomainAliasForOperation(instanceId: string): Promise<WebsiteDomainAlias | null> {
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (!website) return null;
    return [...this.websiteDomainAliases.values()].find(
      (alias) => alias.websiteId === website.id && ['configuring', 'removing'].includes(alias.status),
    ) ?? null;
  }

  async createWebsiteDomainAlias(
    websiteId: string,
    domain: string,
    verificationToken: string,
    expectedVersion: number,
  ): Promise<WebsiteDomainAlias> {
    const website = this.websites.get(websiteId);
    if (!website) throw new ValidationError('Website not found');
    if (website.version !== expectedVersion) {
      throw new ValidationError('This website changed in another session. Reload and try again.');
    }
    if (
      website.status !== 'published' ||
      !website.customDomain ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published')
    ) {
      throw new ValidationError('A website domain alias requires a primary domain and a published homepage');
    }
    if ((await this.listWebsiteDomainAliases(websiteId)).length >= 20) {
      throw new ValidationError('A website can have up to 20 domain aliases');
    }
    const conflictingWebsite = await this.findWebsiteByCustomDomain(domain);
    const conflictingAlias = await this.findWebsiteDomainAliasByDomain(domain);
    const conflictingInstance =
      await this.findInstanceByHostname(domain) ??
      await this.findInstanceByCustomDomain(domain);
    if (website.customDomain === domain || conflictingWebsite || conflictingAlias || conflictingInstance) {
      throw new DuplicateError('custom_domain', domain);
    }
    await this.updateWebsite(websiteId, {}, expectedVersion);
    const alias: WebsiteDomainAlias = {
      id: this.nextId('wda'),
      websiteId,
      domain,
      verificationToken,
      status: 'pending',
      createdAt: new Date(),
      verifiedAt: null,
      error: null,
    };
    this.websiteDomainAliases.set(alias.id, alias);
    return alias;
  }

  async deleteWebsiteDomainAlias(id: string, expectedVersion: number): Promise<void> {
    const alias = this.websiteDomainAliases.get(id);
    if (!alias) throw new ValidationError('Website domain not found');
    const website = this.websites.get(alias.websiteId);
    if (!website) throw new ValidationError('Website not found');
    await this.updateWebsite(website.id, {}, expectedVersion);
    this.websiteDomainAliases.delete(id);
  }

  async queueWebsiteDomainAliasJob(
    instanceId: string,
    aliasId: string,
    status: 'configuring' | 'removing',
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    const instance = this.instances.get(instanceId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    const alias = this.websiteDomainAliases.get(aliasId);
    if (
      !instance ||
      instance.status !== 'ready' ||
      !website ||
      website.siteStatus !== 'ready' ||
      website.status !== 'published' ||
      !website.customDomain ||
      website.customDomainStatus !== 'active' ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published') ||
      !alias ||
      alias.websiteId !== website.id
    ) {
      throw new ValidationError('A website domain alias requires an active primary domain and a published homepage');
    }
    if (website.version !== expectedVersion) {
      throw new ValidationError('This website changed in another session. Reload and try again.');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && ['queued', 'running'].includes(latest.status)) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const job = latest
      ? await this.patchJob(latest.id, {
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
        })
      : await this.createJob({ instanceId, maxAttempts, type: 'website-domain' });
    await this.updateWebsite(website.id, {}, expectedVersion);
    this.websiteDomainAliases.set(aliasId, {
      ...alias,
      status,
      error: null,
    });
    return job;
  }

  async completeWebsiteDomainAliasJob(
    jobId: string,
    instanceId: string,
    aliasId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const alias = this.websiteDomainAliases.get(aliasId);
    const website = alias ? this.websites.get(alias.websiteId) : null;
    if (
      !job || job.type !== 'website-domain' || job.status !== 'running' || !alias || !website ||
      website.instanceId !== instanceId || job.attempts !== claim.attempts ||
      job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, { ...job, status: 'succeeded', lockedAt: null, lastError: null, updatedAt: now });
    if (removing) {
      this.websiteDomainAliases.delete(aliasId);
      await this.updateWebsite(website.id, {});
    } else {
      this.websiteDomainAliases.set(aliasId, {
        ...alias,
        status: 'active',
        verifiedAt: alias.verifiedAt ?? now,
        error: null,
      });
      await this.updateWebsite(website.id, {});
    }
    return true;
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
    const job = this.jobs.get(jobId);
    const alias = this.websiteDomainAliases.get(aliasId);
    const website = alias ? this.websites.get(alias.websiteId) : null;
    if (
      !job || job.type !== 'website-domain' || job.status !== 'running' || !alias || !website ||
      website.instanceId !== instanceId || job.attempts !== claim.attempts ||
      job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: now,
    });
    if (exhausted) {
      this.websiteDomainAliases.set(aliasId, { ...alias, status: 'failed', error });
      await this.updateWebsite(website.id, {});
    }
    return true;
  }

  async listWebsites(): Promise<Website[]> {
    return [...this.websites.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async updateWebsite(
    id: string,
    patch: WebsitePatch,
    expectedVersion?: number,
  ): Promise<Website> {
    const website = this.websites.get(id);
    if (!website) throw new Error(`Website not found: ${id}`);
    if (expectedVersion !== undefined && website.version !== expectedVersion) {
      throw new ValidationError('This website changed in another session. Reload and try again.');
    }
    if (patch.customDomain) {
      const conflictingWebsite = await this.findWebsiteByCustomDomain(patch.customDomain);
      const conflictingAlias = await this.findWebsiteDomainAliasByDomain(patch.customDomain);
      const conflictingInstance =
        await this.findInstanceByHostname(patch.customDomain) ??
        await this.findInstanceByCustomDomain(patch.customDomain);
      if (conflictingWebsite && conflictingWebsite.id !== id || conflictingAlias || conflictingInstance) {
        throw new DuplicateError('custom_domain', patch.customDomain);
      }
    }
    const updated: Website = {
      ...website,
      ...patch,
      version: website.version + 1,
      updatedAt: new Date(),
    };
    this.websites.set(id, updated);
    return updated;
  }

  async queueWebsiteDomainJob(
    instanceId: string,
    patch: WebsitePatch,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    const instance = this.instances.get(instanceId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !instance ||
      instance.status !== 'ready' ||
      !website ||
      website.siteStatus !== 'ready' ||
      website.status !== 'published' ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published')
    ) {
      throw new ValidationError('A website domain requires a ready site with a published homepage');
    }
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && ['queued', 'running'].includes(latest.status)) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }
    const job = latest
      ? await this.patchJob(latest.id, {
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
        })
      : await this.createJob({ instanceId, maxAttempts, type: 'website-domain' });
    await this.updateWebsite(website.id, patch);
    return job;
  }

  async completeWebsiteDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-domain' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, { ...job, status: 'succeeded', lockedAt: null, lastError: null, updatedAt: now });
    if (removing) {
      await this.updateWebsite(website.id, {
        customDomain: null,
        customDomainVerificationToken: null,
        customDomainStatus: null,
        customDomainCreatedAt: null,
        customDomainVerifiedAt: null,
        customDomainError: null,
      });
    } else {
      await this.updateWebsite(website.id, {
        customDomainStatus: 'active',
        customDomainError: null,
        customDomainVerifiedAt: website.customDomainVerifiedAt ?? now,
      });
    }
    return true;
  }

  async recordWebsiteDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const website = await this.findWebsiteByInstanceId(instanceId);
    if (
      !job || job.type !== 'website-domain' || job.status !== 'running' || !website ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: now,
    });
    if (exhausted) {
      await this.updateWebsite(website.id, {
        customDomainStatus: 'failed',
        customDomainError: error,
      });
    }
    return true;
  }

  async queueInstanceDeletion(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    const instance = this.instances.get(instanceId);
    if (!instance) throw new Error(`Instance not found: ${instanceId}`);
    const latest = await this.findLatestJobForInstance(instanceId);
    if (latest && (latest.status === 'queued' || latest.status === 'running')) {
      throw new DuplicateError('active_job_for_instance', instanceId);
    }

    const now = new Date();
    const job: ProvisioningJob = latest
      ? {
          ...latest,
          type: 'delete',
          siteBackupId: null,
          rollbackSiteBackupId: null,
          status: 'queued',
          attempts: 0,
          maxAttempts,
          nextRunAt: now,
          lockedAt: null,
          cleanupBeforeRun: false,
          lastError: null,
          updatedAt: now,
        }
      : {
          id: this.nextId('job'),
          instanceId,
          type: 'delete',
          siteBackupId: null,
          rollbackSiteBackupId: null,
          status: 'queued',
          attempts: 0,
          maxAttempts,
          nextRunAt: now,
          lockedAt: null,
          cleanupBeforeRun: false,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
    this.jobs.set(job.id, job);
    this.instances.set(instanceId, { ...instance, status: 'deleting', errorMessage: null, updatedAt: now });
    return job;
  }

  async stopProvisioning(instanceId: string, error: string): Promise<boolean> {
    const instance = this.instances.get(instanceId);
    if (!instance || !['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status)) {
      return false;
    }
    const job = await this.findLatestJobForInstance(instanceId);
    if (!job || job.type !== 'provision' || !['queued', 'running'].includes(job.status)) {
      return false;
    }
    this.jobs.set(job.id, {
      ...job,
      status: 'failed',
      lockedAt: null,
      lastError: error,
      cleanupBeforeRun: true,
      updatedAt: new Date(),
    });
    this.instances.set(instanceId, {
      ...instance,
      status: 'failed',
      errorMessage: error,
      updatedAt: new Date(),
    });
    return true;
  }

  async deleteInstance(id: string): Promise<void> {
    this.instances.delete(id);
    const website = await this.findWebsiteByInstanceId(id);
    if (website) {
      this.websites.delete(website.id);
      for (const [aliasId, alias] of this.websiteDomainAliases) {
        if (alias.websiteId === website.id) this.websiteDomainAliases.delete(aliasId);
      }
    }
    this.instanceCredentials.delete(id);
    for (const [jobId, job] of this.jobs) {
      if (job.instanceId === id) this.jobs.delete(jobId);
    }
  }

  async queueSiteBackup(
    instance: Instance,
    actorUserId: string,
    maxAttempts: number,
  ): Promise<SiteBackup> {
    const activeJob = await this.findLatestJobForInstance(instance.id);
    if (activeJob && (activeJob.status === 'queued' || activeJob.status === 'running')) {
      throw new DuplicateError('active_job_for_instance', instance.id);
    }
    const backup = await this.createSiteBackupRecord(instance.siteName, instance.hostname, actorUserId);
    await this.createJob({
      instanceId: instance.id,
      maxAttempts,
      type: 'backup',
      siteBackupId: backup.id,
    });
    return backup;
  }

  async queueSiteRestore(
    instance: Instance,
    sourceBackupId: string,
    actorUserId: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob> {
    const current = this.instances.get(instance.id);
    const source = this.siteBackups.get(sourceBackupId);
    if (!current || current.status !== 'ready') {
      throw new ValidationError('Only a ready workspace can be restored');
    }
    if (!source || source.status !== 'completed' || source.siteName !== instance.siteName) {
      throw new ValidationError('The selected backup is not available for this workspace');
    }
    const active = [...this.jobs.values()].some(
      (job) => job.instanceId === instance.id && ['queued', 'running'].includes(job.status),
    );
    if (active) throw new DuplicateError('active_job_for_instance', instance.id);

    const rollback = await this.createSiteBackupRecord(
      instance.siteName,
      instance.hostname,
      actorUserId,
    );
    const now = new Date();
    const job: ProvisioningJob = {
      id: this.nextId('job'),
      instanceId: instance.id,
      type: 'restore',
      siteBackupId: source.id,
      rollbackSiteBackupId: rollback.id,
      status: 'queued',
      attempts: 0,
      maxAttempts,
      nextRunAt: now,
      lockedAt: null,
      cleanupBeforeRun: false,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    this.instances.set(instance.id, {
      ...current,
      status: 'restoring',
      errorMessage: null,
      updatedAt: now,
    });
    return job;
  }

  async createSiteBackupRecord(
    siteName: string,
    hostname: string,
    actorUserId: string | null,
  ): Promise<SiteBackup> {
    const backup: SiteBackup = {
      id: this.nextId('sitebak'),
      siteName,
      hostname,
      status: 'queued',
      parts: [],
      createdByUserId: actorUserId,
      errorMessage: null,
      createdAt: new Date(),
      completedAt: null,
    };
    this.siteBackups.set(backup.id, backup);
    return backup;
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
    const backup = this.siteBackups.get(id);
    if (!backup) throw new Error(`Site backup not found: ${id}`);
    const updated = { ...backup, ...patch };
    this.siteBackups.set(id, updated);
    return updated;
  }

  async findSiteBackup(id: string): Promise<SiteBackup | null> {
    return this.siteBackups.get(id) ?? null;
  }

  async listSiteBackups(siteName: string): Promise<SiteBackup[]> {
    return [...this.siteBackups.values()]
      .filter((backup) => backup.siteName === siteName)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listSiteBackupsByOwner(ownerUserId: string): Promise<SiteBackup[]> {
    return [...this.siteBackups.values()]
      .filter((backup) => backup.createdByUserId === ownerUserId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listAllSiteBackups(): Promise<SiteBackup[]> {
    return [...this.siteBackups.values()].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async getSiteBackupSettings(): Promise<SiteBackupSettings> {
    return {
      ...this.siteBackupSettings,
      s3CredentialsConfigured: this.siteBackupCredentials !== null,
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
    if (credentials !== undefined) this.siteBackupCredentials = credentials;
    this.siteBackupSettings = {
      ...settings,
      s3CredentialsConfigured: this.siteBackupCredentials !== null,
      nextRunAt: settings.automaticEnabled
        ? new Date(now.getTime() + settings.intervalHours * 60 * 60 * 1000)
        : null,
      updatedAt: now,
    };
    return this.siteBackupSettings;
  }

  async getSiteBackupCredentials(): Promise<EncryptedSiteBackupCredentials | null> {
    return this.siteBackupCredentials ? { ...this.siteBackupCredentials } : null;
  }

  async queueScheduledSiteBackups(now: Date, maxAttempts: number): Promise<number> {
    const settings = this.siteBackupSettings;
    if (!settings.automaticEnabled || !settings.nextRunAt || settings.nextRunAt > now) return 0;
    this.siteBackupSettings = {
      ...settings,
      nextRunAt: new Date(now.getTime() + settings.intervalHours * 60 * 60 * 1000),
      updatedAt: now,
    };
    let queued = 0;
    for (const instance of this.instances.values()) {
      if (instance.status !== 'ready') continue;
      const latest = await this.findLatestJobForInstance(instance.id);
      if (latest && (latest.status === 'queued' || latest.status === 'running')) continue;
      const backup = await this.createSiteBackupRecord(
        instance.siteName,
        instance.hostname,
        instance.ownerUserId,
      );
      await this.createJob({
        instanceId: instance.id,
        maxAttempts,
        type: 'backup',
        siteBackupId: backup.id,
      });
      queued += 1;
    }
    return queued;
  }

  async importInstance(input: ImportInstanceInput): Promise<Instance> {
    const existing = await this.findInstanceBySiteName(input.siteName);
    if (input.customDomain) {
      const domainOwner = await this.findInstanceByCustomDomain(input.customDomain);
      if (domainOwner && domainOwner.siteName !== input.siteName) {
        throw new DuplicateError('custom_domain', input.customDomain);
      }
    }
    if (existing) {
      const updated: Instance = {
        ...existing,
        ownerUserId: input.ownerUserId,
        companyName: input.companyName,
        hostname: input.hostname,
        customDomain: input.customDomain ?? null,
        customDomainVerificationToken: input.customDomainVerificationToken ?? null,
        customDomainStatus: input.customDomain ? 'pending' : null,
        customDomainCreatedAt: input.customDomain ? new Date() : null,
        customDomainVerifiedAt: null,
        customDomainError: null,
        status: input.status,
        errorMessage: input.errorMessage,
        updatedAt: new Date(),
      };
      this.instances.set(existing.id, updated);
      if (input.adminPasswordCiphertext !== undefined) {
        const credentials = this.instanceCredentials.get(existing.id) ?? {
          adminPasswordCiphertext: null,
          pendingAdminPasswordCiphertext: null,
        };
        this.instanceCredentials.set(existing.id, {
          ...credentials,
          adminPasswordCiphertext: input.adminPasswordCiphertext,
          pendingAdminPasswordCiphertext: null,
        });
      }
      return updated;
    }
    const now = new Date();
    const instance: Instance = {
      id: this.nextId('ins'),
      ownerUserId: input.ownerUserId,
      companyName: input.companyName,
      siteName: input.siteName,
      hostname: input.hostname,
      customDomain: input.customDomain ?? null,
      customDomainVerificationToken: input.customDomainVerificationToken ?? null,
      customDomainStatus: input.customDomain ? 'pending' : null,
      customDomainCreatedAt: input.customDomain ? new Date() : null,
      customDomainVerifiedAt: null,
      customDomainError: null,
      status: input.status,
      errorMessage: input.errorMessage,
      idempotencyKey: null,
      createdAt: now,
      updatedAt: now,
    };
    this.instances.set(instance.id, instance);
    this.instanceCredentials.set(instance.id, {
      adminPasswordCiphertext: input.adminPasswordCiphertext ?? null,
      pendingAdminPasswordCiphertext: null,
    });
    return instance;
  }

  async createJob(input: CreateJobInput): Promise<ProvisioningJob> {
    for (const job of this.jobs.values()) {
      if (job.instanceId === input.instanceId && job.status !== 'succeeded') {
        throw new DuplicateError('active_job_for_instance', input.instanceId);
      }
    }
    const now = new Date();
    const job: ProvisioningJob = {
      id: this.nextId('job'),
      instanceId: input.instanceId,
      type: input.type ?? 'provision',
      siteBackupId: input.siteBackupId ?? null,
      rollbackSiteBackupId: input.rollbackSiteBackupId ?? null,
      status: 'queued',
      attempts: 0,
      maxAttempts: input.maxAttempts,
      nextRunAt: now,
      lockedAt: null,
      cleanupBeforeRun: false,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  async claimNextJob(now: Date): Promise<ProvisioningJob | null> {
    const candidates = [...this.jobs.values()]
      .filter((j) => j.status === 'queued' && j.nextRunAt.getTime() <= now.getTime())
      .sort(
        (a, b) =>
          a.nextRunAt.getTime() - b.nextRunAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime(),
      );
    const job = candidates[0];
    if (!job) return null;
    const claimed: ProvisioningJob = {
      ...job,
      status: 'running',
      attempts: job.attempts + 1,
      lockedAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, claimed);
    return claimed;
  }

  async recoverStaleJobs(now: Date, lockTimeoutMs: number): Promise<number> {
    let recovered = 0;
    for (const job of this.jobs.values()) {
      if (job.status !== 'running' || !job.lockedAt) continue;
      if (now.getTime() - job.lockedAt.getTime() < lockTimeoutMs) continue;
      if (job.attempts >= job.maxAttempts) {
        this.jobs.set(job.id, {
          ...job,
          status: 'failed',
          lockedAt: null,
          lastError: 'Provisioning timed out and exceeded the retry limit',
          cleanupBeforeRun: job.type === 'provision',
          updatedAt: now,
        });
        if (job.type === 'provision') {
          const instance = this.instances.get(job.instanceId);
          if (instance && ['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status)) {
            this.instances.set(instance.id, {
              ...instance,
              status: 'failed',
              errorMessage: 'Provisioning timed out and exceeded the retry limit',
              updatedAt: now,
            });
          }
        } else if (job.type === 'credentials') {
          const credentials = this.instanceCredentials.get(job.instanceId);
          if (credentials) {
            this.instanceCredentials.set(job.instanceId, {
              ...credentials,
              pendingAdminPasswordCiphertext: null,
            });
          }
        } else if (job.type === 'domain') {
          const instance = this.instances.get(job.instanceId);
          if (instance) {
            this.instances.set(instance.id, {
              ...instance,
              customDomainStatus: instance.customDomainStatus === 'removing' ? 'removing' : 'failed',
              customDomainError: 'Custom domain operation timed out and exceeded the retry limit',
              updatedAt: now,
            });
          }
        } else if (job.type === 'restore') {
          const instance = this.instances.get(job.instanceId);
          if (instance?.status === 'restoring') {
            this.instances.set(instance.id, {
              ...instance,
              status: 'failed',
              errorMessage: 'Site restore timed out and exceeded the retry limit',
              updatedAt: now,
            });
          }
        }
      } else {
        this.jobs.set(job.id, {
          ...job,
          status: 'queued',
          lockedAt: null,
          nextRunAt: now,
          lastError: 'Provisioning timed out; retrying',
          cleanupBeforeRun: job.type === 'provision',
          updatedAt: now,
        });
        if (job.type === 'provision') {
          const instance = this.instances.get(job.instanceId);
          if (instance && ['provisioning', 'installing', 'configuring'].includes(instance.status)) {
            this.instances.set(instance.id, {
              ...instance,
              status: 'queued',
              errorMessage: 'Provisioning timed out; retrying',
              updatedAt: now,
            });
          }
        } else if (job.type === 'restore') {
          const instance = this.instances.get(job.instanceId);
          if (instance?.status === 'restoring') {
            this.instances.set(instance.id, {
              ...instance,
              errorMessage: 'Site restore timed out; retrying',
              updatedAt: now,
            });
          }
        }
      }
      recovered += 1;
    }
    return recovered;
  }

  async completeProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'provision' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: 'succeeded',
      lockedAt: null,
      lastError: null,
      cleanupBeforeRun: false,
      updatedAt: new Date(),
    });
    this.instances.set(instanceId, {
      ...instance,
      status: 'ready',
      errorMessage: null,
      updatedAt: new Date(),
    });
    return true;
  }

  async completeInstanceCredentialChange(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const credentials = this.instanceCredentials.get(instanceId);
    if (
      !job || job.type !== 'credentials' || job.status !== 'running' ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime() ||
      !credentials?.pendingAdminPasswordCiphertext
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: 'succeeded',
      lockedAt: null,
      lastError: null,
      updatedAt: new Date(),
    });
    this.instanceCredentials.set(instanceId, {
      adminPasswordCiphertext: credentials.pendingAdminPasswordCiphertext,
      pendingAdminPasswordCiphertext: null,
    });
    return true;
  }

  async recordInstanceCredentialChangeFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (
      !job || job.type !== 'credentials' || job.status !== 'running' ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      lastError: error,
      updatedAt: new Date(),
    });
    if (exhausted) {
      const credentials = this.instanceCredentials.get(instanceId);
      if (credentials) {
        this.instanceCredentials.set(instanceId, {
          ...credentials,
          pendingAdminPasswordCiphertext: null,
        });
      }
    }
    return true;
  }

  async recordProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean> {
    const job = this.jobs.get(jobId);
    const instance = this.instances.get(instanceId);
    if (
      !job || job.type !== 'provision' || job.status !== 'running' || !instance ||
      job.attempts !== claim.attempts || job.lockedAt?.getTime() !== claim.lockedAt.getTime()
    ) return false;
    const now = new Date();
    this.jobs.set(jobId, {
      ...job,
      status: exhausted ? 'failed' : 'queued',
      lockedAt: null,
      nextRunAt: exhausted ? job.nextRunAt : nextRunAt,
      cleanupBeforeRun: true,
      lastError: error,
      updatedAt: now,
    });
    this.instances.set(instanceId, {
      ...instance,
      status: exhausted ? 'failed' : 'queued',
      errorMessage: error,
      updatedAt: now,
    });
    return true;
  }

  async completeJob(id: string): Promise<ProvisioningJob> {
    return this.patchJob(id, { status: 'succeeded', lockedAt: null, lastError: null });
  }

  async rescheduleJob(id: string, nextRunAt: Date, error: string | null): Promise<ProvisioningJob> {
    return this.patchJob(id, { status: 'queued', lockedAt: null, nextRunAt, lastError: error });
  }

  async failJob(id: string, error: string): Promise<ProvisioningJob> {
    return this.patchJob(id, { status: 'failed', lockedAt: null, lastError: error });
  }

  private async patchJob(id: string, patch: Partial<ProvisioningJob>): Promise<ProvisioningJob> {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`Job not found: ${id}`);
    const updated = { ...job, ...patch, updatedAt: new Date() };
    this.jobs.set(id, updated);
    return updated;
  }

  async findJobById(id: string): Promise<ProvisioningJob | null> {
    return this.jobs.get(id) ?? null;
  }

  async findLatestJobForInstance(instanceId: string): Promise<ProvisioningJob | null> {
    const jobs = [...this.jobs.values()]
      .filter((j) => j.instanceId === instanceId)
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          b.id.localeCompare(a.id),
      );
    return jobs[0] ?? null;
  }

  async listAllJobs(): Promise<ProvisioningJob[]> {
    return [...this.jobs.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async resetJobForRetry(instanceId: string, maxAttempts: number): Promise<ProvisioningJob> {
    const latest = await this.findLatestJobForInstance(instanceId);
    const now = new Date();
    if (!latest) {
      return this.createJob({ instanceId, maxAttempts });
    }
    return this.patchJob(latest.id, {
      status: 'queued',
      type: 'provision',
      siteBackupId: null,
      rollbackSiteBackupId: null,
      attempts: 0,
      maxAttempts,
      nextRunAt: now,
      lockedAt: null,
      lastError: null,
      cleanupBeforeRun: true,
    });
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    accessToken: string | null;
    refreshToken: string | null;
    expiresAt: Date;
  }): Promise<Session> {
    const session: Session = {
      id: this.nextId('ses'),
      tokenHash: input.tokenHash,
      userId: input.userId,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      expiresAt: input.expiresAt,
      createdAt: new Date(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  async findSessionByTokenHash(tokenHash: string): Promise<Session | null> {
    for (const s of this.sessions.values()) if (s.tokenHash === tokenHash) return s;
    return null;
  }

  async updateSessionTokens(
    id: string,
    tokens: { accessToken: string | null; refreshToken: string | null; expiresAt: Date },
  ): Promise<void> {
    const session = this.sessions.get(id);
    if (session) this.sessions.set(id, { ...session, ...tokens });
  }

  async deleteSession(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  async deleteSessionsByUser(userId: string): Promise<void> {
    for (const [id, s] of this.sessions) if (s.userId === userId) this.sessions.delete(id);
  }

  async deleteExpiredSessions(now: Date): Promise<number> {
    let n = 0;
    for (const [id, s] of this.sessions) {
      if (s.expiresAt.getTime() <= now.getTime()) {
        this.sessions.delete(id);
        n += 1;
      }
    }
    return n;
  }

  async createOAuthTransaction(tx: OAuthTransaction): Promise<void> {
    this.oauthTransactions.set(tx.state, tx);
  }

  async consumeOAuthTransaction(state: string, now: Date): Promise<OAuthTransaction | null> {
    const tx = this.oauthTransactions.get(state);
    if (!tx) return null;
    this.oauthTransactions.delete(state);
    if (tx.expiresAt.getTime() <= now.getTime()) return null;
    return tx;
  }

  async deleteExpiredOAuthTransactions(now: Date): Promise<number> {
    let n = 0;
    for (const [state, tx] of this.oauthTransactions) {
      if (tx.expiresAt.getTime() <= now.getTime()) {
        this.oauthTransactions.delete(state);
        n += 1;
      }
    }
    return n;
  }

  async recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    this.audits.push({ ...entry, id: this.nextId('aud'), createdAt: new Date() });
  }

  async listAudit(limit: number): Promise<AuditLogEntry[]> {
    return this.audits.slice(-limit).reverse();
  }

  async createBackup(input: {
    label: string | null;
    createdByUserId: string | null;
    schemaVersion: number;
    counts: Record<string, number>;
    payload: PlatformSnapshot;
  }): Promise<BackupSnapshotMeta> {
    const snapshot: BackupSnapshot = {
      id: this.nextId('bak'),
      label: input.label,
      schemaVersion: input.schemaVersion,
      createdByUserId: input.createdByUserId,
      counts: input.counts,
      payload: input.payload,
      createdAt: new Date(),
    };
    this.backups.push(snapshot);
    const { payload: _payload, ...meta } = snapshot;
    return meta;
  }

  async listBackups(): Promise<BackupSnapshotMeta[]> {
    return [...this.backups]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(({ payload: _payload, ...meta }) => meta);
  }

  async findBackupById(id: string): Promise<BackupSnapshot | null> {
    return this.backups.find((b) => b.id === id) ?? null;
  }

  async deleteBackup(id: string): Promise<void> {
    this.backups = this.backups.filter((b) => b.id !== id);
  }
}
