import 'dotenv/config';
import { loadRuntimeConfig } from './server/config/runtimeConfig.js';
import { DomainEventBus } from './server/core/eventBus.js';
import { BenchClient } from './server/provisioning/bench.js';
import { ExecFileRunner } from './server/provisioning/commands.js';
import { TraefikFileIngress } from './server/provisioning/domainIngress.js';
import { waitForHealthy, waitForWebsitePage } from './server/provisioning/health.js';
import { ProvisioningWorker } from './server/provisioning/worker.js';
import type { UnitOfWork } from './server/repositories/interfaces.js';
import { MemoryUnitOfWork } from './server/repositories/memoryUnitOfWork.js';
import { PrismaUnitOfWork } from './server/repositories/prismaUnitOfWork.js';
import { AdminService } from './server/services/adminService.js';
import { InstanceService } from './server/services/instanceService.js';
import { WebhookService } from './server/services/webhookService.js';

async function main(): Promise<void> {
  const config = loadRuntimeConfig();
  const eventBus = new DomainEventBus();

  let uow: UnitOfWork;
  let disconnect: (() => Promise<void>) | undefined;
  if (config.persistenceMode === 'prisma') {
    const prismaUow = await PrismaUnitOfWork.create(config.DATABASE_URL);
    uow = prismaUow;
    disconnect = () => prismaUow.disconnect();
  } else {
    uow = new MemoryUnitOfWork(
      config.PROVISIONING_BASE_DOMAIN,
      config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    );
  }

  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: config.PROVISIONING_BASE_DOMAIN,
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
    verifyDns: config.provisioningMode === 'frappe-bench',
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  adminService.registerAuditSubscriber();

  const webhookService = new WebhookService(uow, eventBus);
  webhookService.registerSubscriber();

  const bench =
    config.provisioningMode === 'frappe-bench' && config.MARIADB_ROOT_PASSWORD && config.ERPNEXT_ADMIN_PASSWORD
      ? new BenchClient(new ExecFileRunner(), {
          benchBin: config.BENCH_BIN,
          benchPath: config.BENCH_PATH,
          mariadbRootPassword: config.MARIADB_ROOT_PASSWORD,
          erpnextAdminPassword: config.ERPNEXT_ADMIN_PASSWORD,
          mariadbHost: config.MARIADB_HOST,
          erpnextApp: 'erpnext',
        })
      : undefined;

  const domainIngress =
    config.CUSTOM_DOMAIN_INGRESS_MODE === 'traefik-file'
      ? new TraefikFileIngress({
          routesDir: config.CUSTOM_DOMAIN_ROUTES_DIR,
          upstreamUrl: config.CUSTOM_DOMAIN_UPSTREAM_URL,
          websiteUpstreamUrl: config.WEBSITE_DOMAIN_UPSTREAM_URL,
          certResolver: config.CUSTOM_DOMAIN_CERT_RESOLVER,
          httpEntryPoint: config.CUSTOM_DOMAIN_HTTP_ENTRYPOINT,
          httpsEntryPoint: config.CUSTOM_DOMAIN_HTTPS_ENTRYPOINT,
        })
      : undefined;

  const health =
    config.provisioningMode === 'frappe-bench'
      ? {
          waitForHealthy: (hostname: string) =>
            waitForHealthy(hostname, {
              timeoutMs: config.HEALTHCHECK_TIMEOUT_MS,
              intervalMs: config.HEALTHCHECK_INTERVAL_MS,
              baseUrl: config.HEALTHCHECK_BASE_URL,
            }),
          waitForWebsitePage: (hostname: string, slug: string) =>
            waitForWebsitePage(hostname, slug, {
              timeoutMs: config.HEALTHCHECK_TIMEOUT_MS,
              intervalMs: config.HEALTHCHECK_INTERVAL_MS,
              baseUrl: config.HEALTHCHECK_BASE_URL,
            }),
        }
      : undefined;

  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    lockTimeoutMs: config.PROVISION_LOCK_TIMEOUT_MS,
    pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
    bench,
    domainIngress,
    health,
    routingMode: config.PROVISION_ROUTING_MODE,
    defaultErpnextAdminPassword: config.ERPNEXT_ADMIN_PASSWORD,
  });

