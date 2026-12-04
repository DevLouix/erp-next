import { randomUUID } from 'node:crypto';
import {
  newWebsiteBlock,
  normalizeWebsitePages,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import type { Instance, ProvisioningJob, SiteBackupPart, WebsitePage } from '../../shared/types.js';
import { decryptCredential } from '../core/crypto.js';
import { renderFrappeWebsitePage } from '../websites/renderer.js';
import type { FrappeFetchedWebPage } from './bench.js';
import type { JobExecutionContext, JobHandler } from './jobHandler.js';

async function resolveAdminPassword(instance: Instance, ctx: JobExecutionContext): Promise<string> {
  const creds = await ctx.uow.instances.findCredentials(instance.id);
  const cipher = creds?.adminPasswordCiphertext ?? creds?.pendingAdminPasswordCiphertext;
  if (cipher) {
    return decryptCredential(cipher, ctx.encryptionKey);
  }
  if (ctx.defaultErpnextAdminPassword) {
    return ctx.defaultErpnextAdminPassword;
  }
  throw new Error(`No Administrator credential available for ${instance.siteName}`);
}

export class ProvisionInstanceHandler implements JobHandler {
  readonly type = 'provision' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (instance.status === 'ready') return;

    if (!ctx.bench) {
      const steps: Array<{ status: 'provisioning' | 'installing' | 'configuring'; delayMs: number }> = [
        { status: 'provisioning', delayMs: 900 },
        { status: 'installing', delayMs: 1100 },
        { status: 'configuring', delayMs: 800 },
      ];
      for (const step of steps) {
        if (await ctx.isCancelled(job.id)) return;
        await ctx.uow.instances.update(instance.id, { status: step.status, errorMessage: null });
        await ctx.eventBus.emit({
          type: 'instance.status_changed',
          module: 'provisioning',
          targetType: 'instance',
          targetId: instance.id,
          summary: `${instance.companyName} moved to ${step.status}`,
          metadata: { status: step.status, hostname: instance.hostname, attempt: job.attempts },
        });
        await ctx.sleep(step.delayMs);
      }
      if (await ctx.isCancelled(job.id)) return;
      await ctx.uow.instances.update(instance.id, { status: 'ready', errorMessage: null });
      await ctx.eventBus.emit({
        type: 'instance.status_changed',
        module: 'provisioning',
        targetType: 'instance',
        targetId: instance.id,
        summary: `${instance.companyName} is ready at ${instance.hostname}`,
        metadata: { status: 'ready', hostname: instance.hostname, attempts: job.attempts },
      });
      return;
    }

    // Production Frappe Bench provisioning path
    const adminPassword = await resolveAdminPassword(instance, ctx);

    await ctx.uow.instances.update(instance.id, { status: 'provisioning', errorMessage: null });
    await ctx.eventBus.emit({
      type: 'instance.status_changed',
      module: 'provisioning',
      targetType: 'instance',
      targetId: instance.id,
      summary: `Creating Frappe site ${instance.siteName} on Bench`,
      metadata: { status: 'provisioning', siteName: instance.siteName },
    });

    if (job.cleanupBeforeRun) {
      await ctx.bench.dropSiteIfExists(instance.siteName);
      await ctx.bench.newSite(instance.siteName, adminPassword);
    } else if (await ctx.bench.hasSite(instance.siteName)) {
      try {
        await ctx.bench.listApps(instance.siteName);
      } catch {
        // Recover from a half-initialized site created before a previous failure
        await ctx.bench.dropSiteIfExists(instance.siteName);
        await ctx.bench.newSite(instance.siteName, adminPassword);
      }
    } else {
      await ctx.bench.newSite(instance.siteName, adminPassword);
    }
    if (await ctx.isCancelled(job.id)) return;

    await ctx.uow.instances.update(instance.id, { status: 'installing', errorMessage: null });
    await ctx.bench.ensureAppInstalled(instance.siteName, 'erpnext');
    for (const appId of instance.installedApps) {
      if (appId !== 'erpnext') {
        await ctx.bench.ensureAppInstalled(instance.siteName, appId);
      }
    }
    if (await ctx.isCancelled(job.id)) return;

    await ctx.uow.instances.update(instance.id, { status: 'configuring', errorMessage: null });
    await ctx.bench.setHostname(instance.siteName, instance.hostname);
    await ctx.bench.ensureErpAdminLanding(instance.siteName).catch(() => undefined);
    if (instance.hostname !== instance.siteName) {
      await ctx.bench.addDomain(instance.siteName, instance.hostname).catch(() => undefined);
    }
    if (ctx.routingMode && ctx.routingMode !== 'skip') {
      try {
        await ctx.bench.configureRouting();
      } catch (err) {
        if (ctx.routingMode === 'strict') throw err;
      }
    }
    if (ctx.health) {
      await ctx.health.waitForHealthy(instance.hostname);
    }

    await ctx.uow.instances.update(instance.id, { status: 'ready', errorMessage: null });
    await ctx.eventBus.emit({
      type: 'instance.status_changed',
      module: 'provisioning',
      targetType: 'instance',
      targetId: instance.id,
      summary: `${instance.companyName} is live at https://${instance.hostname}`,
      metadata: { status: 'ready', hostname: instance.hostname, mode: 'frappe-bench' },
    });
  }
}

