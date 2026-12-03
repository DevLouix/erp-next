import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTruemoiAuthRouter } from './src/server/auth/truemoiAuth.js';
import { loadRuntimeConfig } from './src/server/config/runtimeConfig.js';
import { DomainEventBus } from './src/server/core/eventBus.js';
import {
  connectPrismaWithRetry,
  installProcessSafetyHandlers,
  retryWithBackoff,
} from './src/server/core/resilience.js';
import { createApiRouter, type RuntimeCapabilities } from './src/server/http/apiRouter.js';
import { ProvisioningWorker } from './src/server/provisioning/worker.js';
import type { UnitOfWork } from './src/server/repositories/interfaces.js';
import { MemoryUnitOfWork } from './src/server/repositories/memoryUnitOfWork.js';
import { AdminService } from './src/server/services/adminService.js';
import { BackupService } from './src/server/services/backupService.js';
import { InstanceService } from './src/server/services/instanceService.js';
import { WebhookService } from './src/server/services/webhookService.js';
import { WebsiteService } from './src/server/services/websiteService.js';
import { createPublicWebsiteRouter } from './src/server/websites/publicRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  installProcessSafetyHandlers('api');
  const config = loadRuntimeConfig();
  const eventBus = new DomainEventBus();

  let uow: UnitOfWork;
  let disconnect: (() => Promise<void>) | undefined;
  if (config.persistenceMode === 'prisma') {
    const prismaUow = await connectPrismaWithRetry(config.DATABASE_URL);
    uow = prismaUow;
    disconnect = () => prismaUow.disconnect();
    await retryWithBackoff('bootstrap-admin check', async () => {
      const existingUsers = await uow.users.list();
      if (existingUsers.length === 0 && config.authMode === 'operator-session') {
        const bootstrapEmail = config.ADMIN_EMAILS[0] ?? 'admin@erp-control.io';
        await uow.users.upsertFromImport({
          id: 'usr_admin_1',
          oauthSubject: 'bootstrap-admin',
          email: bootstrapEmail,
          name: 'Platform Administrator',
          role: 'admin',
          disabled: false,
        });
      }
    });
  } else {
    uow = new MemoryUnitOfWork(
      config.PROVISIONING_BASE_DOMAIN,
      config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    );
  }

  const capabilities: RuntimeCapabilities = {
    persistenceMode: config.persistenceMode,
    provisioningMode: config.provisioningMode,
    ingressMode: config.ingressMode,
    authMode: config.authMode,
  };

  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: config.PROVISIONING_BASE_DOMAIN,
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
    verifyDns: config.provisioningMode === 'frappe-bench',
  });
  const websiteService = new WebsiteService(uow, instanceService, eventBus, {
    baseDomain: config.PROVISIONING_BASE_DOMAIN,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
    verifyDns: config.provisioningMode === 'frappe-bench',
  });
  const backupService = new BackupService(uow, instanceService, eventBus, {
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    baseDomain: config.PROVISIONING_BASE_DOMAIN,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  adminService.registerAuditSubscriber();

  const webhookService = new WebhookService(uow, eventBus);
  webhookService.registerSubscriber();

  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    lockTimeoutMs: config.PROVISION_LOCK_TIMEOUT_MS,
    pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
  });

  // In standalone/memory mode, run the embedded worker inside the API server.
  // In PostgreSQL mode, the dedicated `platform-worker` container owns Frappe Bench
  // and Traefik ingress jobs unless EMBEDDED_WORKER=true is explicitly set.
  if (config.persistenceMode === 'memory' || process.env.EMBEDDED_WORKER === 'true') {
    worker.start();
  }

  const app = express();
  app.set('trust proxy', 1);

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  let resolveSessionUser: ((req: express.Request) => Promise<import('./src/shared/types.js').User | null>) | undefined;
  if (config.authMode === 'truemoi-oauth') {
    const auth = createTruemoiAuthRouter(config, uow);
    app.use('/auth', auth.router);
    resolveSessionUser = auth.resolveSessionUser;
  }

  app.use(
    '/api',
    createApiRouter({
      uow,
      eventBus,
      worker,
      instanceService,
      websiteService,
      backupService,
      adminService,
      webhookService,
      baseDomain: config.PROVISIONING_BASE_DOMAIN,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      backupRoot: path.join(config.BENCH_PATH, 'archived-backups'),
      encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
      capabilities,
      resolveSessionUser,
    }),
  );

  app.use(
    createPublicWebsiteRouter({
      uow,
      resolveSessionUser,
      websiteService,
    }),
  );

  if (config.isProduction || config.SERVE_STATIC) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(config.PORT, '0.0.0.0', () => {
    console.log(
      `ERPNext Control Plane listening on http://0.0.0.0:${config.PORT} ` +
        `[db=${capabilities.persistenceMode}, provisioning=${capabilities.provisioningMode}, auth=${capabilities.authMode}]`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Shutting down API server (${signal})`);
    worker.stop();
    server.close(() => {
      void (disconnect ? disconnect().catch(() => undefined) : Promise.resolve()).finally(() => {
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

void startServer().catch((err) => {
  console.error('Fatal server startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
