import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { Store } from '../domain/store.js';
import type {
  BackupSnapshot,
  BackupSnapshotMeta,
  ImportOptions,
  PlatformSnapshot,
  SnapshotInstance,
  SnapshotJob,
  SnapshotUser,
  SnapshotWebsite,
  User,
} from '../domain/types.js';
import { BACKUP_SCHEMA_VERSION, INSTANCE_STATUSES, JOB_STATUSES, USER_ROLES } from '../domain/types.js';
import { DuplicateError, ForbiddenError, ValidationError } from '../domain/errors.js';
import { normalizeCustomDomain } from '../instances/validation.js';
import { WEBSITE_TEMPLATES, websitePageSchema } from '../websites/types.js';
import { websiteSiteIdentity } from '../websites/siteIdentity.js';

const isoDate = z.string().datetime({ offset: true }).or(z.string().min(1));

const snapshotUserSchema = z.object({
  id: z.string().min(1),
  oauthSubject: z.string().min(1),
  email: z.string().min(1),
  name: z.string().nullable().optional().transform((v) => v ?? null),
  role: z.enum(USER_ROLES),
  disabled: z.boolean(),
  createdAt: isoDate,
});

const snapshotInstanceSchema = z.object({
  id: z.string().min(1),
  ownerUserId: z.string().min(1),
  companyName: z.string().optional(),
  siteName: z.string().min(1),
  hostname: z.string().min(1),
  customDomain: z.string().nullable().optional(),
  status: z.enum(INSTANCE_STATUSES),
  errorMessage: z.string().nullable().optional().transform((v) => v ?? null),
  adminPasswordCiphertext: z.string().nullable().optional(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).transform((instance) => ({
  ...instance,
  companyName: instance.companyName?.trim() || instance.hostname.split('.')[0] || instance.siteName,
}));

const snapshotJobSchema = z.object({
  id: z.string().min(1),
  instanceId: z.string().min(1),
  status: z.enum(JOB_STATUSES),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  nextRunAt: isoDate,
  lastError: z.string().nullable().optional().transform((v) => v ?? null),
});

const snapshotWebsiteSchema = z.object({
  instanceSiteName: z.string().min(1),
  templateId: z.enum(WEBSITE_TEMPLATES),
  title: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(240),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  logoUrl: z.string().trim().max(2048).refine(
    (value) => value === '' || /^https:\/\/[^\s]+$/i.test(value),
    'Logo must use HTTPS',
  ),
  status: z.enum(['draft', 'published']),
  pages: z.array(websitePageSchema).min(1).max(40),
  customDomain: z.string().nullable(),
  domainAliases: z.array(z.string().trim().min(1).max(253)).max(20).default([]),
});

export const platformSnapshotSchema = z.object({
  app: z.literal('erp-next-platform'),
  schemaVersion: z.number().int().min(1),
  exportedAt: isoDate,
  users: z.array(snapshotUserSchema),
  instances: z.array(snapshotInstanceSchema),
  jobs: z.array(snapshotJobSchema).default([]),
  websites: z.array(snapshotWebsiteSchema).default([]),
});

export interface ImportSummary {
  dryRun: boolean;
  users: { created: number; updated: number };
  instances: { created: number; updated: number };
  websites: { created: number; updated: number };
  jobsRequeued: number;
  websiteSitesQueued: number;
  skipped: Array<{ siteName: string; reason: string }>;
}

export class BackupService {
  constructor(
    private readonly store: Store,
    private readonly config: AppConfig,
  ) {}

  private assertAdmin(actor: User): void {
    if (actor.role !== 'admin') throw new ForbiddenError('Administrator role required');
  }

  /** Build a portable snapshot of current platform state. */
  async exportState(actor: User): Promise<PlatformSnapshot> {
    this.assertAdmin(actor);
    const [users, instances, jobs, websites] = await Promise.all([
      this.store.listUsers(),
      this.store.listAllInstances(),
      this.store.listAllJobs(),
      this.store.listWebsites(),
    ]);

    const snapshotUsers: SnapshotUser[] = users.map((u) => ({
      id: u.id,
      oauthSubject: u.oauthSubject,
      email: u.email,
      name: u.name,
      role: u.role,
      disabled: u.disabled,
      createdAt: u.createdAt.toISOString(),
    }));
    const snapshotInstances: SnapshotInstance[] = await Promise.all(
      instances.map(async (i) => {
        const credentials = await this.store.findInstanceCredentials(i.id);
        return {
          id: i.id,
          ownerUserId: i.ownerUserId,
          companyName: i.companyName,
          siteName: i.siteName,
          hostname: i.hostname,
          customDomain: i.customDomain,
          status: i.status,
          errorMessage: i.errorMessage,
          ...(credentials?.adminPasswordCiphertext
            ? { adminPasswordCiphertext: credentials.adminPasswordCiphertext }
            : {}),
          createdAt: i.createdAt.toISOString(),
          updatedAt: i.updatedAt.toISOString(),
        };
      }),
    );
    const snapshotJobs: SnapshotJob[] = jobs.map((j) => ({
      id: j.id,
      instanceId: j.instanceId,
      status: j.status,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      nextRunAt: j.nextRunAt.toISOString(),
      lastError: j.lastError,
    }));
    const instanceSiteNames = new Map(instances.map((instance) => [instance.id, instance.siteName]));
    const snapshotWebsites = (await Promise.all(websites.map(async (website) => {
      const instanceSiteName = instanceSiteNames.get(website.instanceId);
      if (!instanceSiteName) return null;
      const aliases = await this.store.listWebsiteDomainAliases(website.id);
      return {
        instanceSiteName,
        templateId: website.templateId,
        title: website.title,
        tagline: website.tagline,
        accentColor: website.accentColor,
        logoUrl: website.logoUrl,
        status: website.status,
        pages: website.pages,
        customDomain: website.customDomain,
        domainAliases: aliases.map((alias) => alias.domain),
      };
    }))).filter((website): website is SnapshotWebsite => website !== null);

    return {
      app: 'erp-next-platform',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      users: snapshotUsers,
      instances: snapshotInstances,
      jobs: snapshotJobs,
      websites: snapshotWebsites,
    };
  }

  /** Persist a snapshot in the platform database for later download/restore. */
  async createBackup(actor: User, label: string | null): Promise<BackupSnapshotMeta> {
    this.assertAdmin(actor);
    const payload = await this.exportState(actor);
    const meta = await this.store.createBackup({
      label: label?.trim() ? label.trim().slice(0, 200) : null,
      createdByUserId: actor.id,
      schemaVersion: payload.schemaVersion,
      counts: {
        users: payload.users.length,
        instances: payload.instances.length,
        jobs: payload.jobs.length,
        websites: payload.websites.length,
      },
      payload,
    });
    await this.store.recordAudit({
      actorUserId: actor.id,
      action: 'backup.create',
      targetType: 'backup',
      targetId: meta.id,
      metadata: { label: meta.label, counts: meta.counts },
    });
    return meta;
  }

  async listBackups(actor: User): Promise<BackupSnapshotMeta[]> {
    this.assertAdmin(actor);
    return this.store.listBackups();
  }

  async getBackup(actor: User, id: string): Promise<BackupSnapshot> {
    this.assertAdmin(actor);
    const backup = await this.store.findBackupById(id);
    if (!backup) throw new ValidationError('Backup not found');
    return backup;
  }

  async deleteBackup(actor: User, id: string): Promise<void> {
    this.assertAdmin(actor);
    await this.store.deleteBackup(id);
    await this.store.recordAudit({
      actorUserId: actor.id,
      action: 'backup.delete',
      targetType: 'backup',
      targetId: id,
      metadata: null,
    });
  }

  /**
   * Validate and (optionally) apply a snapshot. Merge semantics: users are
   * matched by OAuth subject and instances by site name, so importing the same
   * backup twice is safe. Non-ready instances are re-queued for provisioning,
   * except sites captured during deletion, which must be reviewed first.
   */
  async importState(
    actor: User,
    rawSnapshot: unknown,
    options: ImportOptions = { dryRun: false },
  ): Promise<ImportSummary> {
    this.assertAdmin(actor);
    const parsed = platformSnapshotSchema.safeParse(rawSnapshot);
    if (!parsed.success) {
      throw new ValidationError('Invalid backup file', {
        backup: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    const snapshot = parsed.data;
    if (snapshot.schemaVersion > BACKUP_SCHEMA_VERSION) {
      throw new ValidationError(
        `Backup schema version ${snapshot.schemaVersion} is newer than supported (${BACKUP_SCHEMA_VERSION})`,
      );
    }

    const summary: ImportSummary = {
      dryRun: options.dryRun,
      users: { created: 0, updated: 0 },
      instances: { created: 0, updated: 0 },
      websites: { created: 0, updated: 0 },
      jobsRequeued: 0,
      websiteSitesQueued: 0,
      skipped: [],
    };

    const userIdMap = new Map<string, string>();

    for (const snapshotUser of snapshot.users) {
      const existing = await this.store.findUserByOauthSubject(snapshotUser.oauthSubject);
      if (existing) {
        userIdMap.set(snapshotUser.id, existing.id);
        summary.users.updated += 1;
        if (!options.dryRun) {
          await this.store.updateUser(existing.id, {
            email: snapshotUser.email,
            name: snapshotUser.name,
            role: snapshotUser.role,
            disabled: snapshotUser.disabled,
          });
        }
      } else {
        summary.users.created += 1;
        if (!options.dryRun) {
          const created = await this.store.createUser({
            oauthSubject: snapshotUser.oauthSubject,
            email: snapshotUser.email,
            name: snapshotUser.name,
            role: snapshotUser.role,
          });
          userIdMap.set(snapshotUser.id, created.id);
          if (snapshotUser.disabled) await this.store.updateUser(created.id, { disabled: true });
        } else {
          // Placeholder so instance ownership can still be counted.
          userIdMap.set(snapshotUser.id, snapshotUser.id);
        }
      }
    }

    for (const snapshotInstance of snapshot.instances) {
      const ownerUserId = userIdMap.get(snapshotInstance.ownerUserId);
      if (!ownerUserId) {
        summary.skipped.push({
          siteName: snapshotInstance.siteName,
          reason: 'owner not present in backup',
        });
        continue;
      }

      const naming = this.applyDomainOverride(snapshotInstance, options.baseDomainOverride ?? null);
      const existing = await this.store.findInstanceBySiteName(naming.siteName);
      const wasDeleting = snapshotInstance.status === 'deleting';
      const importedStatus = wasDeleting ? 'failed' : snapshotInstance.status;
      const importedErrorMessage = wasDeleting
        ? 'Source snapshot captured during permanent deletion. Review the source site backup before provisioning.'
        : snapshotInstance.errorMessage;

      if (existing) {
        summary.instances.updated += 1;
        if (!options.dryRun) {
          await this.store.importInstance({
            ownerUserId,
            companyName: snapshotInstance.companyName,
            siteName: naming.siteName,
            hostname: naming.hostname,
            customDomain: snapshotInstance.customDomain ?? null,
            customDomainVerificationToken: snapshotInstance.customDomain
              ? randomBytes(24).toString('hex')
              : null,
            status: importedStatus,
            errorMessage: importedErrorMessage,
            adminPasswordCiphertext: snapshotInstance.adminPasswordCiphertext,
          });
        }
      } else {
        summary.instances.created += 1;
        if (!options.dryRun) {
          await this.store.importInstance({
            ownerUserId,
            companyName: snapshotInstance.companyName,
            siteName: naming.siteName,
            hostname: naming.hostname,
            customDomain: snapshotInstance.customDomain ?? null,
            customDomainVerificationToken: snapshotInstance.customDomain
              ? randomBytes(24).toString('hex')
              : null,
            status: importedStatus,
            errorMessage: importedErrorMessage,
            adminPasswordCiphertext: snapshotInstance.adminPasswordCiphertext,
          });
        }
      }

      // Re-provision anything that is not ready on the target deployment.
      if (snapshotInstance.status !== 'ready' && !wasDeleting) {
        summary.jobsRequeued += 1;
        if (!options.dryRun) {
          const imported = await this.store.findInstanceBySiteName(naming.siteName);
          if (imported) {
            await this.store.resetJobForRetry(imported.id, this.config.PROVISION_MAX_ATTEMPTS);
          }
        }
      }
    }

    for (const snapshotWebsite of snapshot.websites) {
      const sourceInstance = snapshot.instances.find(
        (instance) => instance.siteName === snapshotWebsite.instanceSiteName,
      );
      if (!sourceInstance || sourceInstance.status !== 'ready') {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'The linked ERP workspace must be ready before its website can be restored',
        });
        continue;
      }

      const naming = this.applyDomainOverride(sourceInstance, options.baseDomainOverride ?? null);
      const instance = await this.store.findInstanceBySiteName(naming.siteName);
      if (!instance && !options.dryRun) {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'The linked ERP workspace was not imported',
        });
        continue;
      }
      if (instance && instance.status !== 'ready') {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'The linked ERP workspace must be ready before its website can be restored',
        });
        continue;
      }

      const existing = instance
        ? await this.store.findWebsiteByInstanceId(instance.id)
        : null;
      const existingAliases = existing
        ? await this.store.listWebsiteDomainAliases(existing.id)
        : [];
      if (
        existing &&
        (
          ['queued', 'provisioning', 'publishing'].includes(existing.siteStatus) ||
          ['configuring', 'removing'].includes(existing.customDomainStatus ?? '') ||
          existingAliases.some((alias) => ['configuring', 'removing'].includes(alias.status))
        )
      ) {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'The linked website already has an operation in progress; retry the import after it finishes',
        });
        continue;
      }

      const hasPublishedHomepage = snapshotWebsite.status === 'published' &&
        snapshotWebsite.pages.some((page) => page.slug === 'home' && page.status === 'published');
      if (
        existing &&
        !hasPublishedHomepage &&
        (existing.customDomain || existingAliases.length > 0)
      ) {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'Website content was not restored because it would leave connected domains without a published homepage',
        });
        continue;
      }
      if (
        !hasPublishedHomepage &&
        (snapshotWebsite.customDomain || snapshotWebsite.domainAliases.length > 0)
      ) {
        summary.skipped.push({
          siteName: snapshotWebsite.instanceSiteName,
          reason: 'Website domains were not restored because the snapshot does not contain a published homepage',
        });
      }

      let restoredDomain: string | null = null;
      if (snapshotWebsite.customDomain && !existing && hasPublishedHomepage) {
        const domainResult = await this.resolveWebsiteCustomDomain(
          snapshotWebsite.customDomain,
          instance?.hostname ?? naming.hostname,
        );
        if (domainResult.reason) {
          summary.skipped.push({
            siteName: snapshotWebsite.instanceSiteName,
            reason: `Website domain was not restored: ${domainResult.reason}`,
          });
        } else {
          restoredDomain = domainResult.domain;
        }
      }

      if (!existing) {
        summary.websites.created += 1;
        summary.websiteSitesQueued += 1;
        if (options.dryRun || !instance) continue;

        const identity = websiteSiteIdentity(instance.hostname);
        const slug = `${instance.siteName.replace(/[^a-z0-9-]/g, '-')}-site`.slice(0, 100);
        let created;
        try {
          created = await this.store.createWebsite({
            instanceId: instance.id,
            ...identity,
            slug,
            templateId: snapshotWebsite.templateId,
            title: snapshotWebsite.title,
            pages: snapshotWebsite.pages,
          }, this.config.PROVISION_MAX_ATTEMPTS);
        } catch (err) {
          if (!(err instanceof DuplicateError)) throw err;
          summary.websites.created -= 1;
          summary.websiteSitesQueued -= 1;
          summary.skipped.push({
            siteName: snapshotWebsite.instanceSiteName,
            reason: 'A website hostname or URL is already assigned on the target deployment',
          });
          continue;
        }
        await this.store.updateWebsite(created.id, {
          tagline: snapshotWebsite.tagline,
          accentColor: snapshotWebsite.accentColor,
          logoUrl: snapshotWebsite.logoUrl,
          status: snapshotWebsite.status,
          pages: snapshotWebsite.pages,
          ...(restoredDomain
            ? {
                customDomain: restoredDomain,
                customDomainVerificationToken: randomBytes(24).toString('hex'),
                customDomainStatus: 'pending' as const,
                customDomainCreatedAt: new Date(),
                customDomainVerifiedAt: null,
                customDomainError: null,
              }
            : {}),
        });
        if (restoredDomain && snapshotWebsite.domainAliases.length > 0) {
          await this.restoreWebsiteDomainAliases(
            created.id,
            snapshotWebsite.domainAliases,
            restoredDomain,
            instance.hostname,
            snapshotWebsite.instanceSiteName,
            summary.skipped,
          );
        }
        continue;
      }

      summary.websites.updated += 1;
      summary.websiteSitesQueued += 1;
      if (options.dryRun) continue;
      const updated = await this.store.updateWebsite(existing.id, {
        title: snapshotWebsite.title,
        tagline: snapshotWebsite.tagline,
        accentColor: snapshotWebsite.accentColor,
        logoUrl: snapshotWebsite.logoUrl,
        status: snapshotWebsite.status,
        pages: snapshotWebsite.pages,
      });
      const aliasPrimary = restoredDomain ??
        (existing.customDomain === snapshotWebsite.customDomain ? existing.customDomain : null);
      if (hasPublishedHomepage && aliasPrimary && snapshotWebsite.domainAliases.length > 0) {
        await this.restoreWebsiteDomainAliases(
          updated.id,
          snapshotWebsite.domainAliases,
          aliasPrimary,
          instance?.hostname ?? naming.hostname,
          snapshotWebsite.instanceSiteName,
          summary.skipped,
        );
      }
      const currentWebsite = await this.store.findWebsiteById(updated.id);
      if (!currentWebsite) throw new Error(`Website not found after import: ${updated.id}`);
      if (currentWebsite.siteStatus === 'ready') {
        await this.store.queueWebsitePublishJob(
          currentWebsite.instanceId,
          { pages: currentWebsite.pages, status: currentWebsite.status },
          currentWebsite.version,
          this.config.PROVISION_MAX_ATTEMPTS,
        );
      } else if (currentWebsite.siteStatus === 'failed') {
        await this.store.queueWebsiteProvisioningJob(
          currentWebsite.instanceId,
          this.config.PROVISION_MAX_ATTEMPTS,
        );
      }
    }

    if (!options.dryRun) {
      await this.store.recordAudit({
        actorUserId: actor.id,
        action: 'backup.import',
        targetType: 'platform',
        targetId: null,
        metadata: {
          usersCreated: summary.users.created,
          usersUpdated: summary.users.updated,
          instancesCreated: summary.instances.created,
          instancesUpdated: summary.instances.updated,
          websitesCreated: summary.websites.created,
          websitesUpdated: summary.websites.updated,
          jobsRequeued: summary.jobsRequeued,
          websiteSitesQueued: summary.websiteSitesQueued,
        },
      });
    }

    return summary;
  }

  private applyDomainOverride(
    instance: SnapshotInstance,
    baseDomainOverride: string | null,
  ): { siteName: string; hostname: string } {
    if (!baseDomainOverride) {
      return { siteName: instance.siteName, hostname: instance.hostname };
    }
    const base = baseDomainOverride.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    if (!base) return { siteName: instance.siteName, hostname: instance.hostname };
    const label = instance.hostname.split('.')[0] || instance.siteName.split('.')[0];
    const hostname = `${label}.${base}`;
    return { siteName: hostname, hostname };
  }

  private async restoreWebsiteDomainAliases(
    websiteId: string,
    aliases: string[],
    primaryDomain: string,
    websiteHostname: string,
    sourceSiteName: string,
    skipped: ImportSummary['skipped'],
  ): Promise<void> {
    for (const input of aliases) {
      const result = await this.resolveWebsiteCustomDomain(input, websiteHostname);
      if (result.reason || !result.domain) {
        skipped.push({
          siteName: sourceSiteName,
          reason: `Website domain alias was not restored: ${result.reason ?? 'invalid hostname'}`,
        });
        continue;
      }
      if (result.domain === primaryDomain) {
        skipped.push({
          siteName: sourceSiteName,
          reason: 'Website domain alias was not restored because it matches the primary domain',
        });
        continue;
      }
      const website = await this.store.findWebsiteById(websiteId);
      if (!website) throw new Error(`Website not found during domain restore: ${websiteId}`);
      try {
        await this.store.createWebsiteDomainAlias(
          websiteId,
          result.domain,
          randomBytes(24).toString('hex'),
          website.version,
        );
      } catch (err) {
        if (err instanceof DuplicateError) {
          skipped.push({
            siteName: sourceSiteName,
            reason: `Website domain alias was not restored: ${result.domain} is already assigned on the target deployment`,
          });
          continue;
        }
        throw err;
      }
    }
  }

  private async resolveWebsiteCustomDomain(
    input: string,
    websiteHostname: string,
  ): Promise<{ domain: string | null; reason: string | null }> {
    let domain: string;
    try {
      domain = normalizeCustomDomain(input);
    } catch (err) {
      return { domain: null, reason: err instanceof Error ? err.message : 'invalid hostname' };
    }

    const managedDomain = this.config.PROVISIONING_BASE_DOMAIN.toLowerCase();
    const platformHostname = new URL(this.config.PUBLIC_BASE_URL).hostname.toLowerCase();
    if (
      domain === websiteHostname ||
      domain.endsWith(`.${managedDomain}`) ||
      domain === platformHostname ||
      domain.endsWith(`.${platformHostname}`)
    ) {
      return { domain: null, reason: 'the hostname belongs to a platform-managed domain' };
    }
    if (
      await this.store.findInstanceByHostname(domain) ||
      await this.store.findInstanceByCustomDomain(domain) ||
      await this.store.findWebsiteByCustomDomain(domain) ||
      await this.store.findWebsiteDomainAliasByDomain(domain)
    ) {
      return { domain: null, reason: 'the hostname is already assigned on the target deployment' };
    }
    return { domain, reason: null };
  }
}