export class DeleteInstanceHandler implements JobHandler {
  readonly type = 'delete' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    await ctx.uow.instances.update(instance.id, { status: 'deleting', errorMessage: null });
    if (!ctx.bench) {
      await ctx.sleep(700);
    }
    if (await ctx.isCancelled(job.id)) return;

    const existingBackups = await ctx.uow.backups.listSiteBackupsBySiteName(instance.siteName);
    if (existingBackups.every((b) => b.status !== 'completed')) {
      let siteHealthyForBackup = !ctx.bench;
      if (ctx.bench && (await ctx.bench.hasSite(instance.siteName))) {
        try {
          await ctx.bench.listApps(instance.siteName);
          siteHealthyForBackup = true;
        } catch {
          siteHealthyForBackup = false;
        }
      }
      if (siteHealthyForBackup) {
        const archive = await ctx.uow.backups.createSiteBackup({
          siteName: instance.siteName,
          hostname: instance.hostname,
          createdByUserId: instance.ownerUserId,
        });
        try {
          if (ctx.bench) {
            const parts = await ctx.bench.backupSite(instance.siteName);
            await ctx.uow.backups.updateSiteBackup(archive.id, {
              status: 'completed',
              parts,
              completedAt: new Date().toISOString(),
            });
          } else {
            await ctx.uow.backups.updateSiteBackup(archive.id, {
              status: 'completed',
              parts: buildBackupParts(instance.siteName),
              completedAt: new Date().toISOString(),
            });
          }
        } catch (err) {
          await ctx.uow.backups.updateSiteBackup(archive.id, {
            status: 'failed',
            errorMessage: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      }
    }

    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (ctx.domainIngress) {
      if (instance.customDomain) {
        await ctx.domainIngress.remove(instance.customDomain).catch(() => undefined);
      }
      if (website?.customDomain) {
        await ctx.domainIngress.remove(website.customDomain).catch(() => undefined);
      }
      for (const alias of website?.domainAliases ?? []) {
        await ctx.domainIngress.remove(alias.domain).catch(() => undefined);
      }
    }

    if (ctx.bench) {
      if (await ctx.bench.hasSite(instance.siteName)) {
        if (instance.customDomain) {
          await ctx.bench.removeDomain(instance.siteName, instance.customDomain).catch(() => undefined);
        }
        if (instance.hostname !== instance.siteName) {
          await ctx.bench.removeDomain(instance.siteName, instance.hostname).catch(() => undefined);
        }
        await ctx.bench.dropSiteIfExists(instance.siteName);
      }
      if (website && website.siteName !== instance.siteName && (await ctx.bench.hasSite(website.siteName))) {
        if (website.customDomain) {
          await ctx.bench.removeDomain(website.siteName, website.customDomain).catch(() => undefined);
        }
        if (website.hostname !== website.siteName) {
          await ctx.bench.removeDomain(website.siteName, website.hostname).catch(() => undefined);
        }
        await ctx.bench.dropSiteIfExists(website.siteName);
      }
    }

    await ctx.uow.instances.delete(instance.id);
    await ctx.eventBus.emit({
      type: 'instance.deleted',
      module: 'provisioning',
      targetType: 'instance',
      targetId: instance.id,
      summary: `Workspace ${instance.siteName} decommissioned after backup verification`,
      metadata: { siteName: instance.siteName, hostname: instance.hostname },
    });
  }
}

export class BackupSiteHandler implements JobHandler {
  readonly type = 'backup' as const;

  private async updateStorageUsage(instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (ctx.onWorkspaceStorageChanged) {
      await ctx.onWorkspaceStorageChanged(instance.id).catch(() => undefined);
      return;
    }
    const backups = await ctx.uow.backups.listSiteBackupsBySiteName(instance.siteName);
    const backupBytes = backups
      .filter((b) => b.status === 'completed')
      .reduce(
        (acc, b) =>
          acc + b.parts.reduce((pAcc, p) => pAcc + (Number.isFinite(p.sizeBytes) ? p.sizeBytes : 0), 0),
        0,
      );
    const backupGb = backupBytes > 0 ? Math.max(0.01, Number((backupBytes / (1024 * 1024 * 1024)).toFixed(3))) : 0;
    const nextUsed = Math.max(backupGb, instance.resources.storageUsedGb);
    if (nextUsed !== instance.resources.storageUsedGb) {
      await ctx.uow.instances.update(instance.id, {
        resources: { ...instance.resources, storageUsedGb: nextUsed },
      });
    }
  }

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (!job.siteBackupId) throw new Error('Missing siteBackupId on backup job');
    await ctx.uow.backups.updateSiteBackup(job.siteBackupId, { status: 'running' });

    if (!ctx.bench) {
      await ctx.sleep(900);
      if (await ctx.isCancelled(job.id)) return;
      const settings = await ctx.uow.backups.getSiteBackupSettings();
      const parts = buildBackupParts(instance.siteName, Boolean(settings.s3Bucket));
      await ctx.uow.backups.updateSiteBackup(job.siteBackupId, {
        status: 'completed',
        parts,
        completedAt: new Date().toISOString(),
      });
      await this.updateStorageUsage(instance, ctx);
      await ctx.eventBus.emit({
        type: 'backup.completed',
        module: 'backups',
        targetType: 'site_backup',
        targetId: job.siteBackupId,
        summary: `Full site backup completed for ${instance.siteName}`,
        metadata: {
          siteName: instance.siteName,
          partsCount: parts.length,
          s3Synced: Boolean(settings.s3Bucket),
        },
      });
      return;
    }

    let parts = await ctx.bench.backupSite(instance.siteName);
    const settings = await ctx.uow.backups.getSiteBackupSettings();
    const creds = await ctx.uow.backups.getSiteBackupCredentials();
    if (settings.s3Endpoint && settings.s3Bucket && settings.s3Region && creds) {
      const accessKeyId = decryptCredential(creds.accessKeyCiphertext, ctx.encryptionKey);
      const secretAccessKey = decryptCredential(creds.secretKeyCiphertext, ctx.encryptionKey);
      parts = await ctx.bench.uploadBackup(
        instance.siteName,
        job.siteBackupId,
        parts,
        settings,
        { accessKeyId, secretAccessKey },
      );
    }

    await ctx.uow.backups.updateSiteBackup(job.siteBackupId, {
      status: 'completed',
      parts,
      completedAt: new Date().toISOString(),
    });
    await this.updateStorageUsage(instance, ctx);

    await ctx.eventBus.emit({
      type: 'backup.completed',
      module: 'backups',
      targetType: 'site_backup',
      targetId: job.siteBackupId,
      summary: `Full site backup completed for ${instance.siteName}`,
      metadata: {
        siteName: instance.siteName,
        partsCount: parts.length,
        s3Synced: Boolean(settings.s3Bucket),
      },
    });
  }
}

export class RestoreSiteHandler implements JobHandler {
  readonly type = 'restore' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (!job.siteBackupId) throw new Error('Missing source siteBackupId on restore job');
    const source = await ctx.uow.backups.findSiteBackup(job.siteBackupId);
    if (!source || source.status !== 'completed') {
      throw new Error('Source backup is unavailable or incomplete');
    }

