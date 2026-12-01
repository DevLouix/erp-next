import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainEventBus } from './src/server/core/eventBus.js';
import { createApiRouter } from './src/server/http/apiRouter.js';
import { ProvisioningWorker } from './src/server/provisioning/worker.js';
import { MemoryUnitOfWork } from './src/server/repositories/memoryUnitOfWork.js';
import { AdminService } from './src/server/services/adminService.js';
import { BackupService } from './src/server/services/backupService.js';
import { InstanceService } from './src/server/services/instanceService.js';
import { WebhookService } from './src/server/services/webhookService.js';
import { WebsiteService } from './src/server/services/websiteService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);
const BASE_DOMAIN = process.env.PROVISIONING_BASE_DOMAIN ?? 'apps.erp-control.io';
const ENCRYPTION_KEY =
  process.env.BACKUP_CREDENTIALS_ENCRYPTION_KEY ??
  'erp-next-unified-control-plane-vault-key-2026';

async function startServer(): Promise<void> {
  const eventBus = new DomainEventBus();
  const uow = new MemoryUnitOfWork(BASE_DOMAIN, ENCRYPTION_KEY);

  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: BASE_DOMAIN,
    encryptionKey: ENCRYPTION_KEY,
    maxAttempts: 5,
  });
  const websiteService = new WebsiteService(uow, instanceService, eventBus, {
    baseDomain: BASE_DOMAIN,
    maxAttempts: 5,
  });
  const backupService = new BackupService(uow, instanceService, eventBus, {
    encryptionKey: ENCRYPTION_KEY,
    baseDomain: BASE_DOMAIN,
    maxAttempts: 5,
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  adminService.registerAuditSubscriber();

  const webhookService = new WebhookService(uow, eventBus);
  webhookService.registerSubscriber();

  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey: ENCRYPTION_KEY,
    pollIntervalMs: 500,
  });
  worker.start();

  const app = express();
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
      baseDomain: BASE_DOMAIN,
    }),
  );

  if (process.env.NODE_ENV === 'production' || process.env.SERVE_STATIC === 'true') {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ERPNext Control Plane listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
