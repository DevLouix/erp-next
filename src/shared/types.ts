export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  oauthSubject: string;
  email: string;
  name: string | null;
  role: UserRole;
  disabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type InstanceStatus =
  | 'queued'
  | 'provisioning'
  | 'installing'
  | 'configuring'
  | 'ready'
  | 'failed'
  | 'deleting';

export type CustomDomainStatus =
  | 'pending'
  | 'verified'
  | 'configuring'
  | 'active'
  | 'removing'
  | 'failed';

export type JobType =
  | 'provision'
  | 'delete'
  | 'backup'
  | 'restore'
  | 'credentials'
  | 'domain'
  | 'install-app'
  | 'website-provision'
  | 'website-publish'
  | 'website-sync'
  | 'website-domain'
  | 'website-domain-alias';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export type ErpAppId =
  | 'erpnext'
  | 'hrms'
  | 'payments'
  | 'webshop'
  | 'helpdesk'
  | 'lms'
  | 'insights'
  | 'posawesome';

export type ScalingTier = 'starter' | 'growth' | 'enterprise';

export interface InstanceResources {
  tier: ScalingTier;
  workers: number;
  maxConnections: number;
  storageQuotaGb: number;
  storageUsedGb: number;
}

export interface Instance {
  id: string;
  ownerUserId: string;
  companyName: string;
  siteName: string;
  hostname: string;
  url: string;
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainStatus: CustomDomainStatus | null;
  customDomainCreatedAt: string | null;
  customDomainVerifiedAt: string | null;
  customDomainError: string | null;
  status: InstanceStatus;
  errorMessage: string | null;
  idempotencyKey: string | null;
  hasCredentials: boolean;
  hasPendingCredentials: boolean;
  installedApps: ErpAppId[];
  resources: InstanceResources;
  createdAt: string;
  updatedAt: string;
}

