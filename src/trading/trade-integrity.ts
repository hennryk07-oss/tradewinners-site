/**
 * Shared, background-only trade-integrity checks for SEVEN 7 Deriv sessions.
 *
 * Integrity failures are bounded and explicit. Market anomalies are observational
 * signals; they do not predict digits or create an indefinite execution barrier.
 * Purchase claims are one-shot for the lifetime of a bot session.
 */
import { SharedBackgroundEngines, type BackgroundEngineSnapshot } from './shared-background-engines';

export type IntegrityTick = {
  symbol: string;
  quote: number;
  epoch: number;
  digit?: number;
};

export type TickIntegrityResult = {
  accepted: boolean;
  reason: string | null;
  anomalies: Array<'PRICE_JUMP' | 'REPEATED_DIGIT_RUN'>;
};

type TickState = {
  epoch: number;
  quote: number;
  digit?: number;
  deltas: number[];
  repeatedTail: number;
};

export type ProposalIntegrityInput = {
  id?: unknown;
  ask_price?: unknown;
  valid_to?: unknown;
  spot_time?: unknown;
  contract_type?: unknown;
  underlying_symbol?: unknown;
  barrier?: unknown;
  duration?: unknown;
  duration_unit?: unknown;
};

export type ProposalIntegrityExpectation = {
  symbol: string;
  contractType: string;
  barrier?: string | number;
  duration?: number;
  durationUnit?: string;
  signalEpoch?: number;
  maxSpotDriftSeconds?: number;
};

