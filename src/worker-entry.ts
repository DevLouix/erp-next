import 'dotenv/config';
import { DomainEventBus } from './server/core/eventBus.js';
import { ProvisioningWorker } from './server/provisioning/worker.js';
import { MemoryUnitOfWork } from './server/repositories/memoryUnitOfWork.js';
import { AdminService } from './server/services/adminService.js';
import { InstanceService } from './server/services/instanceService.js';
import { WebhookService } from './server/services/webhookService.js';

const BASE_DOMAIN = process.env.PROVISIONING_BASE_DOMAIN ?? 'apps.erp-control.io';
const ENCRYPTION_KEY =
  process.env.BACKUP_CREDENTIALS_ENCRYPTION_KEY ??
  'erp-next-unified-control-plane-vault-key-2026';

async function main(): Promise<void> {
  const eventBus = new DomainEventBus();
  const uow = new MemoryUnitOfWork(BASE_DOMAIN, ENCRYPTION_KEY);

  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: BASE_DOMAIN,
    encryptionKey: ENCRYPTION_KEY,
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
  console.log('ERPNext Provisioning Worker started');

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string) => {
      console.log(`Stopping provisioning worker (${signal})`);
      worker.stop();
      resolve();
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  });
}

void main().catch((err) => {
  console.error('Fatal worker error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