    const rollback = await ctx.uow.backups.createSiteBackup({
      siteName: instance.siteName,
      hostname: instance.hostname,
      createdByUserId: instance.ownerUserId,
    });

    if (!ctx.bench) {
      await ctx.sleep(800);
      if (await ctx.isCancelled(job.id)) return;
      await ctx.uow.backups.updateSiteBackup(rollback.id, {
        status: 'completed',
        parts: buildBackupParts(instance.siteName),
        completedAt: new Date().toISOString(),
      });
      await ctx.eventBus.emit({
        type: 'backup.restored',
        module: 'backups',
        targetType: 'instance',
        targetId: instance.id,
        summary: `Restored ${instance.siteName} from backup ${source.id} with safety rollback ${rollback.id}`,
        metadata: { backupId: source.id, rollbackBackupId: rollback.id },
      });
      return;
    }

    try {
      const rollbackParts = await ctx.bench.backupSite(instance.siteName);
      await ctx.uow.backups.updateSiteBackup(rollback.id, {
        status: 'completed',
        parts: rollbackParts,
        completedAt: new Date().toISOString(),
      });
    } catch (err) {
      await ctx.uow.backups.updateSiteBackup(rollback.id, {
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    const settings = await ctx.uow.backups.getSiteBackupSettings();
    const creds = await ctx.uow.backups.getSiteBackupCredentials();
    const s3Creds = creds
      ? {
          accessKeyId: decryptCredential(creds.accessKeyCiphertext, ctx.encryptionKey),
          secretAccessKey: decryptCredential(creds.secretKeyCiphertext, ctx.encryptionKey),
        }
      : null;

    const adminPassword = await resolveAdminPassword(instance, ctx);
    await ctx.bench.restoreSite(
      instance.siteName,
      source.id,
      source.parts,
      adminPassword,
      settings,
      s3Creds,
    );
    if (ctx.health) {
      await ctx.health.waitForHealthy(instance.hostname);
    }

    await ctx.eventBus.emit({
      type: 'backup.restored',
      module: 'backups',
      targetType: 'instance',
      targetId: instance.id,
      summary: `Restored ${instance.siteName} from backup ${source.id} with safety rollback ${rollback.id}`,
      metadata: { backupId: source.id, rollbackBackupId: rollback.id },
    });
  }
}

export class RotateCredentialsHandler implements JobHandler {
  readonly type = 'credentials' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const creds = await ctx.uow.instances.findCredentials(instance.id);
    if (!creds?.pendingAdminPasswordCiphertext) return;

    const nextPassword = decryptCredential(creds.pendingAdminPasswordCiphertext, ctx.encryptionKey);
    if (ctx.bench) {
      await ctx.bench.setAdminPassword(instance.siteName, nextPassword);
    } else {
      await ctx.sleep(600);
    }
    if (await ctx.isCancelled(job.id)) return;

    await ctx.uow.instances.update(instance.id, {
      adminPasswordCiphertext: creds.pendingAdminPasswordCiphertext,
      pendingAdminPasswordCiphertext: null,
    });

    await ctx.eventBus.emit({
      type: 'instance.credentials_rotated',
      module: 'instances',
      targetType: 'instance',
      targetId: instance.id,
      summary: `Administrator credentials rotated for ${instance.hostname}`,
      metadata: { hostname: instance.hostname },
    });
  }
}

export class ConfigureDomainHandler implements JobHandler {
  readonly type = 'domain' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (!ctx.bench) {
      await ctx.sleep(600);
    }
    if (await ctx.isCancelled(job.id)) return;

