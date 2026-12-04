import type { Instance, JobType, ProvisioningJob } from '../../shared/types.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { BenchClient } from './bench.js';
import type { DomainIngress } from './domainIngress.js';
import type { HealthWaiter } from './health.js';

export const BACKOFF_BASE_MS = 10_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

export function computeBackoffMs(attempt: number): number {
  const exp = Math.max(0, attempt - 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** exp, BACKOFF_MAX_MS);
}

export interface JobExecutionContext {
  uow: UnitOfWork;
  eventBus: DomainEventBus;
  encryptionKey: string;
  bench?: BenchClient;
  domainIngress?: DomainIngress;
  health?: HealthWaiter;
  routingMode?: 'strict' | 'best-effort' | 'skip';
  defaultErpnextAdminPassword?: string;
  onWorkspaceStorageChanged?: (instanceId: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  isCancelled: (jobId: string) => Promise<boolean>;
}

export interface JobHandler {
  readonly type: JobType;
  execute(job: ProvisioningJob, instance: Instance, ctx: JobExecutionContext): Promise<void>;
}

/**
 * Strategy Registry for background jobs.
 * Replaces the 1,140-line conditional dispatcher in legacy `src/provisioning/worker.ts`.
 */
export class JobHandlerRegistry {
  private readonly handlers = new Map<JobType, JobHandler>();

  register(handler: JobHandler): void {
    this.handlers.set(handler.type, handler);
  }

  get(type: JobType): JobHandler | undefined {
    return this.handlers.get(type);
  }

  listRegisteredTypes(): JobType[] {
    return Array.from(this.handlers.keys());
  }
}
