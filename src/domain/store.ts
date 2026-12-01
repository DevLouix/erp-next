import type {
  AuditLogEntry,
  EncryptedSiteBackupCredentials,
  EncryptedInstanceCredentials,
  BackupSnapshot,
  BackupSnapshotMeta,
  CreateInstanceInput,
  CreateJobInput,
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

/**
 * The persistence boundary.
 *
 * The application depends only on this interface, which lets tests run against
 * an in-memory implementation while production uses PostgreSQL via Prisma.
 *
 * `claimNextJob` is the one method with concurrency semantics: it must claim a
 * single due job atomically and safely even when several workers run at once.
 */
export interface Store {
  // Users
  findUserByOauthSubject(oauthSubject: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  createUser(input: {
    oauthSubject: string;
    email: string;
    name: string | null;
    role: UserRole;
  }): Promise<User>;
  updateUser(
    id: string,
    patch: Partial<{ email: string; name: string | null; role: UserRole; disabled: boolean }>,
  ): Promise<User>;
  listUsers(): Promise<User[]>;
  countUsers(): Promise<number>;

  // Instances
  createInstance(input: CreateInstanceInput): Promise<Instance>;
  findInstanceById(id: string): Promise<Instance | null>;
  findInstanceByOwnerAndIdempotencyKey(
    ownerUserId: string,
    idempotencyKey: string,
  ): Promise<Instance | null>;
  findInstanceBySiteName(siteName: string): Promise<Instance | null>;
  findInstanceByHostname(hostname: string): Promise<Instance | null>;
  findInstanceByCustomDomain(domain: string): Promise<Instance | null>;
  findInstanceCredentials(instanceId: string): Promise<EncryptedInstanceCredentials | null>;
  queueInstanceCredentialChange(
    instanceId: string,
    passwordCiphertext: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob>;
  listInstancesByOwner(ownerUserId: string): Promise<Instance[]>;
  listAllInstances(): Promise<Instance[]>;
  updateInstance(
    id: string,
    patch: Partial<{
      companyName: string;
      status: InstanceStatus;
      errorMessage: string | null;
      customDomain: string | null;
      customDomainVerificationToken: string | null;
      customDomainStatus: Instance['customDomainStatus'];
      customDomainCreatedAt: Date | null;
      customDomainVerifiedAt: Date | null;
      customDomainError: string | null;
    }>,
  ): Promise<Instance>;
  queueCustomDomainJob(
    instanceId: string,
    patch: Partial<Pick<Instance, 'customDomainStatus' | 'customDomainVerifiedAt' | 'customDomainError'>>,
    maxAttempts: number,
  ): Promise<ProvisioningJob>;
  completeCustomDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean>;
  recordCustomDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  // Public websites
  createWebsite(
    input: Pick<Website, 'instanceId' | 'siteName' | 'hostname' | 'slug' | 'templateId' | 'title' | 'pages'>,
    maxAttempts: number,
  ): Promise<Website>;
  queueWebsiteProvisioningJob(instanceId: string, maxAttempts: number): Promise<ProvisioningJob>;
  completeWebsiteProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean>;
  recordWebsiteProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  queueWebsitePublishJob(
    instanceId: string,
    patch: WebsitePatch,
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<Website>;
  completeWebsitePublishJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean>;
  recordWebsitePublishFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  findWebsiteById(id: string): Promise<Website | null>;
  findWebsiteByInstanceId(instanceId: string): Promise<Website | null>;
  findWebsiteBySlug(slug: string): Promise<Website | null>;
  findWebsiteByCustomDomain(domain: string): Promise<Website | null>;
  listWebsiteDomainAliases(websiteId: string): Promise<WebsiteDomainAlias[]>;
  findWebsiteDomainAliasByDomain(domain: string): Promise<WebsiteDomainAlias | null>;
  findWebsiteDomainAliasForOperation(instanceId: string): Promise<WebsiteDomainAlias | null>;
  createWebsiteDomainAlias(
    websiteId: string,
    domain: string,
    verificationToken: string,
    expectedVersion: number,
  ): Promise<WebsiteDomainAlias>;
  deleteWebsiteDomainAlias(id: string, expectedVersion: number): Promise<void>;
  queueWebsiteDomainAliasJob(
    instanceId: string,
    aliasId: string,
    status: 'configuring' | 'removing',
    expectedVersion: number,
    maxAttempts: number,
  ): Promise<ProvisioningJob>;
  completeWebsiteDomainAliasJob(
    jobId: string,
    instanceId: string,
    aliasId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean>;
  recordWebsiteDomainAliasFailure(
    jobId: string,
    instanceId: string,
    aliasId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  listWebsites(): Promise<Website[]>;
  updateWebsite(id: string, patch: WebsitePatch, expectedVersion?: number): Promise<Website>;
  queueWebsiteDomainJob(
    instanceId: string,
    patch: WebsitePatch,
    maxAttempts: number,
  ): Promise<ProvisioningJob>;
  completeWebsiteDomainJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    removing: boolean,
  ): Promise<boolean>;
  recordWebsiteDomainFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  queueInstanceDeletion(instanceId: string, maxAttempts: number): Promise<ProvisioningJob>;
  stopProvisioning(instanceId: string, error: string): Promise<boolean>;
  deleteInstance(id: string): Promise<void>;
  queueSiteBackup(instance: Instance, actorUserId: string, maxAttempts: number): Promise<SiteBackup>;
  queueSiteRestore(
    instance: Instance,
    sourceBackupId: string,
    actorUserId: string,
    maxAttempts: number,
  ): Promise<ProvisioningJob>;
  createSiteBackupRecord(
    siteName: string,
    hostname: string,
    actorUserId: string | null,
  ): Promise<SiteBackup>;
  updateSiteBackup(
    id: string,
    patch: Partial<{
      status: SiteBackup['status'];
      parts: SiteBackupPart[];
      errorMessage: string | null;
      completedAt: Date | null;
    }>,
  ): Promise<SiteBackup>;
  findSiteBackup(id: string): Promise<SiteBackup | null>;
  listSiteBackups(siteName: string): Promise<SiteBackup[]>;
  listSiteBackupsByOwner(ownerUserId: string): Promise<SiteBackup[]>;
  listAllSiteBackups(): Promise<SiteBackup[]>;
  getSiteBackupSettings(): Promise<SiteBackupSettings>;
  updateSiteBackupSettings(
    settings: Pick<
      SiteBackupSettings,
      'automaticEnabled' | 'intervalHours' | 's3Endpoint' | 's3Bucket' | 's3Region'
    >,
    now: Date,
    credentials?: EncryptedSiteBackupCredentials | null,
  ): Promise<SiteBackupSettings>;
  getSiteBackupCredentials(): Promise<EncryptedSiteBackupCredentials | null>;
  queueScheduledSiteBackups(now: Date, maxAttempts: number): Promise<number>;
  /** Create or update an instance by its (unique) site name — used by restore. */
  importInstance(input: ImportInstanceInput): Promise<Instance>;

  // Provisioning jobs
  createJob(input: CreateJobInput): Promise<ProvisioningJob>;
  claimNextJob(now: Date): Promise<ProvisioningJob | null>;
  recoverStaleJobs(now: Date, lockTimeoutMs: number): Promise<number>;
  completeProvisioningJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean>;
  completeInstanceCredentialChange(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean>;
  completeSiteRestoreJob(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
  ): Promise<boolean>;
  recordSiteRestoreFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
    rollbackSucceeded: boolean,
  ): Promise<boolean>;
  recordInstanceCredentialChangeFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  recordProvisioningFailure(
    jobId: string,
    instanceId: string,
    claim: { attempts: number; lockedAt: Date },
    exhausted: boolean,
    nextRunAt: Date,
    error: string,
  ): Promise<boolean>;
  completeJob(id: string): Promise<ProvisioningJob>;
  rescheduleJob(id: string, nextRunAt: Date, error: string | null): Promise<ProvisioningJob>;
  failJob(id: string, error: string): Promise<ProvisioningJob>;
  findJobById(id: string): Promise<ProvisioningJob | null>;
  findLatestJobForInstance(instanceId: string): Promise<ProvisioningJob | null>;
  listAllJobs(): Promise<ProvisioningJob[]>;
  resetJobForRetry(instanceId: string, maxAttempts: number): Promise<ProvisioningJob>;

  // Sessions
  createSession(input: {
    tokenHash: string;
    userId: string;
    accessToken: string | null;
    refreshToken: string | null;
    expiresAt: Date;
  }): Promise<Session>;
  findSessionByTokenHash(tokenHash: string): Promise<Session | null>;
  updateSessionTokens(
    id: string,
    tokens: { accessToken: string | null; refreshToken: string | null; expiresAt: Date },
  ): Promise<void>;
  deleteSession(id: string): Promise<void>;
  deleteSessionsByUser(userId: string): Promise<void>;
  deleteExpiredSessions(now: Date): Promise<number>;

  // OAuth transactions
  createOAuthTransaction(tx: OAuthTransaction): Promise<void>;
  consumeOAuthTransaction(state: string, now: Date): Promise<OAuthTransaction | null>;
  deleteExpiredOAuthTransactions(now: Date): Promise<number>;

  // Audit
  recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void>;
  listAudit(limit: number): Promise<AuditLogEntry[]>;

  // Backups
  createBackup(input: {
    label: string | null;
    createdByUserId: string | null;
    schemaVersion: number;
    counts: Record<string, number>;
    payload: PlatformSnapshot;
  }): Promise<BackupSnapshotMeta>;
  listBackups(): Promise<BackupSnapshotMeta[]>;
  findBackupById(id: string): Promise<BackupSnapshot | null>;
  deleteBackup(id: string): Promise<void>;
}