    if (instance.customDomainStatus === 'removing') {
      if (instance.customDomain && ctx.domainIngress) {
        await ctx.domainIngress.remove(instance.customDomain).catch(() => undefined);
      }
      if (ctx.bench && instance.customDomain && (await ctx.bench.hasSite(instance.siteName))) {
        await ctx.bench.removeDomain(instance.siteName, instance.customDomain).catch(() => undefined);
        await ctx.bench.setHostname(instance.siteName, instance.hostname);
      }
      await ctx.uow.instances.update(instance.id, {
        customDomain: null,
        customDomainVerificationToken: null,
        customDomainStatus: null,
        customDomainCreatedAt: null,
        customDomainVerifiedAt: null,
        customDomainError: null,
      });
      await ctx.eventBus.emit({
        type: 'instance.domain_removed',
        module: 'instances',
        targetType: 'instance',
        targetId: instance.id,
        summary: `Custom domain detached from ${instance.hostname}`,
        metadata: { hostname: instance.hostname },
      });
      return;
    }

    if (ctx.bench && instance.customDomain) {
      await ctx.bench.addDomain(instance.siteName, instance.customDomain);
      await ctx.bench.setHostname(instance.siteName, instance.customDomain);
    }
    if (ctx.domainIngress && instance.customDomain) {
      await ctx.domainIngress.configure(instance.customDomain, 'erp');
    }
    if (ctx.bench && instance.customDomain && ctx.health) {
      await ctx.health.waitForHealthy(instance.customDomain);
    }