export interface ProvisioningJob {
  id: string;
  instanceId: string;
  type: JobType;
  siteBackupId: string | null;
  rollbackSiteBackupId: string | null;
  aliasId: string | null;
  appId?: ErpAppId | null;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lockedAt: string | null;
  cleanupBeforeRun: boolean;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WebsiteTemplateId =
  | 'saas-platform'
  | 'luxury-editorial'
  | 'retail-commerce'
  | 'professional-services'
  | 'modern-manufacturing'
  | 'consulting-studio'
  | 'hospitality-venue'
  | 'docs-changelog';

export type WebsiteThemePreset =
  | 'editorial-light'
  | 'executive-slate'
  | 'warm-stone'
  | 'high-contrast'
  | 'obsidian-noir'
  | 'midnight-emerald'
  | 'nordic-frost'
  | 'cobalt-studio';

export type WebsiteFontPairing =
  | 'jakarta-dm'
  | 'playfair-source'
  | 'manrope-mono'
  | 'bricolage-public'
  | 'outfit-jakarta'
  | 'cormorant-dm';

export type WebsiteHeaderStyle = 'sticky' | 'minimal' | 'static';
export type WebsiteTrailingSlashMode = 'ignore' | 'strip' | 'append';
export type WebsiteCornerRadius = 'sharp' | 'balanced' | 'soft';
export type WebsiteButtonStyle = 'pill' | 'rounded' | 'square';
export type WebsiteBlockSurface = 'default' | 'muted' | 'contrast' | 'accent';
export type WebsiteBlockAlign = 'left' | 'center';

export interface WebsiteNavLink {
  label: string;
  href: string;
  external?: boolean;
}

export interface WebsiteRedirectRule {
  id: string;
  sourcePath: string;
  targetUrl: string;
  statusCode: 301 | 302;
  enabled: boolean;
  preserveQuery: boolean;
}

export interface WebsiteSiteSettings {
  homePageSlug: string;
  themePreset: WebsiteThemePreset;
  fontPairing: WebsiteFontPairing;
  headerStyle: WebsiteHeaderStyle;
  showHeaderCta: boolean;
  headerCtaLabel: string;
  headerCtaHref: string;
  customNavLinks: WebsiteNavLink[];
  footerText: string;
  footerLinks: WebsiteNavLink[];
  faviconUrl: string;
  ogImageUrl: string;
  searchEngineIndexing: boolean;
  trailingSlashMode: WebsiteTrailingSlashMode;
  announcementEnabled: boolean;
  announcementText: string;
  announcementHref: string;
  analyticsId: string;
  customCss: string;
  cornerRadius?: WebsiteCornerRadius;
  buttonStyle?: WebsiteButtonStyle;
}

export type WebsiteBlockType =
  | 'hero'
  | 'bento-grid'
  | 'product-showcase'
  | 'gallery'
  | 'feature-grid'
  | 'split-content'
  | 'stats'
  | 'comparison-table'
  | 'timeline'
  | 'pricing'
  | 'testimonials'
  | 'case-studies'
  | 'team'
  | 'logo-strip'
  | 'video-embed'
  | 'faq'
  | 'newsletter'
  | 'cta'
  | 'contact'
  | 'custom-content';

export type WebsiteStatus = 'draft' | 'publishing' | 'published' | 'failed';
export type WebsiteSiteStatus = 'queued' | 'provisioning' | 'ready' | 'failed';

export interface WebsiteBlockItem {
  title: string;
  body: string;
  meta: string;
  badge?: string;
  imageUrl?: string;
  href?: string;
  ctaLabel?: string;
  highlighted?: boolean;
}

export interface WebsiteBlock {
  id: string;
  type: WebsiteBlockType;
  eyebrow: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaHref: string;
  imageUrl: string;
  imageAlt: string;
  customHtml: string;
  customCss: string;
  items: WebsiteBlockItem[];
  variant?: string;
  surface?: WebsiteBlockSurface;
  align?: WebsiteBlockAlign;
  secondaryCtaLabel?: string;
  secondaryCtaHref?: string;
  embedUrl?: string;
}

export interface WebsitePage {
  id: string;
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  blocks: WebsiteBlock[];
}

export interface WebsiteDomainAlias {
  id: string;
  websiteId: string;
  domain: string;
  verificationToken: string;
  status: CustomDomainStatus;
  createdAt: string;
  verifiedAt: string | null;
  error: string | null;
}

export interface Website {
  id: string;
  instanceId: string;
  siteName: string;
  hostname: string;
  siteStatus: WebsiteSiteStatus;
  siteError: string | null;
  slug: string;
  templateId: WebsiteTemplateId;
  title: string;
  tagline: string;
  accentColor: string;
  logoUrl: string;
  status: WebsiteStatus;
  pages: WebsitePage[];
  siteSettings: WebsiteSiteSettings;
  redirects: WebsiteRedirectRule[];
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainStatus: CustomDomainStatus | null;
  customDomainCreatedAt: string | null;
  customDomainVerifiedAt: string | null;
  customDomainError: string | null;
  domainAliases: WebsiteDomainAlias[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type SiteBackupStatus = 'queued' | 'running' | 'completed' | 'failed';
export type SiteBackupPartKind = 'database' | 'public-files' | 'private-files' | 'site-config';

export interface SiteBackupPart {
  kind: SiteBackupPartKind;
  relativePath: string;
  sizeBytes: number;
  s3ObjectKey?: string;
}

export interface SiteBackup {
  id: string;
  siteName: string;
  hostname: string;
  status: SiteBackupStatus;
  parts: SiteBackupPart[];
  createdByUserId: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface SiteBackupSettings {
  automaticEnabled: boolean;
  intervalHours: 24 | 168;
  nextRunAt: string | null;
  s3Endpoint: string | null;
  s3Bucket: string | null;
  s3Region: string | null;
  s3CredentialsConfigured: boolean;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export const BACKUP_SCHEMA_VERSION = 6;

export interface PlatformSnapshot {
  app: 'erp-next-platform';
  schemaVersion: number;
  exportedAt: string;
  users: Array<{
    id: string;
    oauthSubject: string;
    email: string;
    name: string | null;
    role: UserRole;
    disabled: boolean;
    createdAt: string;
  }>;
  instances: Array<{
    id: string;
    ownerUserId: string;
    companyName: string;
    siteName: string;
    hostname: string;
    customDomain: string | null;
    status: InstanceStatus;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  jobs: Array<{
    id: string;
    instanceId: string;
    type: JobType;
    status: JobStatus;
    attempts: number;
    maxAttempts: number;
    nextRunAt: string;
    lastError: string | null;
  }>;
  websites: Array<{
    instanceSiteName: string;
    templateId: WebsiteTemplateId;
    title: string;
    tagline: string;
    accentColor: string;
    logoUrl: string;
    status: WebsiteStatus;
    pages: WebsitePage[];
    siteSettings?: WebsiteSiteSettings;
    redirects?: WebsiteRedirectRule[];
    customDomain: string | null;
    domainAliases: string[];
  }>;
}

export interface BackupSnapshotMeta {
  id: string;
  label: string | null;
  schemaVersion: number;
  createdByUserId: string | null;
  counts: Record<string, number>;
  createdAt: string;
}

export interface BackupSnapshot extends BackupSnapshotMeta {
  payload: PlatformSnapshot;
}

export interface ImportSummary {
  dryRun: boolean;
  usersCreated: number;
  usersUpdated: number;
  instancesCreated: number;
  instancesUpdated: number;
  websitesSynced: number;
  warnings: string[];
}

export type DomainEventType =
  | 'instance.created'
  | 'instance.status_changed'
  | 'instance.updated'
  | 'instance.app_install_queued'
  | 'instance.app_installed'
  | 'instance.scaled'
  | 'instance.credentials_revealed'
  | 'instance.credentials_queued'
  | 'instance.credentials_rotated'
  | 'instance.domain_requested'
  | 'instance.domain_verified'
  | 'instance.domain_active'
  | 'instance.domain_removed'
  | 'instance.delete_queued'
  | 'instance.deleted'
  | 'instance.retried'
  | 'instance.stopped'
  | 'website.created'
  | 'website.provisioned'
  | 'website.updated'
  | 'website.redirects_updated'
  | 'website.inquiry_submitted'
  | 'website.published'
  | 'website.domain_updated'
  | 'website.alias_added'
  | 'website.alias_removed'
  | 'backup.queued'
  | 'backup.completed'
  | 'backup.failed'
  | 'backup.restore_queued'
  | 'backup.restored'
  | 'backup.settings_updated'
  | 'snapshot.created'
  | 'snapshot.imported'
  | 'webhook.created'
  | 'webhook.dispatched'
  | 'storage.uploaded'
  | 'storage.updated'
  | 'storage.deleted'
  | 'storage.synced_to_frappe'
  | 'user.role_changed'
  | 'user.disabled_changed'
  | 'job.claimed'
  | 'job.completed'
  | 'job.retried'
  | 'job.failed';

export type StorageScope = 'workspace' | 'website' | 'platform';
export type StorageVisibility = 'public' | 'private';
export type StorageFolder = 'media' | 'documents' | 'brand' | 'archives' | 'general';
export type StorageBackendKind = 's3' | 'local';

export interface StorageObject {
  id: string;
  scope: StorageScope;
  instanceId: string | null;
  websiteId: string | null;
  ownerUserId: string;
  folder: StorageFolder;
  visibility: StorageVisibility;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  backend: StorageBackendKind;
  storageKey: string;
  publicUrl: string | null;
  downloadUrl: string;
  frappeFileUrl: string | null;
  frappeSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StorageSummary {
  backend: StorageBackendKind;
  s3Configured: boolean;
  s3Bucket: string | null;
  s3Endpoint: string | null;
  localRootConfigured: boolean;
  maxFileBytes: number;
  totalObjects: number;
  totalBytes: number;
  publicObjects: number;
  frappeSyncedObjects: number;
}

export interface FrappeSiteFileEntry {
  name: string;
  visibility: 'public' | 'private';
  sizeBytes: number;
  updatedAt: string;
  siteUrl: string;
}

export interface WebhookSubscription {
  id: string;
  name: string;
  url: string;
  events: string[];
  active: boolean;
  signingSecretPreview: string;
  deliveryCount: number;
  lastDeliveredAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
}

export interface DomainEvent {
  id: string;
  type: DomainEventType;
  module: string;
  actorUserId: string | null;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

export interface ModuleMetadata {
  id: string;
  name: string;
  boundary: string;
  repository: string;
  handlers: string[];
  subscribesTo: string[];
  publishes: string[];
  status: 'healthy' | 'degraded';
  metrics: Record<string, number | string>;
}

export interface ArchitectureOverview {
  platformVersion: string;
  baseDomain: string;
  workerStatus: 'running' | 'idle';
  queueDepth: number;
  activeJobs: number;
  completedJobs: number;
  failedJobs: number;
  totalEventsEmitted: number;
  modules: ModuleMetadata[];
  recentEvents: DomainEvent[];
}

export type AuthMode = 'truemoi-oauth' | 'operator-session';

export interface AuthStatusResponse {
  authMode: AuthMode;
  authenticated: boolean;
  user: User | null;
  loginUrl: string | null;
  baseDomain: string;
  passcodeRequired?: boolean;
  adminClaimed?: boolean;
}

