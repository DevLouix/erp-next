import { createHmac, randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { DomainEvent, User, WebhookSubscription } from '../../shared/types.js';
import { createWebhookSchema } from '../../shared/validation.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

export type WebhookDnsLookup = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

export interface WebhookServiceOptions {
  fetchFn?: typeof fetch;
  lookupFn?: WebhookDnsLookup;
  timeoutMs?: number;
  allowPrivateNetworksForTest?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const family = isIP(cleaned);
  if (family === 4) {
    return isBlockedIpv4(cleaned);
  }
  if (family !== 6) {
    return true;
  }
  if (cleaned === '::' || cleaned === '::1') return true;
  // IPv4-mapped IPv6 dotted form ::ffff:127.0.0.1
  if (cleaned.startsWith('::ffff:')) {
    const rest = cleaned.slice('::ffff:'.length);
    if (isIP(rest) === 4) return isBlockedIpv4(rest);
    const hexParts = rest.split(':');
    if (hexParts.length === 2 && hexParts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isBlockedIpv4(ipv4);
    }
  }
  // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8
  const firstSegment = cleaned.split(':')[0] || '0';
  const firstWord = parseInt(firstSegment, 16);
  if (Number.isNaN(firstWord)) return true;
  if ((firstWord & 0xfe00) === 0xfc00) return true;
  if ((firstWord & 0xffc0) === 0xfe80) return true;
  if ((firstWord & 0xff00) === 0xff00) return true;
  return false;
}

export async function assertSafeWebhookDestination(
  rawUrl: string,
  lookupFn: WebhookDnsLookup,
  allowPrivateNetworks = false,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('Invalid webhook URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('Webhook URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError('Webhook URL must not include embedded credentials');
  }
  if (allowPrivateNetworks) {
    return parsed;
  }

  const hostname = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new ValidationError('Webhook destination host is not allowed (private or local address)');
  }

  if (isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new ValidationError('Webhook IP destination must be publicly routable');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookupFn(hostname, { all: true });
  } catch {
    throw new ValidationError(`Unable to resolve webhook hostname "${hostname}"`);
  }
  if (!resolved || resolved.length === 0) {
    throw new ValidationError(`Webhook hostname "${hostname}" did not resolve to any IP address`);
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new ValidationError(
        `Webhook destination "${hostname}" resolves to a private or reserved network address`,
      );
    }
  }
  return parsed;
}

export class WebhookService {
  private readonly uow: UnitOfWork;
  private readonly eventBus: DomainEventBus;
  private readonly fetchFn: typeof fetch;
  private readonly lookupFn: WebhookDnsLookup;
  private readonly timeoutMs: number;
  private readonly allowPrivateNetworks: boolean;

  constructor(
    uow: UnitOfWork,
    eventBus: DomainEventBus,
    options: WebhookServiceOptions = {},
  ) {
    this.uow = uow;
    this.eventBus = eventBus;
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.lookupFn = options.lookupFn ?? ((hostname, opts) => dnsLookup(hostname, opts));
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.allowPrivateNetworks = options.allowPrivateNetworksForTest === true;
  }

  registerSubscriber(): () => void {
    return this.eventBus.on('*', async (event) => {
      if (event.type === 'webhook.dispatched' || event.type === 'job.claimed') return;
      const hooks = await this.uow.webhooks.list();
      for (const hook of hooks) {
        if (!hook.active) continue;
        if (!hook.events.includes('*') && !hook.events.includes(event.type)) continue;
        void this.dispatchEventToHook(hook.id, event).catch((err) => {
          console.warn(`[webhook] Background delivery failed for ${hook.id}:`, err);
        });
      }
    });
  }

  private async dispatchEventToHook(hookId: string, event: DomainEvent): Promise<void> {
    const hook = await this.uow.webhooks.findById(hookId);
    if (!hook || !hook.active) return;
    const payload = JSON.stringify({
      id: `evt_${randomBytes(6).toString('hex')}`,
      type: event.type,
      module: event.module,
      timestamp: event.timestamp ?? new Date().toISOString(),
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      summary: event.summary,
      metadata: event.metadata ?? null,
      source: 'erpnext-control-plane',
    });
    const result = await this.deliverSignedPayload(hook, event.type, payload);
    await this.uow.webhooks.recordDelivery(hook.id, result.statusCode);
  }

  private async deliverSignedPayload(
    hook: WebhookSubscription & { signingSecret: string },
    eventType: string,
    payload: string,
  ): Promise<{ ok: boolean; signature: string; statusCode: number; error?: string }> {
    const hexSig = createHmac('sha256', hook.signingSecret).update(payload).digest('hex');
    const signature = `sha256=${hexSig}`;

    try {
      const target = await assertSafeWebhookDestination(
        hook.url,
        this.lookupFn,
        this.allowPrivateNetworks,
      );
      const response = await this.fetchFn(target.toString(), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'ERPNext-Control-Plane-Webhooks/1.0',
          'X-Webhook-Event': eventType,
          'X-Webhook-Signature': signature,
        },
        body: payload,
      });

      const statusCode = response.status;
      if (statusCode >= 300 && statusCode < 400) {
        return {
          ok: false,
          signature,
          statusCode,
          error: `Webhook endpoint returned redirect HTTP ${statusCode}; redirects are blocked`,
        };
      }
      if (statusCode < 200 || statusCode >= 300) {
        return {
          ok: false,
          signature,
          statusCode,
          error: `Webhook endpoint responded with HTTP ${statusCode}`,
        };
      }
      return { ok: true, signature, statusCode };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Outbound webhook delivery failed';
      return {
        ok: false,
        signature,
        statusCode: 0,
        error: message,
      };
    }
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
    await assertSafeWebhookDestination(parsed.url, this.lookupFn, this.allowPrivateNetworks);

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

  async testDispatch(
    user: User,
    id: string,
  ): Promise<{ ok: boolean; signature: string; statusCode: number; error?: string }> {
    this.assertAdmin(user);
    const hook = await this.uow.webhooks.findById(id);
    if (!hook) throw new NotFoundError('Webhook subscription not found');

    const payload = JSON.stringify({
      id: `evt_test_${randomBytes(4).toString('hex')}`,
      type: 'webhook.test',
      timestamp: new Date().toISOString(),
      source: 'erpnext-control-plane',
    });

    const result = await this.deliverSignedPayload(hook, 'webhook.test', payload);
    await this.uow.webhooks.recordDelivery(hook.id, result.statusCode);
    await this.eventBus.emit({
      type: 'webhook.dispatched',
      module: 'governance',
      actorUserId: user.id,
      targetType: 'webhook',
      targetId: hook.id,
      summary: result.ok
        ? `Delivered signed test payload to ${hook.name} (HTTP ${result.statusCode})`
        : `Webhook test delivery to ${hook.name} failed (${result.error ?? `HTTP ${result.statusCode}`})`,
      metadata: {
        ok: result.ok,
        statusCode: result.statusCode,
        signaturePrefix: result.signature.slice(0, 19),
        error: result.error ?? null,
      },
    });
    return result;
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