    await ctx.uow.instances.update(instance.id, {
      customDomainStatus: 'active',
      customDomainVerifiedAt: instance.customDomainVerifiedAt ?? new Date().toISOString(),
      customDomainError: null,
    });
    await ctx.eventBus.emit({
      type: 'instance.domain_active',
      module: 'instances',
      targetType: 'instance',
      targetId: instance.id,
      summary: `TLS ingress active for ${instance.customDomain}`,
      metadata: { customDomain: instance.customDomain },
    });
  }
}

export class WebsiteProvisionHandler implements JobHandler {
  readonly type = 'website-provision' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (!website) return;

    await ctx.uow.websites.update(website.id, { siteStatus: 'provisioning', siteError: null });
    if (ctx.bench) {
      const adminPassword = await resolveAdminPassword(instance, ctx);
      await ctx.bench.ensureWebsiteSite(website.siteName, website.hostname, adminPassword);
      // Pre-seed template pages to the dedicated website site; keep ERP site as Desk mirror only
      const normalizedPages = normalizeWebsitePages(website.pages);
      const homeSlug = resolveHomePageSlug(normalizedPages, website.siteSettings?.homePageSlug);
      const renderedPages = normalizedPages.map((page) =>
        renderFrappeWebsitePage(website, page, website.customDomain ?? website.hostname),
      );
      const isPublished = website.status === 'published';
      await ctx.bench
        .publishWebsite(website.siteName, renderedPages, {
          published: isPublished,
          homePageSlug: homeSlug,
          siteSettings: website.siteSettings,
          redirects: website.redirects,
          websiteTitle: website.title,
          tagline: website.tagline,
          navPages: normalizedPages,
        })
        .catch((err) => {
          console.warn(`Could not seed initial pages to ${website.siteName}:`, err);
        });
      if (instance.siteName && instance.siteName !== website.siteName) {
        await ctx.bench
          .publishWebsite(instance.siteName, renderedPages, {
            published: false,
            deskMirrorOnly: true,
          })
          .catch((err) => {
            console.warn(`Could not seed Desk mirror pages to ERP site ${instance.siteName}:`, err);
          });
      }
      if (ctx.health) {
        await ctx.health.waitForHealthy(website.hostname);
      }
    } else {
      await ctx.sleep(750);
    }
    if (await ctx.isCancelled(job.id)) return;

    await ctx.uow.websites.update(website.id, { siteStatus: 'ready', siteError: null });
    await ctx.eventBus.emit({
      type: 'website.provisioned',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `Website runtime provisioned for ${website.title}`,
      metadata: { hostname: website.hostname },
    });
  }
}

export class WebsitePublishHandler implements JobHandler {
  readonly type = 'website-publish' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (!website) return;

    if (ctx.bench) {
      if (!(await ctx.bench.hasSite(website.siteName))) {
        const adminPassword = await resolveAdminPassword(instance, ctx);
        await ctx.bench.ensureWebsiteSite(website.siteName, website.hostname, adminPassword);
      }
      const normalizedPages = normalizeWebsitePages(website.pages);
      const homeSlug = resolveHomePageSlug(normalizedPages, website.siteSettings?.homePageSlug);
      const renderedPages = normalizedPages.map((page) =>
        renderFrappeWebsitePage(website, page, website.customDomain ?? website.hostname),
      );
      // Publish live storefront to dedicated website site
      await ctx.bench.publishWebsite(website.siteName, renderedPages, {
        published: true,
        homePageSlug: homeSlug,
        siteSettings: website.siteSettings,
        redirects: website.redirects,
        websiteTitle: website.title,
        tagline: website.tagline,
        navPages: normalizedPages,
      });
      // Mirror pages into ERPNext Desk Web Pages strictly without taking over ERP root /
      if (instance.siteName && instance.siteName !== website.siteName) {
        await ctx.bench
          .publishWebsite(instance.siteName, renderedPages, {
            published: false,
            deskMirrorOnly: true,
          })
          .catch((err) => {
            console.warn(`Note: Could not sync Web Pages to ERP instance ${instance.siteName}:`, err);
          });
      }
      if (ctx.health && renderedPages.length > 0) {
        await ctx.health.waitForWebsitePage(website.hostname, homeSlug);
      }
    } else {
      await ctx.sleep(650);
    }
    if (await ctx.isCancelled(job.id)) return;

