import type { AuditLogEntry, Instance, ProvisioningJob, User, UserRole } from '../../shared/types.js';
import { ForbiddenError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { InstanceService } from './instanceService.js';

export class AdminService {
  private readonly uow: UnitOfWork;
  private readonly instances: InstanceService;
  private readonly eventBus: DomainEventBus;

  constructor(uow: UnitOfWork, instances: InstanceService, eventBus: DomainEventBus) {
    this.uow = uow;
    this.instances = instances;
    this.eventBus = eventBus;
  }

  /**
   * Automatic Audit Subscriber.
   * Eliminates manual `store.recordAudit(...)` boilerplate across all services.
   */
  registerAuditSubscriber(): () => void {
    return this.eventBus.on('*', async (event) => {
      if (event.type === 'job.claimed') return;
      await this.uow.audit.record({
        actorUserId: event.actorUserId,
        action: event.type,
        targetType: event.targetType,
        targetId: event.targetId,
        metadata: {
          module: event.module,
          summary: event.summary,
          ...event.metadata,
        },
      });
    });
  }

  private assertAdmin(actor: User): void {
    if (actor.role !== 'admin') {
      throw new ForbiddenError('Administrator role required');
    }
  }

  async listUsers(actor: User): Promise<User[]> {
    this.assertAdmin(actor);
    return this.uow.users.list();
  }

  async setUserRole(actor: User, targetUserId: string, role: UserRole): Promise<User> {
    this.assertAdmin(actor);
    if (actor.id === targetUserId && role !== 'admin') {
      throw new ValidationError('You cannot remove your own admin role');
    }
    const updated = await this.uow.users.setRole(targetUserId, role);
    await this.eventBus.emit({
      type: 'user.role_changed',
      module: 'identity',
      actorUserId: actor.id,
      targetType: 'user',
      targetId: updated.id,
      summary: `Changed role of ${updated.email} to ${role}`,
      metadata: { role, email: updated.email },
    });
    return updated;
  }

  async setUserDisabled(actor: User, targetUserId: string, disabled: boolean): Promise<User> {
    this.assertAdmin(actor);
    if (actor.id === targetUserId && disabled) {
      throw new ValidationError('You cannot disable your own active account');
    }
    const updated = await this.uow.users.setDisabled(targetUserId, disabled);
    await this.eventBus.emit({
      type: 'user.disabled_changed',
      module: 'identity',
      actorUserId: actor.id,
      targetType: 'user',
      targetId: updated.id,
      summary: `${disabled ? 'Disabled' : 'Enabled'} user ${updated.email}`,
      metadata: { disabled, email: updated.email },
    });
    return updated;
  }

  async listInstances(actor: User): Promise<Instance[]> {
    this.assertAdmin(actor);
    return this.uow.instances.listAll();
  }

  async listJobs(actor: User): Promise<ProvisioningJob[]> {
    this.assertAdmin(actor);
    return this.uow.jobs.listAll();
  }

  async retryInstance(actor: User, instanceId: string): Promise<Instance> {
    this.assertAdmin(actor);
    return this.instances.retry(actor, instanceId);
  }

  async listAudit(actor: User, limit = 100): Promise<AuditLogEntry[]> {
    this.assertAdmin(actor);
    return this.uow.audit.list(limit);
  }
}
