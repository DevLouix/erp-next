import { randomBytes } from 'node:crypto';
import type {
  BackupSnapshot,
  BackupSnapshotMeta,
  FrappeImportDocBundle,
  FrappeWebPageImportDoc,
  ImportSummary,
  PlatformSnapshot,
  ScopedWebsiteExport,
  ScopedWebsiteExportPayload,
  ScopedWorkspaceExport,
  SiteBackup,
  SiteBackupSettings,
  User,
  Website,
} from '../../shared/types.js';
import { BACKUP_SCHEMA_VERSION } from '../../shared/types.js';
import {
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import { siteBackupSettingsSchema } from '../../shared/validation.js';
import { encryptCredential } from '../core/crypto.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { EncryptedSiteBackupCredentials, UnitOfWork } from '../repositories/interfaces.js';
import { renderFrappeWebsitePage } from '../websites/renderer.js';
import type { InstanceService } from './instanceService.js';
import type { StorageService } from './storageService.js';

export class BackupService {
  private readonly uow: UnitOfWork;
  private readonly instances: InstanceService;
  private readonly eventBus: DomainEventBus;
  private readonly encryptionKey: string;
  private readonly baseDomain: string;
  private readonly maxAttempts: number;

  constructor(
    uow: UnitOfWork,
    instances: InstanceService,
    eventBus: DomainEventBus,
    config: { encryptionKey: string; baseDomain: string; maxAttempts: number },
  ) {
    this.uow = uow;
    this.instances = instances;
    this.eventBus = eventBus;
    this.encryptionKey = config.encryptionKey;
    this.baseDomain = config.baseDomain;
    this.maxAttempts = config.maxAttempts;
  }

  private assertAdmin(user: User): void {
    if (user.role !== 'admin') {
      throw new ForbiddenError('Administrator role required');
    }
  }

  async listSiteBackupsForInstance(user: User, instanceId: string): Promise<SiteBackup[]> {
    const instance = await this.instances.getFor(user, instanceId);
    return this.uow.backups.listSiteBackupsBySiteName(instance.siteName);
  }

  async listVisibleSiteBackups(user: User): Promise<SiteBackup[]> {
    return user.role === 'admin'
      ? this.uow.backups.listAllSiteBackups()
      : this.uow.backups.listSiteBackupsByOwner(user.id);
  }

  async requestSiteBackup(user: User, instanceId: string): Promise<SiteBackup> {
    const instance = await this.instances.getFor(user, instanceId);
    if (instance.status !== 'ready') {
      throw new ValidationError('Backups can only be triggered for ready workspaces');
    }
    const backup = await this.uow.backups.createSiteBackup({
      siteName: instance.siteName,
      hostname: instance.hostname,
      createdByUserId: user.id,
    });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'backup',
      siteBackupId: backup.id,
      maxAttempts: this.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'backup.queued',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'site_backup',
      targetId: backup.id,
      summary: `Queued full Bench backup for ${instance.siteName}`,
      metadata: { siteName: instance.siteName },
    });
    return backup;
  }

  async requestSiteRestore(
    user: User,
    instanceId: string,
    backupId: string,
    confirmSiteName: string,
  ): Promise<void> {
    const instance = await this.instances.getFor(user, instanceId);
    if (instance.status !== 'ready') {
      throw new ValidationError('Workspace must be ready to restore a backup');
    }
    if (confirmSiteName.trim() !== instance.hostname) {
      throw new ValidationError('Confirmation hostname does not match', {
        confirmSiteName: `Type "${instance.hostname}" to confirm restore`,
      });
    }
    const backup = await this.uow.backups.findSiteBackup(backupId);
    if (!backup || backup.siteName !== instance.siteName) {
      throw new NotFoundError('Backup not found for this workspace');
    }
    if (backup.status !== 'completed') {
      throw new ValidationError('Only completed backups can be restored');
    }
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'restore',
      siteBackupId: backup.id,
      maxAttempts: this.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'backup.restore_queued',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Queued restore for ${instance.siteName} from backup ${backup.id}`,
      metadata: { backupId: backup.id },
    });
  }

  async getSiteBackupSettings(user: User): Promise<SiteBackupSettings> {
    this.assertAdmin(user);
    return this.uow.backups.getSiteBackupSettings();
  }

  async updateSiteBackupSettings(user: User, rawInput: unknown): Promise<SiteBackupSettings> {
    this.assertAdmin(user);
    const parsed = siteBackupSettingsSchema.parse(rawInput);

    let credentials: EncryptedSiteBackupCredentials | null | undefined;
    if (parsed.clearS3Credentials) {
      credentials = null;
    } else if (parsed.s3AccessKeyId && parsed.s3SecretAccessKey) {
      credentials = {
        accessKeyCiphertext: encryptCredential(parsed.s3AccessKeyId, this.encryptionKey),
        secretKeyCiphertext: encryptCredential(parsed.s3SecretAccessKey, this.encryptionKey),
      };
    }

    const updated = await this.uow.backups.updateSiteBackupSettings(
      {
        automaticEnabled: parsed.automaticEnabled,
        intervalHours: parsed.intervalHours,
        s3Endpoint: parsed.s3Endpoint,
        s3Bucket: parsed.s3Bucket,
        s3Region: parsed.s3Region,
      },
      new Date(),
      credentials,
    );

    await this.eventBus.emit({
      type: 'backup.settings_updated',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'site_backup_settings',
      targetId: '1',
      summary: `Updated automatic backup policy (${updated.intervalHours}h · ${updated.automaticEnabled ? 'enabled' : 'disabled'})`,
      metadata: {
        automaticEnabled: updated.automaticEnabled,
        intervalHours: updated.intervalHours,
        s3Bucket: updated.s3Bucket,
      },
    });
    return updated;
  }

  async exportState(user: User): Promise<PlatformSnapshot> {
    this.assertAdmin(user);
    const [users, instances, jobs, websites] = await Promise.all([
      this.uow.users.list(),
      this.uow.instances.listAll(),
      this.uow.jobs.listAll(),
      this.uow.websites.listAll(),
    ]);

    const instanceById = new Map(instances.map((i) => [i.id, i]));
    return {
      app: 'erp-next-platform',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      users: users.map((u) => ({
        id: u.id,
        oauthSubject: u.oauthSubject,
        email: u.email,
        name: u.name,
        role: u.role,
        disabled: u.disabled,
        createdAt: u.createdAt,
      })),
      instances: instances.map((i) => ({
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
      jobs: jobs.slice(0, 50).map((j) => ({
        id: j.id,
        instanceId: j.instanceId,
        type: j.type,
        status: j.status,
        attempts: j.attempts,
        maxAttempts: j.maxAttempts,
        nextRunAt: j.nextRunAt,
        lastError: j.lastError,
      })),
      websites: websites
        .map((w) => {
          const inst = instanceById.get(w.instanceId);
          if (!inst) return null;
          return {
            instanceSiteName: inst.siteName,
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
          };
        })
        .filter((w): w is NonNullable<typeof w> => w !== null),
    };
  }

  private toPortableWebsitePayload(website: Website): ScopedWebsiteExportPayload {
    return {
      templateId: website.templateId,
      title: website.title,
      tagline: website.tagline,
      accentColor: website.accentColor,
      logoUrl: website.logoUrl,
      status: website.status,
      pages: normalizeWebsitePages(website.pages),
      siteSettings: normalizeWebsiteSiteSettings(
        website.siteSettings,
        website.title,
        website.tagline,
      ),
      redirects: normalizeWebsiteRedirects(website.redirects),
      customDomain: website.customDomain,
      domainAliases: website.domainAliases.map((a) => a.domain),
    };
  }

  private toFrappeWebPageDocs(website: Website): FrappeWebPageImportDoc[] {
    const pages = normalizeWebsitePages(website.pages);
    const settings = normalizeWebsiteSiteSettings(
      website.siteSettings,
      website.title,
      website.tagline,
    );
    const homeSlug = resolveHomePageSlug(pages, settings.homePageSlug);
    const host = website.customDomain || website.hostname;

    return pages.map((page) => {
      const rendered = renderFrappeWebsitePage(website, page, host);
      return {
        doctype: 'Web Page',
        name: rendered.slug,
        title: rendered.title,
        route: rendered.slug === homeSlug ? 'home' : rendered.slug,
        published: website.status === 'published' ? 1 : 0,
        content_type: 'HTML',
        main_section_html: rendered.html,
        custom_css: rendered.css,
        meta_title: rendered.metaTitle,
        meta_description: rendered.metaDescription,
      };
    });
  }

  async exportWebsiteForFrappe(user: User, websiteId: string): Promise<FrappeImportDocBundle> {
    const website = await this.uow.websites.findById(websiteId);
    if (!website) throw new NotFoundError('Website not found');
    const instance = await this.instances.getFor(user, website.instanceId);

    const pages = normalizeWebsitePages(website.pages);
    const settings = normalizeWebsiteSiteSettings(
      website.siteSettings,
      website.title,
      website.tagline,
    );
    const homeSlug = resolveHomePageSlug(pages, settings.homePageSlug);
    const webPageDocs = this.toFrappeWebPageDocs(website);
    const pageNavItems =
      settings.headerNavMode === 'custom-only'
        ? []
        : pages
            .filter((p) => !p.hideInNav)
            .map((p) => ({
              doctype: 'Top Bar Item' as const,
              label: p.title,
              url: p.slug === homeSlug ? '/' : `/${p.slug}`,
            }));
    const customNavItems =
      settings.headerNavMode === 'pages-only'
        ? []
        : settings.customNavLinks.map((lnk) => ({
            doctype: 'Top Bar Item' as const,
            label: lnk.label,
            url: lnk.href,
            ...(lnk.external ? { open_in_new_tab: 1 as const } : {}),
          }));
    const footerColumnItems = (settings.footerColumns ?? []).flatMap((col) =>
      col.links.map((lnk) => ({
        doctype: 'Top Bar Item' as const,
        label: lnk.label,
        url: lnk.href,
        parent_label: col.heading,
        ...(lnk.external ? { open_in_new_tab: 1 as const } : {}),
      })),
    );
    const footerFlatItems = settings.footerLinks.map((lnk) => ({
      doctype: 'Top Bar Item' as const,
      label: lnk.label,
      url: lnk.href,
      ...(lnk.external ? { open_in_new_tab: 1 as const } : {}),
    }));

    const websiteSettingsDoc = {
      doctype: 'Website Settings' as const,
      app_name: website.title,
      brand_html: website.title,
      home_page: homeSlug,
      title_prefix: website.title,
      copyright: settings.footerText || website.title,
      ...(settings.faviconUrl ? { favicon: settings.faviconUrl } : {}),
      ...(settings.ogImageUrl ? { banner_image: settings.ogImageUrl } : {}),
      ...(settings.showHeader !== false && (pageNavItems.length > 0 || customNavItems.length > 0)
        ? { top_bar_items: [...pageNavItems, ...customNavItems] }
        : {}),
      ...(settings.showFooter !== false &&
      (footerColumnItems.length > 0 || footerFlatItems.length > 0)
        ? { footer_items: [...footerColumnItems, ...footerFlatItems] }
        : {}),
    };

    await this.eventBus.emit({
      type: 'export.generated',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Exported Frappe Web Page import bundle for ${website.title} (${webPageDocs.length} pages)`,
      metadata: { scope: 'website', format: 'frappe', pageCount: webPageDocs.length },
    });

    return {
      app: 'frappe-import-bundle',
      format: 'frappe-import-doc',
      exportedAt: new Date().toISOString(),
      sourceSiteName: instance.siteName,
      sourceWebsiteTitle: website.title,
      instructions:
        'Import into any external Frappe/ERPNext instance with: bench --site <your-site> import-doc <filename>.json (or import each Web Page record inside Desk).',
      docs: [...webPageDocs, websiteSettingsDoc],
    };
  }

  async exportWebsiteBundle(user: User, websiteId: string): Promise<ScopedWebsiteExport> {
    const website = await this.uow.websites.findById(websiteId);
    if (!website) throw new NotFoundError('Website not found');
    const instance = await this.instances.getFor(user, website.instanceId);

    await this.eventBus.emit({
      type: 'export.generated',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Exported portable website bundle for ${website.title}`,
      metadata: { scope: 'website', format: 'bundle', pageCount: website.pages.length },
    });

    return {
      app: 'erp-next-platform',
      scope: 'website',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      source: {
        websiteId: website.id,
        instanceId: instance.id,
        siteName: instance.siteName,
        hostname: website.hostname,
      },
      website: this.toPortableWebsitePayload(website),
    };
  }

  async exportWorkspaceBundle(
    user: User,
    instanceId: string,
    storageService?: StorageService,
  ): Promise<ScopedWorkspaceExport> {
    const instance = await this.instances.getFor(user, instanceId);
    const [website, files] = await Promise.all([
      this.uow.websites.findByInstanceId(instance.id),
      storageService ? storageService.listVisible(user, { instanceId: instance.id }) : Promise.resolve([]),
    ]);

    const frappeWebPages = website ? this.toFrappeWebPageDocs(website) : [];

    await this.eventBus.emit({
      type: 'export.generated',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Exported scoped workspace package for ${instance.companyName}`,
      metadata: {
        scope: 'workspace',
        hasWebsite: Boolean(website),
        storageFiles: files.length,
      },
    });

    return {
      app: 'erp-next-platform',
      scope: 'workspace',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      workspace: {
        id: instance.id,
        companyName: instance.companyName,
        siteName: instance.siteName,
        hostname: instance.hostname,
        customDomain: instance.customDomain,
        status: instance.status,
        installedApps: [...instance.installedApps],
        resources: { ...instance.resources },
        createdAt: instance.createdAt,
        updatedAt: instance.updatedAt,
      },
      website: website ? this.toPortableWebsitePayload(website) : null,
      frappeWebPages,
      storageObjects: files.map((f) => ({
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

  async listSnapshots(user: User): Promise<BackupSnapshotMeta[]> {
    this.assertAdmin(user);
    return this.uow.backups.listSnapshots();
  }

  async createSnapshot(user: User, label: string | null): Promise<BackupSnapshotMeta> {
    this.assertAdmin(user);
    const payload = await this.exportState(user);
    const meta = await this.uow.backups.createSnapshot({
      label,
      createdByUserId: user.id,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      counts: {
        users: payload.users.length,
        instances: payload.instances.length,
        websites: payload.websites.length,
      },
      payload,
    });
    await this.eventBus.emit({
      type: 'snapshot.created',
      module: 'backups',
      actorUserId: user.id,
      targetType: 'snapshot',
      targetId: meta.id,
      summary: `Created platform snapshot${label ? ` "${label}"` : ''}`,
      metadata: meta.counts,
    });
    return meta;
  }

  async getSnapshot(user: User, id: string): Promise<BackupSnapshot> {
    this.assertAdmin(user);
    const snap = await this.uow.backups.findSnapshot(id);
    if (!snap) throw new NotFoundError('Snapshot not found');
    return snap;
  }

  async deleteSnapshot(user: User, id: string): Promise<void> {
    this.assertAdmin(user);
    await this.uow.backups.deleteSnapshot(id);
  }

  async importSnapshot(
    user: User,
    raw: unknown,
    options: { dryRun: boolean; baseDomainOverride?: string | null },
  ): Promise<ImportSummary> {
    this.assertAdmin(user);
    const snap = raw as Partial<PlatformSnapshot>;
    if (!snap || snap.app !== 'erp-next-platform' || !Array.isArray(snap.users) || !Array.isArray(snap.instances)) {
      throw new ValidationError('Invalid platform snapshot payload');
    }

    const warnings: string[] = [];
    let usersCreated = 0;
    let usersUpdated = 0;
    let instancesCreated = 0;
    let instancesUpdated = 0;
    let websitesSynced = 0;

    const targetBaseDomain = options.baseDomainOverride?.trim() || this.baseDomain;

    for (const u of snap.users) {
      if (options.dryRun) {
        const exists = await this.uow.users.findById(u.id);
        if (exists) usersUpdated += 1;
        else usersCreated += 1;
      } else {
        const res = await this.uow.users.upsertFromImport({
          id: u.id,
          oauthSubject: u.oauthSubject,
          email: u.email,
          name: u.name,
          role: u.role,
          disabled: u.disabled,
        });
        if (res.created) usersCreated += 1;
        else usersUpdated += 1;
      }
    }

    const mappedInstancesByOrigSite = new Map<string, string>();
    const dryRunProjectedSites = new Set<string>();

    for (const inst of snap.instances) {
      const slug = inst.siteName.split('.')[0] || 'site';
      const rewrittenSiteName = options.baseDomainOverride ? `${slug}.${targetBaseDomain}` : inst.siteName;
      mappedInstancesByOrigSite.set(inst.siteName, rewrittenSiteName);
      dryRunProjectedSites.add(rewrittenSiteName);
      if (inst.status === 'deleting') {
        warnings.push(`Instance ${rewrittenSiteName} was captured in deleting state and will be imported as failed`);
      }

      const existing = await this.uow.instances.findBySiteName(rewrittenSiteName);
      if (existing) {
        instancesUpdated += 1;
        if (!options.dryRun) {
          await this.uow.instances.update(existing.id, { companyName: inst.companyName });
        }
      } else {
        instancesCreated += 1;
        if (!options.dryRun) {
          await this.uow.instances.create({
            ownerUserId: inst.ownerUserId,
            companyName: inst.companyName,
            siteName: rewrittenSiteName,
            hostname: rewrittenSiteName,
            adminPasswordCiphertext: encryptCredential(
              randomBytes(12).toString('hex'),
              this.encryptionKey,
            ),
            idempotencyKey: null,
          });
        }
      }
    }

    if (Array.isArray(snap.websites)) {
      const {
        normalizeWebsitePages,
        normalizeWebsiteRedirects,
        normalizeWebsiteSiteSettings,
      } = await import('../../shared/templates.js');

      for (const w of snap.websites) {
        const mappedSiteName =
          mappedInstancesByOrigSite.get(w.instanceSiteName) ??
          (options.baseDomainOverride
            ? `${w.instanceSiteName.split('.')[0] || 'site'}.${targetBaseDomain}`
            : w.instanceSiteName);

        const targetInst = await this.uow.instances.findBySiteName(mappedSiteName);
        if (options.dryRun) {
          if (!targetInst && !dryRunProjectedSites.has(mappedSiteName)) {
            warnings.push(`Website "${w.title}" references missing instance ${mappedSiteName}`);
            continue;
          }
          websitesSynced += 1;
          continue;
        }

        if (!targetInst) {
          warnings.push(`Skipped website "${w.title}" because target instance ${mappedSiteName} was not found`);
          continue;
        }

        const normalizedPages = normalizeWebsitePages(Array.isArray(w.pages) ? w.pages : []);
        const normalizedSettings = normalizeWebsiteSiteSettings(
          w.siteSettings ?? {},
          w.title || targetInst.companyName,
          w.tagline || '',
        );
        const normalizedRedirects = normalizeWebsiteRedirects(w.redirects ?? []);
        const existingWeb = await this.uow.websites.findByInstanceId(targetInst.id);

        if (existingWeb) {
          await this.uow.websites.update(existingWeb.id, {
            templateId: w.templateId,
            title: w.title,
            tagline: w.tagline,
            accentColor: w.accentColor,
            logoUrl: w.logoUrl ?? '',
            pages: normalizedPages,
            siteSettings: normalizedSettings,
            redirects: normalizedRedirects,
            status: w.status,
          });
        } else {
          const sitePrefix = mappedSiteName.split('.')[0] || 'site';
          const webHost = `${sitePrefix}-web.${targetBaseDomain}`;
          const created = await this.uow.websites.create({
            instanceId: targetInst.id,
            siteName: webHost,
            hostname: webHost,
            slug: `${sitePrefix}-site`.slice(0, 80),
            templateId: w.templateId,
            title: w.title,
            tagline: w.tagline,
            accentColor: w.accentColor,
            pages: normalizedPages,
            siteSettings: normalizedSettings,
            redirects: normalizedRedirects,
          });
          await this.uow.websites.update(created.id, {
            logoUrl: w.logoUrl ?? '',
            status: w.status,
            siteStatus: targetInst.status === 'ready' ? 'ready' : 'queued',
          });
        }
        websitesSynced += 1;
      }
    }

    if (!options.dryRun) {
      await this.eventBus.emit({
        type: 'snapshot.imported',
        module: 'backups',
        actorUserId: user.id,
        targetType: 'snapshot',
        targetId: null,
        summary: `Merged platform snapshot (${instancesCreated} created, ${instancesUpdated} updated, ${websitesSynced} websites restored)`,
        metadata: { usersCreated, usersUpdated, instancesCreated, instancesUpdated, websitesSynced },
      });
    }

    return {
      dryRun: options.dryRun,
      usersCreated,
      usersUpdated,
      instancesCreated,
      instancesUpdated,
      websitesSynced,
      warnings,
    };
  }
}