    const updated = await ctx.uow.websites.update(website.id, {
      status: 'published',
      siteStatus: 'ready',
      siteError: null,
    });
    await ctx.eventBus.emit({
      type: 'website.published',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `Published ${website.title} (v${updated.version})`,
      metadata: { version: updated.version, pages: updated.pages.length },
    });
  }
}

const FRAPPE_SYSTEM_ROUTES = new Set([
  'login',
  'me',
  '404',
  'about',
  'update-password',
  'update-profile',
  'third_party_apps',
  'message',
  'error',
  'robots.txt',
  'sitemap.xml',
]);

function normalizeFrappeRouteSlug(fp: FrappeFetchedWebPage): string {
  const raw = (fp.route || fp.name || '').trim().toLowerCase();
  const stripped = raw.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!stripped || stripped === 'index') return 'home';
  return stripped
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function parseFrappeModifiedMs(modified?: string | null): number {
  if (!modified) return 0;
  const isoCandidate = modified.includes('T') ? modified : modified.replace(' ', 'T');
  const parsed = Date.parse(isoCandidate);
  return Number.isFinite(parsed) ? parsed : 0;
}

export class WebsiteSyncHandler implements JobHandler {
  readonly type = 'website-sync' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (!website) return;

    let mergedPages: WebsitePage[] = normalizeWebsitePages(website.pages);
    let importedCount = 0;

    if (ctx.bench) {
      const siteCandidates = Array.from(
        new Set([instance.siteName, website.siteName].filter((s): s is string => Boolean(s))),
      );
      const fetchedBySite = await Promise.all(
        siteCandidates.map((site) =>
          ctx.bench!.fetchFrappeWebPages(site).catch((err) => {
            console.warn(`Note: Could not fetch Web Pages from ${site}:`, err);
            return [] as FrappeFetchedWebPage[];
          }),
        ),
      );
      const allFrappePages = fetchedBySite.flat();
      const websiteUpdatedMs = Date.parse(website.updatedAt) || 0;
      const bySlug = new Map<string, WebsitePage>(mergedPages.map((p) => [p.slug, p]));

      for (const fp of allFrappePages) {
        const slug = normalizeFrappeRouteSlug(fp);
        if (!slug) continue;
        const isPlatformManaged = fp.name.startsWith('platform-website-');
        if (!isPlatformManaged && FRAPPE_SYSTEM_ROUTES.has(slug)) continue;

        const htmlContent = (fp.main_section_html || fp.main_section || '').trim();
        if (!htmlContent || htmlContent.includes('This website is not published yet')) continue;

        const existing = bySlug.get(slug);
        if (!existing) {
          if (isPlatformManaged) continue;
          const importedPage: WebsitePage = {
            id: `pg_${randomUUID().slice(0, 8)}`,
            slug,
            title: (fp.title || slug).slice(0, 80),
            metaTitle: (fp.meta_title || fp.title || slug).slice(0, 120),
            metaDescription: (fp.meta_description || '').slice(0, 200),
            blocks: [
              {
                ...newWebsiteBlock('custom-content', `blk_${randomUUID().slice(0, 8)}`),
                heading: fp.title || slug,
                customHtml: htmlContent,
                customCss: fp.css || '',
              },
            ],
          };
          mergedPages = [...mergedPages, importedPage];
          bySlug.set(slug, importedPage);
          importedCount += 1;
          continue;
        }

        // If a Frappe Desk page differs from our rendered snapshot and was edited more recently (or never synced into builder), reflect it back
        const existingRenderedHtml = renderFrappeWebsitePage(
          website,
          existing,
          website.customDomain ?? website.hostname,
        )
          .html.replace(/\s+/g, ' ')
          .trim();
        const normalizedIncomingHtml = htmlContent.replace(/\s+/g, ' ').trim();
        const isFirstNativeHomeImport =
          !isPlatformManaged &&
          !htmlContent.includes('data-website-page=') &&
          !existing.blocks.some((b) => b.type === 'custom-content') &&
          website.version <= 1;

        if (
          normalizedIncomingHtml !== existingRenderedHtml &&
          ((!isPlatformManaged && parseFrappeModifiedMs(fp.modified) > websiteUpdatedMs) ||
            isFirstNativeHomeImport)
        ) {
          const updatedPage: WebsitePage = {
            ...existing,
            title: (fp.title || existing.title).slice(0, 80),
            metaTitle: (fp.meta_title || fp.title || existing.metaTitle).slice(0, 120),
            metaDescription: (fp.meta_description || existing.metaDescription).slice(0, 200),
            blocks: [
              {
                ...newWebsiteBlock('custom-content', `blk_${randomUUID().slice(0, 8)}`),
                heading: fp.title || existing.title,
                customHtml: htmlContent,
                customCss: fp.css || '',
              },
            ],
          };
          mergedPages = mergedPages.map((p) => (p.slug === slug ? updatedPage : p));
          bySlug.set(slug, updatedPage);
          importedCount += 1;
        }
      }

      if (await ctx.isCancelled(job.id)) return;

      if (importedCount > 0) {
        const reconciledHome = resolveHomePageSlug(mergedPages, website.siteSettings?.homePageSlug);
        const nextSiteSettings =
          website.siteSettings && website.siteSettings.homePageSlug !== reconciledHome
            ? { ...website.siteSettings, homePageSlug: reconciledHome }
            : website.siteSettings;
        await ctx.uow.websites.update(website.id, {
          pages: mergedPages,
          ...(nextSiteSettings ? { siteSettings: nextSiteSettings } : {}),
        });
      }

      const effectiveWebsite = { ...website, pages: mergedPages };
      const homeSlug = resolveHomePageSlug(mergedPages, effectiveWebsite.siteSettings?.homePageSlug);
      const renderedPages = mergedPages.map((page) =>
        renderFrappeWebsitePage(
          effectiveWebsite,
          page,
          effectiveWebsite.customDomain ?? effectiveWebsite.hostname,
        ),
      );
      const isPublished = website.status === 'published';
      if (website.siteName && (await ctx.bench.hasSite(website.siteName))) {
        await ctx.bench
          .publishWebsite(website.siteName, renderedPages, {
            published: isPublished,
            homePageSlug: homeSlug,
            siteSettings: effectiveWebsite.siteSettings,
            redirects: effectiveWebsite.redirects,
            websiteTitle: effectiveWebsite.title,
            tagline: effectiveWebsite.tagline,
            navPages: mergedPages,
          })
          .catch((err) => {
            console.warn(`Note: Could not push synced pages to ${website.siteName}:`, err);
          });
      }
      if (
        instance.siteName &&
        instance.siteName !== website.siteName &&
        (await ctx.bench.hasSite(instance.siteName))
      ) {
        await ctx.bench
          .publishWebsite(instance.siteName, renderedPages, {
            published: false,
            deskMirrorOnly: true,
          })
          .catch((err) => {
            console.warn(`Note: Could not push synced pages to ${instance.siteName}:`, err);
          });
      }

      // Bump website.updatedAt past Frappe's modified timestamp so pushed pages don't loop back
      await ctx.uow.websites.update(website.id, { siteError: null });
    } else {
      await ctx.sleep(450);
    }

