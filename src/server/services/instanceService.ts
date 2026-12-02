import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import type { ErpAppId, Instance, ScalingTier, User } from '../../shared/types.js';
import {
  deriveSiteNaming,
  normalizeCustomDomain,
  SCALING_TIER_SPECS,
} from '../../shared/validation.js';
import { decryptCredential, encryptCredential } from '../core/crypto.js';
import { DuplicateError, ForbiddenError, NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

export interface InstanceServiceConfig {
  baseDomain: string;
  encryptionKey: string;
  maxAttempts: number;
  verifyDns?: boolean;
}

export class InstanceService {
  private readonly uow: UnitOfWork;
  private readonly eventBus: DomainEventBus;
  private readonly config: InstanceServiceConfig;

  constructor(uow: UnitOfWork, eventBus: DomainEventBus, config: InstanceServiceConfig) {
    this.uow = uow;
    this.eventBus = eventBus;
    this.config = config;
  }

  async listFor(user: User): Promise<Instance[]> {
    return user.role === 'admin'
      ? this.uow.instances.listAll()
      : this.uow.instances.listByOwner(user.id);
  }

  async getFor(user: User, id: string): Promise<Instance> {
    const instance = await this.uow.instances.findById(id);
    if (!instance) throw new NotFoundError('Workspace not found');
    if (user.role !== 'admin' && instance.ownerUserId !== user.id) {
      throw new ForbiddenError('You do not own this workspace');
    }
    return instance;
  }

  async create(
    owner: User,
    companyName: string,
    adminPassword: string,
    idempotencyKey: string | null,
  ): Promise<Instance> {
    if (idempotencyKey) {
      const existing = await this.uow.instances.findByOwnerAndIdempotencyKey(
        owner.id,
        idempotencyKey,
      );
      if (existing) return existing;
    }

    let naming = deriveSiteNaming(companyName, this.config.baseDomain);
    const conflict = await this.uow.instances.findBySiteName(naming.siteName);
    if (conflict) {
      naming = deriveSiteNaming(
        companyName,
        this.config.baseDomain,
        randomBytes(2).toString('hex'),
      );
    }

    try {
      const instance = await this.uow.instances.create({
        ownerUserId: owner.id,
        companyName: companyName.trim(),
        siteName: naming.siteName,
        hostname: naming.hostname,
        adminPasswordCiphertext: encryptCredential(adminPassword, this.config.encryptionKey),
        idempotencyKey,
      });

      await this.uow.jobs.enqueue({
        instanceId: instance.id,
        type: 'provision',
        maxAttempts: this.config.maxAttempts,
      });

      await this.eventBus.emit({
        type: 'instance.created',
        module: 'instances',
        actorUserId: owner.id,
        targetType: 'instance',
        targetId: instance.id,
        summary: `Queued ERPNext workspace ${instance.companyName} (${instance.hostname})`,
        metadata: { siteName: instance.siteName, hostname: instance.hostname },
      });

      return instance;
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('That site name is already in use', {
          companyName: 'Choose another company name to derive a unique hostname',
        });
      }
      throw err;
    }
  }

  async rename(user: User, id: string, companyName: string): Promise<Instance> {
    const existing = await this.getFor(user, id);
    const updated = await this.uow.instances.update(existing.id, {
      companyName: companyName.trim(),
    });
    await this.eventBus.emit({
      type: 'instance.updated',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: updated.id,
      summary: `Renamed workspace to ${updated.companyName}`,
      metadata: { previousName: existing.companyName, companyName: updated.companyName },
    });
    return updated;
  }

  async revealCredentials(
    user: User,
    id: string,
  ): Promise<{ username: 'Administrator'; password: string }> {
    const instance = await this.getFor(user, id);
    if (instance.status !== 'ready') {
      throw new ValidationError('Login credentials are available once the workspace is ready');
    }
    const creds = await this.uow.instances.findCredentials(instance.id);
    if (!creds?.adminPasswordCiphertext) {
      throw new ValidationError('Rotate the Administrator password to initialize recovery access');
    }
    const password = decryptCredential(creds.adminPasswordCiphertext, this.config.encryptionKey);
    await this.eventBus.emit({
      type: 'instance.credentials_revealed',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Administrator credentials accessed for ${instance.hostname}`,
      metadata: { hostname: instance.hostname },
    });
    return { username: 'Administrator', password };
  }

  async rotateCredentials(user: User, id: string, newPassword: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (instance.status !== 'ready') {
      throw new ValidationError('Credentials can only be rotated when the workspace is ready');
    }
    const updated = await this.uow.instances.update(instance.id, {
      pendingAdminPasswordCiphertext: encryptCredential(newPassword, this.config.encryptionKey),
    });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'credentials',
      maxAttempts: this.config.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'instance.credentials_queued',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Queued Administrator password rotation for ${instance.hostname}`,
      metadata: { hostname: instance.hostname },
    });
    return updated;
  }

  async attachCustomDomain(user: User, id: string, rawDomain: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (instance.status !== 'ready') {
      throw new ValidationError('Workspace must be ready before attaching a custom domain');
    }
    let domain: string;
    try {
      domain = normalizeCustomDomain(rawDomain);
    } catch (err) {
      throw new ValidationError(err instanceof Error ? err.message : 'Invalid domain');
    }
    if (domain.endsWith(`.${this.config.baseDomain}`) || domain === this.config.baseDomain) {
      throw new ValidationError('Custom domain cannot be inside the platform base domain');
    }

    const [allInstances, existingWebsite] = await Promise.all([
      this.uow.instances.listAll(),
      this.uow.websites.findByCustomDomain(domain),
    ]);
    if (allInstances.some((other) => other.id !== instance.id && other.customDomain === domain)) {
      throw new ValidationError(`Domain ${domain} is already attached to another workspace`);
    }
    if (existingWebsite) {
      throw new ValidationError(`Domain ${domain} is already attached to a website`);
    }

    const token = `erpnext-verify=${randomBytes(8).toString('hex')}`;
    const updated = await this.uow.instances.update(instance.id, {
      customDomain: domain,
      customDomainVerificationToken: token,
      customDomainStatus: 'pending',
      customDomainCreatedAt: new Date().toISOString(),
      customDomainVerifiedAt: null,
      customDomainError: null,
    });

    await this.eventBus.emit({
      type: 'instance.domain_requested',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Custom domain ${domain} pending DNS verification`,
      metadata: { customDomain: domain },
    });
    return updated;
  }

  async verifyCustomDomain(user: User, id: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (!instance.customDomain) {
      throw new ValidationError('No custom domain is configured on this workspace');
    }
    if (this.config.verifyDns && instance.customDomainVerificationToken) {
      const txtName = `_erpnext-verification.${instance.customDomain}`;
      let records: string[][];
      try {
        records = await resolveTxt(txtName);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code: unknown }).code)
            : '';
        if (['ENODATA', 'ENOTFOUND', 'ENONAME', 'ESERVFAIL'].includes(code)) {
          throw new ValidationError(
            `DNS TXT record at ${txtName} is not visible yet. Check propagation and retry.`,
          );
        }
        throw err;
      }
      const expected = instance.customDomainVerificationToken;
      if (!records.some((r) => r.join('').includes(expected))) {
        throw new ValidationError(`TXT record at ${txtName} does not match verification token`);
      }
    }
    const updated = await this.uow.instances.update(instance.id, {
      customDomainStatus: 'configuring',
      customDomainVerifiedAt: new Date().toISOString(),
      customDomainError: null,
    });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'domain',
      maxAttempts: this.config.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'instance.domain_verified',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `DNS TXT verified for ${instance.customDomain}; provisioning TLS ingress`,
      metadata: { customDomain: instance.customDomain },
    });
    return updated;
  }

  async detachCustomDomain(user: User, id: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (!instance.customDomain) return instance;
    const updated = await this.uow.instances.update(instance.id, {
      customDomainStatus: 'removing',
    });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'domain',
      maxAttempts: this.config.maxAttempts,
    });
    return updated;
  }

  async retry(user: User, id: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (instance.status !== 'failed') {
      throw new ValidationError('Only failed workspaces can be retried');
    }
    const updated = await this.uow.instances.update(instance.id, {
      status: 'queued',
      errorMessage: null,
    });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'provision',
      maxAttempts: this.config.maxAttempts,
      cleanupBeforeRun: true,
    });
    await this.eventBus.emit({
      type: 'instance.retried',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Re-queued provisioning for ${instance.companyName}`,
      metadata: { hostname: instance.hostname },
    });
    return updated;
  }

  async stopProvisioning(user: User, id: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (!['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status)) {
      throw new ValidationError('Workspace is not currently provisioning');
    }
    const latestJob = await this.uow.jobs.findLatestForInstance(instance.id);
    if (latestJob && (latestJob.status === 'queued' || latestJob.status === 'running')) {
      await this.uow.jobs.markFailed(latestJob.id, 'Cancelled by user');
    }
    const updated = await this.uow.instances.update(instance.id, {
      status: 'failed',
      errorMessage: 'Provisioning stopped by operator',
    });
    await this.eventBus.emit({
      type: 'instance.stopped',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Stopped active provisioning for ${instance.companyName}`,
      metadata: { hostname: instance.hostname },
    });
    return updated;
  }

  async requestDelete(user: User, id: string, confirmSiteName: string): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (confirmSiteName.trim() !== instance.hostname) {
      throw new ValidationError('Confirmation hostname does not match', {
        confirmSiteName: `Type "${instance.hostname}" exactly to confirm deletion`,
      });
    }
    const updated = await this.uow.instances.update(instance.id, { status: 'deleting' });
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'delete',
      maxAttempts: this.config.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'instance.delete_queued',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Queued safe decommission for ${instance.hostname}`,
      metadata: { hostname: instance.hostname },
    });
    return updated;
  }

  async installApp(user: User, id: string, appId: ErpAppId): Promise<Instance> {
    const instance = await this.getFor(user, id);
    if (instance.status !== 'ready') {
      throw new ValidationError('Workspace must be ready before installing Frappe apps');
    }
    if (instance.installedApps.includes(appId)) {
      throw new ValidationError(`App "${appId}" is already installed on this workspace`);
    }
    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'install-app',
      appId,
      maxAttempts: this.config.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'instance.app_install_queued',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: instance.id,
      summary: `Queued Frappe app "${appId}" installation on ${instance.hostname}`,
      metadata: { appId, hostname: instance.hostname },
    });
    return instance;
  }

  async updateScaling(user: User, id: string, tier: ScalingTier): Promise<Instance> {
    const instance = await this.getFor(user, id);
    const spec = SCALING_TIER_SPECS[tier];
    const updated = await this.uow.instances.update(instance.id, {
      resources: {
        tier: spec.tier,
        workers: spec.workers,
        maxConnections: spec.maxConnections,
        storageQuotaGb: spec.storageQuotaGb,
        storageUsedGb: instance.resources.storageUsedGb,
      },
    });
    await this.eventBus.emit({
      type: 'instance.scaled',
      module: 'instances',
      actorUserId: user.id,
      targetType: 'instance',
      targetId: updated.id,
      summary: `Scaled ${updated.companyName} to ${spec.label} (${spec.workers} workers, ${spec.storageQuotaGb} GB)`,
      metadata: { tier, workers: spec.workers, storageQuotaGb: spec.storageQuotaGb },
    });
    return updated;
  }
}
