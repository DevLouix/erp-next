import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { BenchClient } from './bench.js';
import type { DomainIngress } from './domainIngress.js';

export interface SelfHealOptions {
  uow: UnitOfWork;
  eventBus?: DomainEventBus;
  bench?: BenchClient;
  domainIngress?: DomainIngress;
  maxAttempts: number;
  startupRecoveryAgeMs?: number;
  routesDir?: string;
}

export interface SelfHealReport {
  recoveredJobs: number;
  healedInstances: number;
  healedWebsites: number;
  healedBackups: number;
  scheduledBackups: number;
  reconciledRoutes: number;
}

/**
 * Self-healing supervisor pass executed on worker startup and periodically thereafter.
 *
 * Recovers interrupted jobs, re-queues orphaned transitional workspaces/websites/aliases,
 * cleans up stuck backup entries, dispatches due scheduled backups, and repairs Bench
 * symlinks + Traefik ingress route files.
 */
export async function runSelfHealingPass(
  opts: SelfHealOptions,
  isStartup = false,
): Promise<SelfHealReport> {
  const report: SelfHealReport = {
    recoveredJobs: 0,
    healedInstances: 0,
    healedWebsites: 0,
    healedBackups: 0,
    scheduledBackups: 0,
    reconciledRoutes: 0,
  };

  if (isStartup && opts.domainIngress && opts.routesDir) {
    try {
      await mkdir(opts.routesDir, { recursive: true });
      const probeFile = join(opts.routesDir, `.worker-probe-${process.pid}.tmp`);
      await writeFile(probeFile, 'ok', { encoding: 'utf8', mode: 0o644 });
      await rm(probeFile, { force: true });
    } catch (err) {
      console.warn(
        `[self-heal] Custom domain routes directory ${opts.routesDir} is not writable:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  const now = new Date();
  if (isStartup) {
    report.recoveredJobs = await opts.uow.jobs
      .recoverStale(now, opts.startupRecoveryAgeMs ?? 30_000)
      .catch(() => 0);
  }

  const [instances, websites, jobs, backups, backupSettings] = await Promise.all([
    opts.uow.instances.listAll(),
    opts.uow.websites.listAll(),
    opts.uow.jobs.listAll(),
    opts.uow.backups.listAllSiteBackups(),
    opts.uow.backups.getSiteBackupSettings().catch(() => null),
  ]);

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  const activeJobKeys = new Set(activeJobs.map((j) => `${j.instanceId}:${j.type}`));
  const activeAliasIds = new Set(
    activeJobs
      .filter((j) => j.type === 'website-domain-alias' && j.aliasId)
      .map((j) => j.aliasId!),
  );
  const activeBackupIds = new Set(
    activeJobs.filter((j) => j.siteBackupId).map((j) => j.siteBackupId!),
  );

  // 1) Heal orphaned transitional instances missing a queued/running job
  const instanceBySite = new Map(instances.map((i) => [i.siteName, i]));
  const deletingInstanceIds = new Set(
    instances.filter((i) => i.status === 'deleting').map((i) => i.id),
  );

  for (const inst of instances) {
    if (
      ['queued', 'provisioning', 'installing', 'configuring'].includes(inst.status) &&
      !activeJobKeys.has(`${inst.id}:provision`)
    ) {
      await opts.uow.jobs.enqueue({
        instanceId: inst.id,
        type: 'provision',
        maxAttempts: opts.maxAttempts,
        cleanupBeforeRun: false,
      });
      activeJobKeys.add(`${inst.id}:provision`);
      report.healedInstances += 1;
    } else if (inst.status === 'deleting' && !activeJobKeys.has(`${inst.id}:delete`)) {
      await opts.uow.jobs.enqueue({
        instanceId: inst.id,
        type: 'delete',
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${inst.id}:delete`);
      report.healedInstances += 1;
    } else if (
      inst.customDomain &&
      inst.customDomainStatus === 'removing' &&
      !activeJobKeys.has(`${inst.id}:domain`)
    ) {
      await opts.uow.jobs.enqueue({
        instanceId: inst.id,
        type: 'domain',
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${inst.id}:domain`);
      report.healedInstances += 1;
    }
  }

  // 2) Heal orphaned transitional websites and aliases
  for (const website of websites) {
    if (deletingInstanceIds.has(website.instanceId)) continue;

    if (
      website.siteStatus === 'provisioning' &&
      !activeJobKeys.has(`${website.instanceId}:website-provision`)
    ) {
      await opts.uow.jobs.enqueue({
        instanceId: website.instanceId,
        type: 'website-provision',
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${website.instanceId}:website-provision`);
      report.healedWebsites += 1;
    }

    if (
      website.status === 'publishing' &&
      !activeJobKeys.has(`${website.instanceId}:website-publish`)
    ) {
      await opts.uow.jobs.enqueue({
        instanceId: website.instanceId,
        type: 'website-publish',
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${website.instanceId}:website-publish`);
      report.healedWebsites += 1;
    }

    if (
      website.customDomain &&
      website.customDomainStatus === 'removing' &&
      !activeJobKeys.has(`${website.instanceId}:website-domain`)
    ) {
      await opts.uow.jobs.enqueue({
        instanceId: website.instanceId,
        type: 'website-domain',
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${website.instanceId}:website-domain`);
      report.healedWebsites += 1;
    }

    for (const alias of website.domainAliases) {
      if (alias.status === 'removing' && !activeAliasIds.has(alias.id)) {
        await opts.uow.jobs.enqueue({
          instanceId: website.instanceId,
          type: 'website-domain-alias',
          aliasId: alias.id,
          maxAttempts: opts.maxAttempts,
        });
        activeAliasIds.add(alias.id);
        report.healedWebsites += 1;
      }
    }
  }

  // 3) Clear orphaned queued/running backups that have no matching active job
  const orphanThresholdMs = isStartup ? (opts.startupRecoveryAgeMs ?? 30_000) : 20 * 60_000;
  for (const backup of backups) {
    if (backup.status !== 'queued' && backup.status !== 'running') continue;
    const ageMs = now.getTime() - (Date.parse(backup.createdAt) || now.getTime());
    if (ageMs < orphanThresholdMs) continue;
    const owningInstance = instanceBySite.get(backup.siteName);
    const hasMatchingJob =
      activeBackupIds.has(backup.id) ||
      (owningInstance &&
        (activeJobKeys.has(`${owningInstance.id}:backup`) ||
          activeJobKeys.has(`${owningInstance.id}:delete`) ||
          activeJobKeys.has(`${owningInstance.id}:restore`)));
    if (!hasMatchingJob) {
      await opts.uow.backups
        .updateSiteBackup(backup.id, {
          status: 'failed',
          errorMessage: 'Backup interrupted before completion; retry backup if needed.',
        })
        .catch(() => undefined);
      report.healedBackups += 1;
    }
  }

  // 3b) Trigger due automatic scheduled backups across ready workspaces
  if (
    backupSettings &&
    backupSettings.automaticEnabled &&
    backupSettings.nextRunAt &&
    Number.isFinite(Date.parse(backupSettings.nextRunAt)) &&
    Date.parse(backupSettings.nextRunAt) <= now.getTime()
  ) {
    // Advance nextRunAt first to prevent double-triggering across overlapping intervals
    await opts.uow.backups
      .updateSiteBackupSettings(
        {
          automaticEnabled: backupSettings.automaticEnabled,
          intervalHours: backupSettings.intervalHours,
          s3Endpoint: backupSettings.s3Endpoint,
          s3Bucket: backupSettings.s3Bucket,
          s3Region: backupSettings.s3Region,
        },
        now,
        undefined,
      )
      .catch(() => undefined);

    for (const inst of instances) {
      if (inst.status !== 'ready') continue;
      if (activeJobKeys.has(`${inst.id}:backup`)) continue;
      const siteBackup = await opts.uow.backups.createSiteBackup({
        siteName: inst.siteName,
        hostname: inst.hostname,
        createdByUserId: null,
      });
      await opts.uow.jobs.enqueue({
        instanceId: inst.id,
        type: 'backup',
        siteBackupId: siteBackup.id,
        maxAttempts: opts.maxAttempts,
      });
      activeJobKeys.add(`${inst.id}:backup`);
      report.scheduledBackups += 1;
      if (opts.eventBus) {
        await opts.eventBus.emit({
          type: 'backup.queued',
          module: 'backups',
          actorUserId: inst.ownerUserId,
          targetType: 'site-backup',
          targetId: siteBackup.id,
          summary: `Queued scheduled automatic backup for ${inst.siteName}`,
          metadata: { instanceId: inst.id, siteName: inst.siteName, scheduled: true },
        });
      }
    }
  }

  // 4) Reconcile Bench site symlinks and Traefik dynamic ingress routes
  if (!opts.bench && !opts.domainIngress) {
    return report;
  }

  const websitesByInstance = new Map(websites.map((w) => [w.instanceId, w]));

  for (const instance of instances) {
    if (instance.status === 'deleting') continue;
    if (instance.status === 'ready' && opts.bench) {
      if (instance.hostname !== instance.siteName) {
        try {
          if (await opts.bench.hasSite(instance.siteName)) {
            await opts.bench.addDomain(instance.siteName, instance.hostname);
          }
        } catch (err) {
          console.warn(`[self-heal] Failed to link hostname ${instance.hostname}:`, err);
        }
      }
      const attachedWeb = websitesByInstance.get(instance.id);
      if (isStartup && (!attachedWeb || attachedWeb.siteName !== instance.siteName)) {
        await opts.bench.ensureErpAdminLanding(instance.siteName).catch(() => undefined);
      }
    }
    if (
      instance.customDomain &&
      (instance.customDomainStatus === 'active' || instance.customDomainStatus === 'configuring')
    ) {
      if (opts.bench) {
        try {
          if (await opts.bench.hasSite(instance.siteName)) {
            await opts.bench.addDomain(instance.siteName, instance.customDomain);
          }
        } catch (err) {
          console.warn(
            `[self-heal] Failed linking ERP custom domain ${instance.customDomain} to Bench:`,
            err,
          );
        }
      }
      try {
        if (opts.domainIngress) {
          await opts.domainIngress.configure(instance.customDomain, 'erp');
          report.reconciledRoutes += 1;
        }
        if (instance.customDomainStatus === 'configuring') {
          await opts.uow.instances.update(instance.id, {
            customDomainStatus: 'active',
            customDomainVerifiedAt: instance.customDomainVerifiedAt ?? now.toISOString(),
            customDomainError: null,
          });
        }
      } catch (err) {
        console.warn(
          `[self-heal] Failed writing ingress route for ERP custom domain ${instance.customDomain}:`,
          err,
        );
      }
    }
  }

  for (const website of websites) {
    if (deletingInstanceIds.has(website.instanceId)) continue;
    if (website.siteStatus === 'ready' && opts.bench && website.hostname !== website.siteName) {
      try {
        if (await opts.bench.hasSite(website.siteName)) {
          await opts.bench.addDomain(website.siteName, website.hostname);
        }
      } catch (err) {
        console.warn(`[self-heal] Failed to link website host ${website.hostname}:`, err);
      }
    }
    if (
      website.customDomain &&
      (website.customDomainStatus === 'active' || website.customDomainStatus === 'configuring')
    ) {
      if (opts.bench) {
        try {
          if (await opts.bench.hasSite(website.siteName)) {
            await opts.bench.addDomain(website.siteName, website.customDomain);
          }
        } catch (err) {
          console.warn(
            `[self-heal] Failed linking website custom domain ${website.customDomain} to Bench:`,
            err,
          );
        }
      }
      try {
        if (opts.domainIngress) {
          await opts.domainIngress.configure(website.customDomain, 'website');
          report.reconciledRoutes += 1;
        }
        if (website.customDomainStatus === 'configuring') {
          await opts.uow.websites.update(website.id, {
            customDomainStatus: 'active',
            customDomainVerifiedAt: website.customDomainVerifiedAt ?? now.toISOString(),
            customDomainError: null,
          });
        }
      } catch (err) {
        console.warn(
          `[self-heal] Failed writing ingress route for website custom domain ${website.customDomain}:`,
          err,
        );
      }
    }

    const primaryDomain = website.customDomain ?? website.hostname;
    for (const alias of website.domainAliases) {
      if (alias.status === 'active' || alias.status === 'configuring') {
        try {
          if (opts.domainIngress?.configureWebsiteAlias) {
            await opts.domainIngress.configureWebsiteAlias(alias.domain, primaryDomain);
            report.reconciledRoutes += 1;
          }
          if (alias.status === 'configuring') {
            await opts.uow.websites.updateAlias(alias.id, {
              status: 'active',
              verifiedAt: alias.verifiedAt ?? now.toISOString(),
              error: null,
            });
          }
        } catch (err) {
          console.warn(`[self-heal] Failed reconciling website alias ${alias.domain}:`, err);
        }
      }
    }
  }

  return report;
}