async function reconcileIngressAndSites(
  uow: UnitOfWork,
  bench?: BenchClient,
  domainIngress?: TraefikFileIngress,
): Promise<void> {
  if (!bench && !domainIngress) return;
  try {
    const [instances, websites] = await Promise.all([
      uow.instances.listAll(),
      uow.websites.listAll(),
    ]);

    for (const instance of instances) {
      if (instance.status === 'deleting') continue;
      if (instance.status === 'ready' && bench && instance.hostname !== instance.siteName) {
        try {
          if (await bench.hasSite(instance.siteName)) {
            await bench.addDomain(instance.siteName, instance.hostname);
          }
        } catch (err) {
          console.warn(`[reconcile] Failed to link hostname ${instance.hostname}:`, err);
        }
      }
      if (
        instance.customDomain &&
        (instance.customDomainStatus === 'active' || instance.customDomainStatus === 'configuring')
      ) {
        if (bench) {
          try {
            if (await bench.hasSite(instance.siteName)) {
              await bench.addDomain(instance.siteName, instance.customDomain);
            }
          } catch (err) {
            console.warn(
              `[reconcile] Failed linking ERP custom domain ${instance.customDomain} to Bench:`,
              err,
            );
          }
        }
        try {
          if (domainIngress) {
            await domainIngress.configure(instance.customDomain, 'erp');
          }
          if (instance.customDomainStatus === 'configuring') {
            await uow.instances.update(instance.id, {
              customDomainStatus: 'active',
              customDomainVerifiedAt: instance.customDomainVerifiedAt ?? new Date().toISOString(),
              customDomainError: null,
            });
          }
        } catch (err) {
          console.warn(
            `[reconcile] Failed writing ingress route for ERP custom domain ${instance.customDomain}:`,
            err,
          );
        }
      }
    }

    for (const website of websites) {
      if (website.siteStatus === 'ready' && bench && website.hostname !== website.siteName) {
        try {
          if (await bench.hasSite(website.siteName)) {
            await bench.addDomain(website.siteName, website.hostname);
          }
        } catch (err) {
          console.warn(`[reconcile] Failed to link website host ${website.hostname}:`, err);
        }
      }
      if (
        website.customDomain &&
        (website.customDomainStatus === 'active' || website.customDomainStatus === 'configuring')
      ) {
        if (bench) {
          try {
            if (await bench.hasSite(website.siteName)) {
              await bench.addDomain(website.siteName, website.customDomain);
            }
          } catch (err) {
            console.warn(
              `[reconcile] Failed linking website custom domain ${website.customDomain} to Bench:`,
              err,
            );
          }
        }
        try {
          if (domainIngress) {
            await domainIngress.configure(website.customDomain, 'website');
          }
          if (website.customDomainStatus === 'configuring') {
            await uow.websites.update(website.id, {
              customDomainStatus: 'active',
              customDomainVerifiedAt: website.customDomainVerifiedAt ?? new Date().toISOString(),
              customDomainError: null,
            });
          }
        } catch (err) {
          console.warn(
            `[reconcile] Failed writing ingress route for website custom domain ${website.customDomain}:`,
            err,
          );
        }
      }
      const primaryDomain = website.customDomain ?? website.hostname;
      for (const alias of website.domainAliases) {
        if (alias.status === 'active' || alias.status === 'configuring') {
          try {
            if (domainIngress) {
              await domainIngress.configureWebsiteAlias(alias.domain, primaryDomain);
            }
            if (alias.status === 'configuring') {
              await uow.websites.updateAlias(alias.id, {
                status: 'active',
                verifiedAt: alias.verifiedAt ?? new Date().toISOString(),
                error: null,
              });
            }
          } catch (err) {
            console.warn(
              `[reconcile] Failed reconciling website alias ${alias.domain}:`,
              err,
            );
          }
        }
      }
    }
  } catch (err) {
    console.warn('[reconcile] Startup ingress reconciliation encountered an error:', err);
  }
}

  await reconcileIngressAndSites(uow, bench, domainIngress);
  worker.start();
  console.log(
    `ERPNext Provisioning Worker started [db=${config.persistenceMode}, provisioning=${config.provisioningMode}, ingress=${config.ingressMode}]`,
  );

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string) => {
      console.log(`Stopping provisioning worker (${signal})`);
      worker.stop();
      resolve();
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  });

  if (disconnect) {
    await disconnect();
  }
}

void main().catch((err) => {
  console.error('Fatal worker error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
