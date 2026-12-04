import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalPasscodeAuth, type LocalPasscodeAuth } from './src/server/auth/localAdminAuth.js';
import { createTruemoiAuthRouter, safeReturnTo } from './src/server/auth/truemoiAuth.js';
import { loadRuntimeConfig } from './src/server/config/runtimeConfig.js';
import { DomainEventBus } from './src/server/core/eventBus.js';
import {
  connectPrismaWithRetry,
  installProcessSafetyHandlers,
  retryWithBackoff,
} from './src/server/core/resilience.js';
import { createApiRouter, type RuntimeCapabilities } from './src/server/http/apiRouter.js';
import { createAdminProbeGuard, getClientIp } from './src/server/http/rateLimit.js';
import { BenchClient } from './src/server/provisioning/bench.js';
import { ExecFileRunner } from './src/server/provisioning/commands.js';
import { ProvisioningWorker } from './src/server/provisioning/worker.js';
import type { UnitOfWork } from './src/server/repositories/interfaces.js';
import { MemoryUnitOfWork } from './src/server/repositories/memoryUnitOfWork.js';
import { AdminService } from './src/server/services/adminService.js';
import { BackupService } from './src/server/services/backupService.js';
import { InstanceService } from './src/server/services/instanceService.js';
import { isInlinePreviewableExtension, StorageService } from './src/server/services/storageService.js';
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

  const storageRoot =
    config.STORAGE_PATH?.trim() ||
    (config.provisioningMode === 'frappe-bench'
      ? path.join(config.BENCH_PATH, 'platform-storage')
      : path.resolve(__dirname, '.storage-vault'));
  const persistentStateDir = path.join(storageRoot, '_state');

  const benchCrmClient =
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
    stateDir: persistentStateDir,
    bench: benchCrmClient,
  });
  const backupService = new BackupService(uow, instanceService, eventBus, {
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    baseDomain: config.PROVISIONING_BASE_DOMAIN,
    maxAttempts: config.PROVISION_MAX_ATTEMPTS,
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  adminService.registerAuditSubscriber();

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

  const webhookService = new WebhookService(uow, eventBus);
  webhookService.registerSubscriber();

  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
    lockTimeoutMs: config.PROVISION_LOCK_TIMEOUT_MS,
    pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
    onWorkspaceStorageChanged: async (instanceId) => {
      await storageService.recalculateInstanceStorage(instanceId);
    },
  });

  // In standalone/memory mode, run the embedded worker inside the API server.
  // In PostgreSQL mode, the dedicated `platform-worker` container owns Frappe Bench
  // and Traefik ingress jobs unless EMBEDDED_WORKER=true is explicitly set.
  if (config.persistenceMode === 'memory' || process.env.EMBEDDED_WORKER === 'true') {
    worker.start();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline HTTP edge security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  const adminProbeGuard = createAdminProbeGuard();
  let resolveSessionUser: ((req: express.Request) => Promise<import('./src/shared/types.js').User | null>) | undefined;
  let passcodeAuth: LocalPasscodeAuth | undefined;
  let requireSignedSession = false;

  if (config.authMode === 'truemoi-oauth') {
    const auth = createTruemoiAuthRouter(config, uow);
    app.use('/auth', auth.router);
    resolveSessionUser = auth.resolveSessionUser;
    requireSignedSession = true;
  } else if (config.isProduction && !config.ALLOW_INSECURE_OPERATOR_SANDBOX) {
    passcodeAuth = createLocalPasscodeAuth(config, uow, {
      stateFilePath: path.join(persistentStateDir, 'admin-claim.json'),
    });
    resolveSessionUser = passcodeAuth.resolveSessionUser;
    requireSignedSession = true;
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
      storageService,
      maxUploadBytes,
      baseDomain: config.PROVISIONING_BASE_DOMAIN,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      backupRoot: path.join(config.BENCH_PATH, 'archived-backups'),
      encryptionKey: config.BACKUP_CREDENTIALS_ENCRYPTION_KEY,
      capabilities,
      resolveSessionUser,
      requireSignedSession,
      isProduction: config.isProduction,
      passcodeAuth,
      adminProbeGuard,
    }),
  );

  // Public CDN media handler for published/public uploaded website & brand assets
  app.get(['/media/:id', '/media/:id/:filename'], (req, res) => {
    void (async () => {
      const id = String(req.params.id ?? '').trim();
      const item = await storageService.findById(id);
      if (!item || item.visibility !== 'public') {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      const { stream, cleanup } = await storageService.openFileStream(item.id);
      const safeName = item.filename.replace(/["\r\n]/g, '_');
      const allowInline =
        req.query.download !== '1' && isInlinePreviewableExtension(item.filename);

      res.setHeader('Content-Type', item.mimeType);
      res.setHeader('Content-Length', String(item.sizeBytes));
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader(
        'Content-Disposition',
        `${allowInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      stream.on('end', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(404).end();
      });
      res.on('close', cleanup);
      stream.pipe(res);
    })().catch(() => {
      if (!res.headersSent) res.status(404).type('text/plain').send('Not Found');
    });
  });

  app.use(
    createPublicWebsiteRouter({
      uow,
      resolveSessionUser,
      websiteService,
    }),
  );

  // Prevent search indexing and browser caching on control-plane admin & login pages
  app.use(['/admin', '/admin/*', '/login'], (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.path === '/admin' || req.path.startsWith('/admin/')) {
      adminProbeGuard.preCheck(req, res, next);
      return;
    }
    next();
  });

  // Edge HTTP authentication & role gate on control-plane SPA pages
  if (requireSignedSession && resolveSessionUser) {
    app.get(
      [
        '/',
        '/admin',
        '/admin/*',
        '/instances/*',
        '/dashboard/*',
        '/websites',
        '/websites/*',
        '/storage',
        '/backups',
        '/architecture',
      ],
      (req, res, next) => {
        void (async () => {
          const user = await resolveSessionUser!(req).catch(() => null);
          const isAdminRoute = req.path === '/admin' || req.path.startsWith('/admin/');
          const ip = getClientIp(req);

          if (!user || user.disabled) {
            if (isAdminRoute) {
              adminProbeGuard.recordFailure(ip, req.originalUrl);
            }
            if (req.accepts(['html', 'json']) === 'json') {
              res.status(401).json({
                error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
              });
              return;
            }
            const returnTo = safeReturnTo(req.originalUrl) ?? '/';
            res.redirect(302, `/login?returnTo=${encodeURIComponent(returnTo)}`);
            return;
          }

          if (isAdminRoute && user.role !== 'admin') {
            adminProbeGuard.recordFailure(ip, req.originalUrl);
            if (req.accepts(['html', 'json']) === 'json') {
              res.status(403).json({
                error: { code: 'FORBIDDEN', message: 'Administrator role required' },
              });
              return;
            }
            res.redirect(302, '/');
            return;
          }

          next();
        })().catch(next);
      },
    );
  }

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
