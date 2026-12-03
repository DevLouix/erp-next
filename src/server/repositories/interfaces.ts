import type {
  AuditLogEntry,
  BackupSnapshot,
  BackupSnapshotMeta,
  CustomDomainStatus,
  ErpAppId,
  Instance,
  InstanceResources,
  InstanceStatus,
  JobType,
  PlatformSnapshot,
  ProvisioningJob,
  SiteBackup,
  SiteBackupPart,
  SiteBackupSettings,
  User,
  UserRole,
  WebhookSubscription,
  Website,
  WebsiteDomainAlias,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
  WebsiteSiteStatus,
  WebsiteStatus,
  WebsiteTemplateId,
} from '../../shared/types.js';

export interface InstanceCredentialRecord {
  adminPasswordCiphertext: string | null;
  pendingAdminPasswordCiphertext: string | null;
}

export interface CreateInstanceData {
  ownerUserId: string;
  companyName: string;
  siteName: string;
  hostname: string;
  adminPasswordCiphertext: string;
  idempotencyKey: string | null;
}

export interface UpdateInstanceData {
  companyName?: string;
  status?: InstanceStatus;
  errorMessage?: string | null;
  customDomain?: string | null;
  customDomainVerificationToken?: string | null;
  customDomainStatus?: CustomDomainStatus | null;
  customDomainCreatedAt?: string | null;
  customDomainVerifiedAt?: string | null;
  customDomainError?: string | null;
  adminPasswordCiphertext?: string | null;
  pendingAdminPasswordCiphertext?: string | null;
  installedApps?: ErpAppId[];
  resources?: InstanceResources;
}

export interface CreateJobData {
  instanceId: string;
  type: JobType;
  maxAttempts: number;
  siteBackupId?: string | null;
  rollbackSiteBackupId?: string | null;
  aliasId?: string | null;
  appId?: ErpAppId | null;
  cleanupBeforeRun?: boolean;
}

export interface CreateWebsiteData {
  instanceId: string;
  siteName: string;
  hostname: string;
  slug: string;
  templateId: WebsiteTemplateId;
  title: string;
  tagline?: string;
  accentColor: string;
  pages: WebsitePage[];
  siteSettings?: WebsiteSiteSettings;
  redirects?: WebsiteRedirectRule[];
}

export interface UpdateWebsiteData {
  title?: string;
  tagline?: string;
  accentColor?: string;
  logoUrl?: string;
  templateId?: WebsiteTemplateId;
  status?: WebsiteStatus;
  siteStatus?: WebsiteSiteStatus;
  siteError?: string | null;
  pages?: WebsitePage[];
  siteSettings?: WebsiteSiteSettings;
  redirects?: WebsiteRedirectRule[];
  customDomain?: string | null;
  customDomainVerificationToken?: string | null;
  customDomainStatus?: CustomDomainStatus | null;
  customDomainCreatedAt?: string | null;
  customDomainVerifiedAt?: string | null;
  customDomainError?: string | null;
}

export interface EncryptedSiteBackupCredentials {
  accessKeyCiphertext: string;
  secretKeyCiphertext: string;
}

export interface UserRepository {
  list(): Promise<User[]>;
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  upsertFromImport(input: {
    id: string;
    oauthSubject: string;
    email: string;
    name: string | null;
    role: UserRole;
    disabled: boolean;
  }): Promise<{ user: User; created: boolean }>;
  setRole(id: string, role: UserRole): Promise<User>;
  setDisabled(id: string, disabled: boolean): Promise<User>;
}

export interface InstanceRepository {
  listAll(): Promise<Instance[]>;
  listByOwner(ownerUserId: string): Promise<Instance[]>;
  findById(id: string): Promise<Instance | null>;
  findBySiteName(siteName: string): Promise<Instance | null>;
  findByOwnerAndIdempotencyKey(ownerUserId: string, key: string): Promise<Instance | null>;
  findCredentials(id: string): Promise<InstanceCredentialRecord | null>;
  create(data: CreateInstanceData): Promise<Instance>;
  update(id: string, patch: UpdateInstanceData): Promise<Instance>;
  delete(id: string): Promise<void>;
}