    if (await ctx.isCancelled(job.id)) return;

    await ctx.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary:
        importedCount > 0
          ? `Synchronized ${mergedPages.length} pages with Frappe (${importedCount} imported from Desk)`
          : `Synchronized ${mergedPages.length} pages with Frappe Desk`,
      metadata: { pageCount: mergedPages.length, importedCount },
    });
  }
}

export class WebsiteDomainHandler implements JobHandler {
  readonly type = 'website-domain' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (!website) return;

    if (!ctx.bench) {
      await ctx.sleep(500);
    }
    if (await ctx.isCancelled(job.id)) return;

    if (website.customDomainStatus === 'removing') {
      if (ctx.domainIngress && website.customDomain) {
        await ctx.domainIngress.remove(website.customDomain).catch(() => undefined);
      }
      if (ctx.bench && website.customDomain && (await ctx.bench.hasSite(website.siteName))) {
        await ctx.bench.removeDomain(website.siteName, website.customDomain).catch(() => undefined);
        await ctx.bench.setHostname(website.siteName, website.hostname);
      }
      await ctx.uow.websites.update(website.id, {
        customDomain: null,
        customDomainVerificationToken: null,
        customDomainStatus: null,
        customDomainCreatedAt: null,
        customDomainVerifiedAt: null,
        customDomainError: null,
      });
    } else {
      if (ctx.bench && website.customDomain) {
        if (!(await ctx.bench.hasSite(website.siteName))) {
          const adminPassword = await resolveAdminPassword(instance, ctx);
          await ctx.bench.ensureWebsiteSite(website.siteName, website.hostname, adminPassword);
        }
        await ctx.bench.addDomain(website.siteName, website.customDomain);
        await ctx.bench.setHostname(website.siteName, website.customDomain);
      }
      if (ctx.domainIngress && website.customDomain) {
        await ctx.domainIngress.configure(website.customDomain, 'website');
      }
      await ctx.uow.websites.update(website.id, {
        customDomainStatus: 'active',
        customDomainVerifiedAt: new Date().toISOString(),
        customDomainError: null,
      });
    }
    await ctx.eventBus.emit({
      type: 'website.domain_updated',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `Website primary domain ingress reconciled for ${website.title}`,
      metadata: { customDomain: website.customDomain },
    });
  }
}