export type PurchaseClaim = {
  accountId: string;
  accountType: 'demo' | 'real';
  botId: string;
  symbol: string;
  contractType: string;
  barrier?: string | number;
  duration: number;
  signalEpoch?: number;
  proposalId?: string;
};

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export class TradeIntegrityGuard {
  private readonly ticks = new Map<string, TickState>();
  private readonly backgroundEngines = new SharedBackgroundEngines();
  // Shared by every bot guard in this browser runtime; expiry bounds memory use.
  private static readonly purchaseClaims = new Map<string, number>();
  private static readonly purchaseClaimTtlMs = 120_000;
  private static readonly maxPurchaseClaims = 4096;
  private static readonly maxTrackedSymbols = 32;

  observeTick(tick: IntegrityTick, nowMs = Date.now()): TickIntegrityResult {
    const symbol = typeof tick.symbol === 'string' ? tick.symbol : '';
    const quote = Number(tick.quote);
    const epoch = Number(tick.epoch);
    if (!/^[A-Z0-9_]{2,30}$/.test(symbol) || !Number.isFinite(quote) || quote <= 0 ||
        !Number.isInteger(epoch) || epoch <= 0) {
      return { accepted: false, reason: 'Tick fields are invalid.', anomalies: [] };
    }

    const nowEpoch = nowMs / 1000;
    if (epoch > nowEpoch + 2) return { accepted: false, reason: 'Tick timestamp is ahead of broker time.', anomalies: [] };
    if (nowEpoch - epoch > 5) return { accepted: false, reason: 'Tick is older than the five-second freshness window.', anomalies: [] };

    const previous = this.ticks.get(symbol);
    if (previous && epoch <= previous.epoch) {
      return {
        accepted: false,
        reason: epoch === previous.epoch ? 'Duplicate tick timestamp.' : 'Out-of-order tick timestamp.',
        anomalies: [],
      };
    }

    const anomalies: TickIntegrityResult['anomalies'] = [];
    let deltas = previous?.deltas ?? [];
    let repeatedTail = tick.digit !== undefined && previous?.digit === tick.digit
      ? (previous.repeatedTail || 1) + 1
      : 1;
    if (previous) {
      const delta = Math.abs(quote - previous.quote);
      const baseline = median(deltas.slice(-8));
      // A price jump is flagged for review, never assumed to be manipulation.
      if (deltas.length >= 5 && delta > Math.max(baseline * 8, 1e-10)) anomalies.push('PRICE_JUMP');
      deltas = [...deltas, delta].slice(-12);
    }
    if (tick.digit !== undefined && (!Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9)) {
      return { accepted: false, reason: 'Tick last digit is invalid.', anomalies: [] };
    }
    if (tick.digit !== undefined && repeatedTail >= 5) anomalies.push('REPEATED_DIGIT_RUN');

    if (!previous && this.ticks.size >= TradeIntegrityGuard.maxTrackedSymbols) {
      const oldestSymbol = this.ticks.keys().next().value;
      if (oldestSymbol) this.ticks.delete(oldestSymbol);
    }
    this.ticks.delete(symbol);
    this.ticks.set(symbol, { epoch, quote, digit: tick.digit, deltas, repeatedTail });
    if (tick.digit !== undefined) this.backgroundEngines.observe({ symbol, quote, epoch, digit: tick.digit });
    return { accepted: true, reason: null, anomalies };
  }

  validateProposal(
    proposal: ProposalIntegrityInput,
    expected: ProposalIntegrityExpectation,
    nowMs = Date.now(),
  ): { valid: boolean; reason: string | null } {
    if (typeof proposal.id !== 'string' || !proposal.id.trim()) return { valid: false, reason: 'Proposal ID is missing.' };
    const askPrice = Number(proposal.ask_price);
    if (!Number.isFinite(askPrice) || askPrice <= 0) return { valid: false, reason: 'Proposal ask price is invalid.' };
    if (proposal.contract_type !== expected.contractType) return { valid: false, reason: 'Proposal contract type does not match the requested contract.' };
    if (proposal.underlying_symbol !== expected.symbol) return { valid: false, reason: 'Proposal market does not match the selected market.' };
    if (expected.barrier !== undefined && String(proposal.barrier) !== String(expected.barrier)) return { valid: false, reason: 'Proposal barrier does not match the configured barrier.' };
    if (expected.duration !== undefined && Number(proposal.duration) !== expected.duration) return { valid: false, reason: 'Proposal duration does not match the configured duration.' };
    if (expected.durationUnit !== undefined && proposal.duration_unit !== expected.durationUnit) return { valid: false, reason: 'Proposal duration unit does not match the configured unit.' };

    const nowEpoch = nowMs / 1000;
    if (proposal.valid_to !== undefined) {
      const validTo = Number(proposal.valid_to);
      if (!Number.isFinite(validTo) || validTo <= nowEpoch) return { valid: false, reason: 'Proposal has expired or has an invalid expiry.' };
    }
    if (proposal.spot_time !== undefined) {
      const spotTime = Number(proposal.spot_time);
      if (!Number.isFinite(spotTime) || spotTime > nowEpoch + 2 || nowEpoch - spotTime > 5) {
        return { valid: false, reason: 'Proposal is based on a stale or invalid market tick.' };
      }
      if (expected.signalEpoch !== undefined &&
          Math.abs(spotTime - expected.signalEpoch) > (expected.maxSpotDriftSeconds ?? 2)) {
        return { valid: false, reason: 'Proposal timestamp does not match the triggering live tick.' };
      }
    } else if (expected.signalEpoch !== undefined) {
      return { valid: false, reason: 'Proposal is missing the triggering tick timestamp.' };
    }
    return { valid: true, reason: null };
  }

  /** Atomically claim one or more purchases before any BUY is sent. */
  claimPurchases(claims: readonly PurchaseClaim[]): boolean {
    if (!claims.length) return false;
    const keys = claims.map(claim => [
      claim.accountType, claim.accountId, claim.botId, claim.symbol, claim.contractType,
      claim.barrier === undefined ? '' : String(claim.barrier), String(claim.duration),
      claim.signalEpoch === undefined ? (claim.proposalId || '') : String(claim.signalEpoch),
    ].join('|'));
    const now = Date.now();
    for (const [key, claimedAt] of TradeIntegrityGuard.purchaseClaims) {
      if (now - claimedAt > TradeIntegrityGuard.purchaseClaimTtlMs) TradeIntegrityGuard.purchaseClaims.delete(key);
    }
    if (keys.some(key => TradeIntegrityGuard.purchaseClaims.has(key)) || new Set(keys).size !== keys.length) return false;
    keys.forEach(key => TradeIntegrityGuard.purchaseClaims.set(key, now));
    while (TradeIntegrityGuard.purchaseClaims.size > TradeIntegrityGuard.maxPurchaseClaims) {
      const oldestKey = TradeIntegrityGuard.purchaseClaims.keys().next().value;
      if (!oldestKey) break;
      TradeIntegrityGuard.purchaseClaims.delete(oldestKey);
    }
    return true;
  }

  /** Only read-only operations may use bounded retries. BUYs are never retried here. */
  static retryDelayMs(attempt: number, baseMs = 100, maxMs = 1000): number | null {
    if (!Number.isInteger(attempt) || attempt < 1 || attempt > 3) return null;
    return Math.min(maxMs, baseMs * (2 ** (attempt - 1)));
  }

  static mayRetry(operation: 'read' | 'proposal' | 'buy', attempt: number, outcomeKnown: boolean): boolean {
    return operation !== 'buy' && outcomeKnown && TradeIntegrityGuard.retryDelayMs(attempt) !== null;
  }

  /** Read-only diagnostics from the shared background engines; never a trade signal. */
  getBackgroundSnapshot(symbol: string): BackgroundEngineSnapshot | null {
    return this.backgroundEngines.snapshot(symbol);
  }

  reset(): void {
    this.ticks.clear();
    this.backgroundEngines.reset();
  }
}