export interface JobQueueRepository {
  listAll(): Promise<ProvisioningJob[]>;
  listByInstance(instanceId: string): Promise<ProvisioningJob[]>;
  findById(id: string): Promise<ProvisioningJob | null>;
  findLatestForInstance(instanceId: string): Promise<ProvisioningJob | null>;
  enqueue(data: CreateJobData): Promise<ProvisioningJob>;
  claimNext(now: Date): Promise<ProvisioningJob | null>;
  recoverStale(now: Date, lockTimeoutMs: number): Promise<number>;
  markCompleted(id: string): Promise<ProvisioningJob>;
  reschedule(id: string, nextRunAt: Date, error: string | null): Promise<ProvisioningJob>;
  markFailed(id: string, error: string): Promise<ProvisioningJob>;
}

export interface WebsiteRepository {
  listAll(): Promise<Website[]>;
  findById(id: string): Promise<Website | null>;
  findByInstanceId(instanceId: string): Promise<Website | null>;
  findByCustomDomain(domain: string): Promise<Website | null>;
  create(data: CreateWebsiteData): Promise<Website>;
  update(id: string, patch: UpdateWebsiteData, expectedVersion?: number): Promise<Website>;
  addAlias(websiteId: string, domain: string, token: string): Promise<WebsiteDomainAlias>;
  updateAlias(
    aliasId: string,
    patch: Partial<Pick<WebsiteDomainAlias, 'status' | 'verifiedAt' | 'error'>>,
  ): Promise<WebsiteDomainAlias>;
  removeAlias(websiteId: string, aliasId: string): Promise<void>;
}

export interface BackupRepository {
  listAllSiteBackups(): Promise<SiteBackup[]>;
  listSiteBackupsBySiteName(siteName: string): Promise<SiteBackup[]>;
  listSiteBackupsByOwner(ownerUserId: string): Promise<SiteBackup[]>;
  findSiteBackup(id: string): Promise<SiteBackup | null>;
  createSiteBackup(input: {
    siteName: string;
    hostname: string;
    createdByUserId: string | null;
  }): Promise<SiteBackup>;
  updateSiteBackup(
    id: string,
    patch: Partial<Pick<SiteBackup, 'status' | 'parts' | 'errorMessage' | 'completedAt'>>,
  ): Promise<SiteBackup>;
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
  listSnapshots(): Promise<BackupSnapshotMeta[]>;
  findSnapshot(id: string): Promise<BackupSnapshot | null>;
  createSnapshot(input: {
    label: string | null;
    createdByUserId: string | null;
    schemaVersion: number;
    counts: Record<string, number>;
    payload: PlatformSnapshot;
  }): Promise<BackupSnapshotMeta>;
  deleteSnapshot(id: string): Promise<void>;
}

export interface AuditRepository {
  record(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<AuditLogEntry>;
  list(limit: number): Promise<AuditLogEntry[]>;
}

export interface WebhookRepository {
  list(): Promise<WebhookSubscription[]>;
  findById(id: string): Promise<(WebhookSubscription & { signingSecret: string }) | null>;
  create(input: { name: string; url: string; events: string[]; signingSecret: string }): Promise<WebhookSubscription>;
  recordDelivery(id: string, statusCode: number): Promise<void>;
  toggle(id: string, active: boolean): Promise<WebhookSubscription>;
  delete(id: string): Promise<void>;
}

export interface OAuthTransactionRecord {
  state: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface SessionCreateInput {
  tokenHash: string;
  userId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresAt: Date;
}

export interface SessionRepository {
  createOAuthTransaction(input: OAuthTransactionRecord): Promise<void>;
  consumeOAuthTransaction(state: string, now: Date): Promise<OAuthTransactionRecord | null>;
  deleteExpiredOAuthTransactions(now: Date): Promise<void>;
  createSession(input: SessionCreateInput): Promise<void>;
  findSessionUserByTokenHash(tokenHash: string, now: Date): Promise<User | null>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;
}

/**
 * Unified Unit of Work exposing cleanly separated bounded repositories.
 * Replaces the monolithic 60-method `Store` interface from legacy `src/domain/store.ts`.
 */
export interface UnitOfWork {
  users: UserRepository;
  instances: InstanceRepository;
  jobs: JobQueueRepository;
  websites: WebsiteRepository;
  backups: BackupRepository;
  audit: AuditRepository;
  webhooks: WebhookRepository;
  sessions: SessionRepository;
}
