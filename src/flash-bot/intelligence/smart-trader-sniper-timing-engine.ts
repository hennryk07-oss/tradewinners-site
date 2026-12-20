export type SmartTraderSniperSignal = {
  symbol: string;
  digit: number;
  quote: number;
  contractType?: 'DIGITOVER' | 'DIGITUNDER';
  barrier?: 2 | 3 | 7;
  epoch: number;
  createdAt: number;
};

export type SmartTraderSniperDecision = {
  accepted: boolean;
  reason: string | null;
  proposalLatencyMs: number | null;
  signalAgeMs: number | null;
};

/**
 * Freezes one directional Smart Trader opportunity and rejects stale ticks or slow quotes.
 * It is a timing/integrity gate only; it never predicts a winning outcome.
 */
export class SmartTraderSniperTimingEngine {
  private signal: SmartTraderSniperSignal | null = null;

  arm(signal: SmartTraderSniperSignal): boolean {
    if (!/^[A-Z0-9_]{2,30}$/.test(signal.symbol) ||
        !Number.isInteger(signal.digit) || signal.digit < 0 || signal.digit > 9 ||
        !Number.isFinite(signal.quote) || signal.quote <= 0 ||
        (signal.contractType === 'DIGITOVER' && ((signal.barrier !== 2 && signal.barrier !== 3) || (signal.barrier === 2 ? signal.digit !== 3 : signal.digit < 3 || signal.digit > 9))) ||
        (signal.contractType === 'DIGITUNDER' && (signal.barrier !== 7 || signal.digit !== 8)) ||
        (!signal.contractType && (signal.digit < 3 || signal.digit > 9)) ||
        !Number.isSafeInteger(signal.epoch) || signal.epoch <= 0 ||
        !Number.isFinite(signal.createdAt) || signal.createdAt <= 0) {
      this.signal = null;
      return false;
    }
    this.signal = Object.freeze({ ...signal });
    return true;
  }

  validateProposal(input: {
    symbol: string;
    latestDigit: number | null;
    latestQuote: number | null;
    latestEpoch: number | null;
    requestedAt: number;
    contractType?: 'DIGITOVER' | 'DIGITUNDER';
    barrier?: 2 | 3 | 7;
    nowMs?: number;
    maxProposalLatencyMs?: number;
    maxSignalAgeMs?: number;
  }): SmartTraderSniperDecision {
    const nowMs = input.nowMs ?? Date.now();
    const proposalLatencyMs = nowMs - input.requestedAt;
    const signalAgeMs = this.signal ? nowMs - this.signal.createdAt : null;
    const reject = (reason: string): SmartTraderSniperDecision =>
      ({ accepted: false, reason, proposalLatencyMs, signalAgeMs });
    const signal = this.signal;
    if (!signal) return reject('No frozen Smart Trader directional signal is active.');
    if (input.symbol !== signal.symbol || input.latestDigit !== signal.digit || input.latestQuote !== signal.quote || input.latestEpoch !== signal.epoch ||
        (input.contractType !== undefined && signal.contractType !== undefined && input.contractType !== signal.contractType) ||
        (input.barrier !== undefined && signal.barrier !== undefined && input.barrier !== signal.barrier)) {
      return reject('The live tick changed before the proposal arrived.');
    }
    if (!Number.isFinite(proposalLatencyMs) || proposalLatencyMs < 0 ||
        proposalLatencyMs > (input.maxProposalLatencyMs ?? 1500)) {
      return reject('The Deriv proposal exceeded the 1.5-second sniper timing window.');
    }
    if (signalAgeMs === null || signalAgeMs < 0 || signalAgeMs > (input.maxSignalAgeMs ?? 1800)) {
      return reject('The frozen Smart Trader signal is older than the 1.8-second freshness window.');
    }
    return { accepted: true, reason: null, proposalLatencyMs, signalAgeMs };
  }

  clear(): void { this.signal = null; }
  snapshot(): Readonly<SmartTraderSniperSignal> | null { return this.signal; }
}
