export type EngineEvent<T = unknown> = { type: string; source: string; correlationId: string; occurredAt: number; payload: T };
type Handler<T> = (event: EngineEvent<T>) => void;

/** Small typed in-process bus. Transport adapters (NATS/Workers) can implement this contract later. */
export class EngineEventBus {
  private readonly handlers = new Map<string, Set<Handler<any>>>();
  subscribe<T>(type: string, handler: Handler<T>): () => void {
    if (!type || typeof handler !== 'function') throw new Error('Event type and handler are required.');
    const set = this.handlers.get(type) ?? new Set<Handler<any>>();
    set.add(handler);
    this.handlers.set(type, set);
    return () => { set.delete(handler); if (!set.size) this.handlers.delete(type); };
  }
  publish<T>(event: EngineEvent<T>): void {
    if (!event.type || !event.source || !event.correlationId || !Number.isFinite(event.occurredAt)) throw new Error('Invalid engine event envelope.');
    for (const handler of this.handlers.get(event.type) ?? []) handler(event);
  }
  clear(): void { this.handlers.clear(); }
}
