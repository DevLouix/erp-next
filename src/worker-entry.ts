import 'dotenv/config';
import { join } from 'node:path';
import { loadRuntimeConfig } from './server/config/runtimeConfig.js';
import { DomainEventBus } from './server/core/eventBus.js';
import {
  connectPrismaWithRetry,
  installProcessSafetyHandlers,
  waitForFileReady,
} from './server/core/resilience.js';
import { BenchClient } from './server/provisioning/bench.js';
import { ExecFileRunner } from './server/provisioning/commands.js';
import { TraefikFileIngress } from './server/provisioning/domainIngress.js';
import { waitForHealthy, waitForWebsitePage } from './server/provisioning/health.js';
import { runSelfHealingPass } from './server/provisioning/selfHeal.js';
import { ProvisioningWorker } from './server/provisioning/worker.js';
import type { UnitOfWork } from './server/repositories/interfaces.js';
import { MemoryUnitOfWork } from './server/repositories/memoryUnitOfWork.js';
import { AdminService } from './server/services/adminService.js';
import { InstanceService } from './server/services/instanceService.js';
import { StorageService } from './server/services/storageService.js';
import { WebhookService } from './server/services/webhookService.js';

async function main(): Promise<void> {
  installProcessSafetyHandlers('worker');
  const config = loadRuntimeConfig();
  const eventBus = new DomainEventBus();

  let uow: UnitOfWork;
  let disconnect: (() => Promise<void>) | undefined;
  if (config.persistenceMode === 'prisma') {
    const prismaUow = await connectPrismaWithRetry(config.DATABASE_URL);
    uow = prismaUow;
    disconnect = () => prismaUow.disconnect();
  } else {
    uow = new MemoryUnitOfWork(
      config.PROVISIONING_BASE_DOMAIN,
      config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    );
  }

  if (config.provisioningMode === 'frappe-bench') {
    await waitForFileReady(join(config.BENCH_PATH, 'sites', 'common_site_config.json'), 60_000);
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
    config.provisioningMode === 'frappe-bench' &&
    config.MARIADB_ROOT_PASSWORD &&
    config.ERPNEXT_ADMIN_PASSWORD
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

  const storageRoot =
    config.STORAGE_PATH?.trim() ||
    (config.provisioningMode === 'frappe-bench'
      ? join(config.BENCH_PATH, 'platform-storage')
      : join(process.cwd(), '.storage-vault'));
  const maxUploadBytes = Math.min(Math.max(config.STORAGE_MAX_FILE_MB, 1), 100) * 1024 * 1024;
  const storageService = new StorageService(uow, instanceService, eventBus, {
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    storageRoot,
    benchPath: config.BENCH_PATH,
    maxFileBytes: maxUploadBytes,
    publicBaseUrl: config.PUBLIC_BASE_URL,
    storagePublicBaseUrl: config.STORAGE_PUBLIC_BASE_URL,
    provisioningMode: config.provisioningMode,
  });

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
    onWorkspaceStorageChanged: async (instanceId) => {
      await storageService.recalculateInstanceStorage(instanceId);
    },
  });

  const healOpts = {
    uow,
    eventBus,
    bench,
    domainIngress,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
    startupRecoveryAgeMs: 30_000,
    routesDir: config.CUSTOM_DOMAIN_ROUTES_DIR,
  };

  const initialReport = await runSelfHealingPass(healOpts, true).catch((err) => {
    console.warn('[self-heal] Startup pass encountered a non-fatal error:', err);
    return null;
  });
  if (initialReport) {
    console.log('[self-heal] Startup reconciliation:', initialReport);
  }

  worker.start();
  let healingInProgress = false;
  const healTimer = setInterval(() => {
    if (healingInProgress) return;
    healingInProgress = true;
    void runSelfHealingPass(healOpts, false)
      .catch((err) => {
        console.warn('[self-heal] Periodic pass failed:', err);
      })
      .finally(() => {
        healingInProgress = false;
      });
  }, 60_000);

  console.log(
    `ERPNext Provisioning Worker started [db=${config.persistenceMode}, provisioning=${config.provisioningMode}, ingress=${config.ingressMode}]`,
  );

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string) => {
      console.log(`Stopping provisioning worker (${signal})`);
      clearInterval(healTimer);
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
