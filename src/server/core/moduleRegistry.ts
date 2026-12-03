import type { ModuleMetadata } from '../../shared/types.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

export async function collectModuleMetadata(uow: UnitOfWork): Promise<ModuleMetadata[]> {
  const [users, instances, jobs, websites, backups, audits] = await Promise.all([
    uow.users.list(),
    uow.instances.listAll(),
    uow.jobs.listAll(),
    uow.websites.listAll(),
    uow.backups.listAllSiteBackups(),
    uow.audit.list(500),
  ]);

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
  const failedJobs = jobs.filter((j) => j.status === 'failed').length;
  const publishedWebsites = websites.filter((w) => w.status === 'published').length;
  const readyInstances = instances.filter((i) => i.status === 'ready').length;

  return [
    {
      id: 'identity',
      name: 'Identity & RBAC',
      boundary: 'src/server/services/adminService.ts',
      repository: 'UserRepository',
      handlers: ['RoleGuard', 'SessionContext', 'OriginCsrfMiddleware'],
      subscribesTo: [],
      publishes: ['user.role_changed', 'user.disabled_changed'],
      status: 'healthy',
      metrics: {
        users: users.length,
        admins: users.filter((u) => u.role === 'admin').length,
      },
    },
    {
      id: 'instances',
      name: 'Tenant Workspaces',
      boundary: 'src/server/services/instanceService.ts',
      repository: 'InstanceRepository',
      handlers: ['IdempotencyResolver', 'CredentialVault', 'CustomDomainDnsVerifier'],
      subscribesTo: ['job.completed', 'job.failed'],
      publishes: [
        'instance.created',
        'instance.status_changed',
        'instance.credentials_rotated',
        'instance.domain_verified',
        'instance.delete_queued',
      ],
      status: 'healthy',
      metrics: {
        totalWorkspaces: instances.length,
        readyWorkspaces: readyInstances,
      },
    },
    {
      id: 'provisioning',
      name: 'Job Worker & Strategy Pipeline',
      boundary: 'src/server/provisioning/worker.ts',
      repository: 'JobQueueRepository',
      handlers: [
        'ProvisionInstanceHandler',
        'DeleteInstanceHandler',
        'BackupSiteHandler',
        'RestoreSiteHandler',
        'RotateCredentialsHandler',
        'ConfigureDomainHandler',
        'WebsiteProvisionHandler',
        'WebsitePublishHandler',
      ],
      subscribesTo: [],
      publishes: ['job.claimed', 'job.completed', 'job.retried', 'job.failed'],
      status: failedJobs > 3 ? 'degraded' : 'healthy',
      metrics: {
        activeQueue: activeJobs,
        totalJobsProcessed: jobs.length,
      },
    },
    {
      id: 'websites',
      name: 'ERP Website Builder',
      boundary: 'src/server/services/websiteService.ts',
      repository: 'WebsiteRepository',
      handlers: ['TemplateEngine', 'OptimisticVersionGuard', 'AliasDomainVerifier'],
      subscribesTo: ['instance.deleted'],
      publishes: [
        'website.created',
        'website.provisioned',
        'website.updated',
        'website.published',
        'website.alias_added',
      ],
      status: 'healthy',
      metrics: {
        totalSites: websites.length,
        publishedSites: publishedWebsites,
      },
    },
    {
      id: 'backups',
      name: 'Backups & Disaster Recovery',
      boundary: 'src/server/services/backupService.ts',
      repository: 'BackupRepository',
      handlers: ['SiteBackupEngine', 'RollbackRestoreGuard', 'PlatformSnapshotCodec'],
      subscribesTo: [],
      publishes: [
        'backup.queued',
        'backup.completed',
        'backup.restored',
        'snapshot.created',
        'snapshot.imported',
      ],
      status: 'healthy',
      metrics: {
        siteBackups: backups.length,
        completedBackups: backups.filter((b) => b.status === 'completed').length,
      },
    },
    {
      id: 'storage',
      name: 'Object & Media Storage Vault',
      boundary: 'src/server/services/storageService.ts',
      repository: 'S3 + Confined Volume + Frappe Files',
      handlers: ['StorageUploadPipeline', 'PublicMediaCDN', 'FrappeSiteFileBridge'],
      subscribesTo: [],
      publishes: ['storage.uploaded', 'storage.updated', 'storage.deleted', 'storage.synced_to_frappe'],
      status: 'healthy',
      metrics: {
        driver: 'Hybrid S3 / Disk',
      },
    },
    {
      id: 'governance',
      name: 'Audit & Observability',
      boundary: 'src/server/services/adminService.ts',
      repository: 'AuditRepository',
      handlers: ['AuditEventSubscriber', 'ReadinessProbe'],
      subscribesTo: ['*'],
      publishes: [],
      status: 'healthy',
      metrics: {
        auditEntries: audits.length,
      },
    },
  ];
}