export class WebsiteDomainAliasHandler implements JobHandler {
  readonly type = 'website-domain-alias' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    const website = await ctx.uow.websites.findByInstanceId(instance.id);
    if (!website || !job.aliasId) return;

    if (!ctx.bench) {
      await ctx.sleep(450);
    }
    if (await ctx.isCancelled(job.id)) return;

    const alias = website.domainAliases.find((a) => a.id === job.aliasId);
    if (!alias) return;

    if (alias.status === 'removing') {
      if (ctx.domainIngress) {
        await ctx.domainIngress.remove(alias.domain).catch(() => undefined);
      }
      await ctx.uow.websites.removeAlias(website.id, alias.id);
    } else {
      const primaryDomain = website.customDomain ?? website.hostname;
      if (ctx.domainIngress?.configureWebsiteAlias) {
        await ctx.domainIngress.configureWebsiteAlias(alias.domain, primaryDomain);
      }
      await ctx.uow.websites.updateAlias(alias.id, {
        status: 'active',
        verifiedAt: new Date().toISOString(),
        error: null,
      });
    }

    await ctx.eventBus.emit({
      type: 'website.domain_updated',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `Website alias ${alias.domain} reconciled`,
      metadata: { aliasDomain: alias.domain },
    });
  }
}

export class InstallAppHandler implements JobHandler {
  readonly type = 'install-app' as const;

  async execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void> {
    if (!job.appId) throw new Error('Missing appId on install-app job');
    if (ctx.bench) {
      await ctx.bench.ensureAppInstalled(instance.siteName, job.appId);
    } else {
      await ctx.sleep(850);
    }
    if (await ctx.isCancelled(job.id)) return;

    const latest = await ctx.uow.instances.findById(instance.id);
    if (!latest) return;

    if (!latest.installedApps.includes(job.appId)) {
      await ctx.uow.instances.update(latest.id, {
        installedApps: [...latest.installedApps, job.appId],
      });
    }

    await ctx.eventBus.emit({
      type: 'instance.app_installed',
      module: 'instances',
      targetType: 'instance',
      targetId: instance.id,
      summary: `Installed Frappe app "${job.appId}" on ${instance.hostname}`,
      metadata: { appId: job.appId, siteName: instance.siteName },
    });
  }
}

function buildBackupParts(siteName: string, includeS3 = false): SiteBackupPart[] {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const s3Prefix = includeS3 ? `backups/${siteName}/${stamp}` : undefined;
  return [
    {
      kind: 'database',
      relativePath: `sites/${siteName}/private/backups/${stamp}-database.sql.gz`,
      sizeBytes: 32_450_120 + Math.floor(Math.random() * 8_000_000),
      ...(s3Prefix ? { s3ObjectKey: `${s3Prefix}-database.sql.gz` } : {}),
    },
    {
      kind: 'public-files',
      relativePath: `sites/${siteName}/private/backups/${stamp}-files.tar`,
      sizeBytes: 12_180_400 + Math.floor(Math.random() * 4_000_000),
      ...(s3Prefix ? { s3ObjectKey: `${s3Prefix}-files.tar` } : {}),
    },
    {
      kind: 'private-files',
      relativePath: `sites/${siteName}/private/backups/${stamp}-private-files.tar`,
      sizeBytes: 4_820_910 + Math.floor(Math.random() * 1_500_000),
      ...(s3Prefix ? { s3ObjectKey: `${s3Prefix}-private-files.tar` } : {}),
    },
    {
      kind: 'site-config',
      relativePath: `sites/${siteName}/private/backups/${stamp}-site_config_backup.json`,
      sizeBytes: 2_384,
      ...(s3Prefix ? { s3ObjectKey: `${s3Prefix}-site_config.json` } : {}),
    },
  ];
}
