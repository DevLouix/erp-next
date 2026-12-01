import { randomUUID } from 'node:crypto';
import type { DomainEvent, DomainEventType } from '../../shared/types.js';

export type DomainEventListener = (event: DomainEvent) => void | Promise<void>;

export interface EmitEventInput {
  type: DomainEventType;
  module: string;
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Typed Domain Event Bus.
 *
 * Replaces scattered imperative cross-service calls and inline `recordAudit`
 * calls with decoupled publish/subscribe communication across bounded modules.
 */
export class DomainEventBus {
  private readonly listeners = new Map<DomainEventType | '*', Set<DomainEventListener>>();
  private readonly recentEvents: DomainEvent[] = [];
  private readonly maxHistory = 150;
  private totalCount = 0;

  on(type: DomainEventType | '*', listener: DomainEventListener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  async emit(input: EmitEventInput): Promise<DomainEvent> {
    const event: DomainEvent = {
      id: randomUUID(),
      type: input.type,
      module: input.module,
      actorUserId: input.actorUserId ?? null,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      summary: input.summary,
      metadata: input.metadata ?? {},
      timestamp: new Date().toISOString(),
    };

    this.totalCount += 1;
    this.recentEvents.unshift(event);
    if (this.recentEvents.length > this.maxHistory) {
      this.recentEvents.length = this.maxHistory;
    }

    const specific = this.listeners.get(event.type);
    const wildcard = this.listeners.get('*');
    const allListeners = [
      ...(specific ? Array.from(specific) : []),
      ...(wildcard ? Array.from(wildcard) : []),
    ];

    for (const listener of allListeners) {
      try {
        await listener(event);
      } catch (err) {
        console.error(`[EventBus] Listener failed for ${event.type}:`, err);
      }
    }

    return event;
  }

  getRecent(limit = 50): DomainEvent[] {
    return this.recentEvents.slice(0, limit);
  }

  getTotalEmitted(): number {
    return this.totalCount;
  }
}
