import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import {
  BackupSiteHandler,
  ConfigureDomainHandler,
  DeleteInstanceHandler,
  InstallAppHandler,
  ProvisionInstanceHandler,
  RestoreSiteHandler,
  RotateCredentialsHandler,
  WebsiteDomainAliasHandler,
  WebsiteDomainHandler,
  WebsiteProvisionHandler,
  WebsitePublishHandler,
  WebsiteSyncHandler,
} from './handlers.js';
import type { BenchClient } from './bench.js';
import type { DomainIngress } from './domainIngress.js';
import type { HealthWaiter } from './health.js';
import { computeBackoffMs, JobHandlerRegistry, type JobExecutionContext } from './jobHandler.js';

export interface WorkerOptions {
  uow: UnitOfWork;
  eventBus: DomainEventBus;
  encryptionKey: string;
  lockTimeoutMs?: number;
  pollIntervalMs?: number;
  bench?: BenchClient;
  domainIngress?: DomainIngress;
  health?: HealthWaiter;
  routingMode?: 'strict' | 'best-effort' | 'skip';
  defaultErpnextAdminPassword?: string;
  onWorkspaceStorageChanged?: (instanceId: string) => Promise<void>;
}

/**
 * Modular Provisioning Worker.
 *
 * Recovers stale locks, claims queued jobs, delegates execution to the
 * `JobHandlerRegistry` strategy pipeline, and handles retries/backoff uniformly.
 */
export class ProvisioningWorker {
  readonly registry: JobHandlerRegistry;
  private readonly uow: UnitOfWork;
  private readonly eventBus: DomainEventBus;
  private readonly encryptionKey: string;
  private readonly lockTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly bench?: BenchClient;
  private readonly domainIngress?: DomainIngress;
  private readonly health?: HealthWaiter;
  private readonly routingMode?: 'strict' | 'best-effort' | 'skip';
  private readonly defaultErpnextAdminPassword?: string;
  private readonly onWorkspaceStorageChanged?: (instanceId: string) => Promise<void>;
  private timer: ReturnType<typeof setInterval> | null = null;
  private processing = false;

  constructor(options: WorkerOptions) {
    this.uow = options.uow;
    this.eventBus = options.eventBus;
    this.encryptionKey = options.encryptionKey;
    this.lockTimeoutMs = options.lockTimeoutMs ?? 15 * 60_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 600;
    this.bench = options.bench;
    this.domainIngress = options.domainIngress;
    this.health = options.health;
    this.routingMode = options.routingMode;
    this.defaultErpnextAdminPassword = options.defaultErpnextAdminPassword;
    this.onWorkspaceStorageChanged = options.onWorkspaceStorageChanged;
    this.registry = new JobHandlerRegistry();
    this.registerDefaultHandlers();
  }

  private registerDefaultHandlers(): void {
    this.registry.register(new ProvisionInstanceHandler());
    this.registry.register(new DeleteInstanceHandler());
    this.registry.register(new BackupSiteHandler());
    this.registry.register(new RestoreSiteHandler());
    this.registry.register(new RotateCredentialsHandler());
    this.registry.register(new ConfigureDomainHandler());
    this.registry.register(new InstallAppHandler());
    this.registry.register(new WebsiteProvisionHandler());
    this.registry.register(new WebsitePublishHandler());
    this.registry.register(new WebsiteSyncHandler());
    this.registry.register(new WebsiteDomainHandler());
    this.registry.register(new WebsiteDomainAliasHandler());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        console.error('[worker] Unhandled tick error:', err);
      });
    }, this.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  async tick(): Promise<boolean> {
    if (this.processing) return false;
    this.processing = true;
    try {
      const now = new Date();
      let job;
      try {
        await this.uow.jobs.recoverStale(now, this.lockTimeoutMs);
        job = await this.uow.jobs.claimNext(now);
      } catch (err) {
        console.warn('[worker] Failed polling job queue (will retry next tick):', err);
        return false;
      }
      if (!job) return false;

      await this.eventBus.emit({
        type: 'job.claimed',
        module: 'provisioning',
        targetType: 'job',
        targetId: job.id,
        summary: `Worker claimed ${job.type} job (attempt ${job.attempts}/${job.maxAttempts})`,
        metadata: { jobType: job.type, instanceId: job.instanceId, attempt: job.attempts },
      });

      const instance = await this.uow.instances.findById(job.instanceId);
      if (!instance) {
        await this.uow.jobs.markFailed(job.id, 'Workspace no longer exists');
        return true;
      }

      const handler = this.registry.get(job.type);
      if (!handler) {
        await this.uow.jobs.markFailed(job.id, `No handler registered for job type: ${job.type}`);
        return true;
      }

      const ctx: JobExecutionContext = {
        uow: this.uow,
        eventBus: this.eventBus,
        encryptionKey: this.encryptionKey,
        bench: this.bench,
        domainIngress: this.domainIngress,
        health: this.health,
        routingMode: this.routingMode,
        defaultErpnextAdminPassword: this.defaultErpnextAdminPassword,
        onWorkspaceStorageChanged: this.onWorkspaceStorageChanged,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        isCancelled: async (jobId) => {
          const latest = await this.uow.jobs.findById(jobId);
          return !latest || latest.status !== 'running';
        },
      };

      try {
        await handler.execute(job, instance, ctx);
        const current = await this.uow.jobs.findById(job.id);
        if (current && current.status === 'running') {
          await this.uow.jobs.markCompleted(job.id);
          await this.eventBus.emit({
            type: 'job.completed',
            module: 'provisioning',
            targetType: 'job',
            targetId: job.id,
            summary: `Completed ${job.type} job for ${instance.companyName}`,
            metadata: { jobType: job.type, instanceId: instance.id },
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (job.attempts < job.maxAttempts) {
          const nextRun = new Date(Date.now() + computeBackoffMs(job.attempts));
          await this.uow.jobs.reschedule(job.id, nextRun, message);
          await this.eventBus.emit({
            type: 'job.retried',
            module: 'provisioning',
            targetType: 'job',
            targetId: job.id,
            summary: `Scheduled retry for ${job.type} job (${job.attempts}/${job.maxAttempts})`,
            metadata: { error: message, nextRunAt: nextRun.toISOString() },
          });
        } else {
          await this.uow.jobs.markFailed(job.id, message);
          if (job.type === 'provision') {
            await this.uow.instances.update(instance.id, { status: 'failed', errorMessage: message });
          }
          await this.eventBus.emit({
            type: 'job.failed',
            module: 'provisioning',
            targetType: 'job',
            targetId: job.id,
            summary: `Job ${job.type} exhausted retries: ${message}`,
            metadata: { error: message, instanceId: instance.id },
          });
        }
      }
      return true;
    } finally {
      this.processing = false;
    }
  }
}
