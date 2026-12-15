import type { TradeIntent } from '../contracts';

/** Final safety boundary. Broker transport is injected separately; this gate cannot buy by itself. */
export class ExecutionGate {
  private readonly inFlight = new Set<string>();
  private readonly completed = new Set<string>();
  authorize(intent: TradeIntent, now = Date.now()): { approved: boolean; reason: string } {
    if (intent.accountMode !== 'demo') return { approved: false, reason: 'Demo-only execution boundary.' };
    if (!intent.idempotencyKey || this.inFlight.has(intent.idempotencyKey) || this.completed.has(intent.idempotencyKey)) return { approved: false, reason: 'Duplicate execution key rejected.' };
    if (intent.expiresAt <= now || intent.createdAt > now + 1000) return { approved: false, reason: 'Intent expired or has an invalid timestamp.' };
    if (intent.contractType !== 'DIGITOVER' || intent.barrier !== 3 || intent.durationTicks !== 1) return { approved: false, reason: 'Intent is outside the Smart Trader Over 3 policy.' };
    return { approved: true, reason: 'Intent may be passed to the separately authenticated Deriv adapter.' };
  }
  markInFlight(key: string): void { if (this.completed.has(key) || this.inFlight.has(key)) throw new Error('Duplicate execution key.'); this.inFlight.add(key); }
  markSettled(key: string): void { if (!this.inFlight.delete(key)) throw new Error('Cannot settle an unknown execution key.'); this.completed.add(key); }
  releaseAfterConfirmedNoBuy(key: string): void { this.inFlight.delete(key); }
  hasExecuted(key: string): boolean { return this.completed.has(key) || this.inFlight.has(key); }
}
