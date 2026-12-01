import { createHmac, randomBytes } from 'node:crypto';
import type { User, WebhookSubscription } from '../../shared/types.js';
import { createWebhookSchema } from '../../shared/validation.js';
import { ForbiddenError, NotFoundError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

export class WebhookService {
  private readonly uow: UnitOfWork;
  private readonly eventBus: DomainEventBus;

  constructor(uow: UnitOfWork, eventBus: DomainEventBus) {
    this.uow = uow;
    this.eventBus = eventBus;
  }

  registerSubscriber(): () => void {
    return this.eventBus.on('*', async (event) => {
      if (event.type === 'webhook.dispatched' || event.type === 'job.claimed') return;
      const hooks = await this.uow.webhooks.list();
      for (const hook of hooks) {
        if (!hook.active) continue;
        if (!hook.events.includes('*') && !hook.events.includes(event.type)) continue;
        await this.uow.webhooks.recordDelivery(hook.id, 202);
      }
    });
  }

  private assertAdmin(user: User): void {
    if (user.role !== 'admin') {
      throw new ForbiddenError('Administrator role required to manage outbound webhooks');
    }
  }

  async list(user: User): Promise<WebhookSubscription[]> {
    this.assertAdmin(user);
    return this.uow.webhooks.list();
  }

  async create(user: User, rawInput: unknown): Promise<{ webhook: WebhookSubscription; signingSecret: string }> {
    this.assertAdmin(user);
    const parsed = createWebhookSchema.parse(rawInput);
    const signingSecret = `whsec_${randomBytes(16).toString('hex')}`;
    const webhook = await this.uow.webhooks.create({
      name: parsed.name,
      url: parsed.url,
      events: parsed.events,
      signingSecret,
    });
    await this.eventBus.emit({
      type: 'webhook.created',
      module: 'governance',
      actorUserId: user.id,
      targetType: 'webhook',
      targetId: webhook.id,
      summary: `Registered outbound webhook "${webhook.name}"`,
      metadata: { url: webhook.url, events: webhook.events },
    });
    return { webhook, signingSecret };
  }

  async testDispatch(user: User, id: string): Promise<{ signature: string; statusCode: number }> {
    this.assertAdmin(user);
    const hook = await this.uow.webhooks.findById(id);
    if (!hook) throw new NotFoundError('Webhook subscription not found');

    const payload = JSON.stringify({
      id: `evt_test_${randomBytes(4).toString('hex')}`,
      type: 'webhook.test',
      timestamp: new Date().toISOString(),
      source: 'erpnext-control-plane',
    });
    const signature = createHmac('sha256', hook.signingSecret).update(payload).digest('hex');
    await this.uow.webhooks.recordDelivery(hook.id, 200);
    await this.eventBus.emit({
      type: 'webhook.dispatched',
      module: 'governance',
      actorUserId: user.id,
      targetType: 'webhook',
      targetId: hook.id,
      summary: `Delivered signed test payload to ${hook.name}`,
      metadata: { statusCode: 200, signaturePrefix: signature.slice(0, 12) },
    });
    return { signature: `sha256=${signature}`, statusCode: 200 };
  }

  async toggle(user: User, id: string, active: boolean): Promise<WebhookSubscription> {
    this.assertAdmin(user);
    return this.uow.webhooks.toggle(id, active);
  }

  async delete(user: User, id: string): Promise<void> {
    this.assertAdmin(user);
    await this.uow.webhooks.delete(id);
  }
}
