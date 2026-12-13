export type SmartTraderSniperSignal = {
  symbol: string;
  digit: number;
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
 * Freezes one fixed digit-strategy scanner opportunity and rejects stale ticks or slow quotes.
 * It is a timing/integrity gate only; it never predicts a winning outcome.
 */
export class SmartTraderSniperTimingEngine {
  private signal: SmartTraderSniperSignal | null = null;

  arm(signal: SmartTraderSniperSignal): boolean {
    if (!/^[A-Z0-9_]{2,30}$/.test(signal.symbol) ||
        !Number.isInteger(signal.digit) || signal.digit < 4 || signal.digit > 9 ||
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
    latestEpoch: number | null;
    requestedAt: number;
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
    if (!signal) return reject('No frozen Smart Trader or Hybrid AI signal is active.');
    if (input.symbol !== signal.symbol || input.latestDigit !== signal.digit || input.latestEpoch !== signal.epoch) {
      return reject('The live tick changed before the proposal arrived.');
    }
    if (!Number.isFinite(proposalLatencyMs) || proposalLatencyMs < 0 ||
        proposalLatencyMs > (input.maxProposalLatencyMs ?? 1500)) {
      return reject('The Deriv proposal exceeded the 1.5-second sniper timing window.');
    }
    if (signalAgeMs === null || signalAgeMs < 0 || signalAgeMs > (input.maxSignalAgeMs ?? 1800)) {
      return reject('The frozen digit-strategy signal is older than the 1.8-second freshness window.');
    }
    return { accepted: true, reason: null, proposalLatencyMs, signalAgeMs };
  }

  clear(): void { this.signal = null; }
  snapshot(): Readonly<SmartTraderSniperSignal> | null { return this.signal; }
}
