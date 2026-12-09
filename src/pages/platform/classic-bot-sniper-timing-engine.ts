export type ClassicBotSniperSignal = {
  symbol: string;
  target: 3;
  digit: number;
  epoch: number;
  createdAt: number;
};

export type SniperTimingDecision = {
  accepted: boolean;
  reason: string | null;
  proposalLatencyMs: number | null;
  signalAgeMs: number | null;
};

/** Freezes one eligible Over 3 trigger and rejects stale or mismatched quotes. */
export class ClassicBotSniperTimingEngine {
  private signal: ClassicBotSniperSignal | null = null;

  arm(signal: ClassicBotSniperSignal): boolean {
    if (!/^[A-Z0-9_]{2,30}$/.test(signal.symbol) ||
        signal.target !== 3 ||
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
    target: number;
    digit: number;
    epoch: number;
    latestDigit: number | null;
    latestEpoch: number | null;
    requestedAt: number;
    nowMs?: number;
    maxProposalLatencyMs?: number;
    maxSignalAgeMs?: number;
  }): SniperTimingDecision {
    const nowMs = input.nowMs ?? Date.now();
    const proposalLatencyMs = nowMs - input.requestedAt;
    const signalAgeMs = this.signal ? nowMs - this.signal.createdAt : null;
    const reject = (reason: string): SniperTimingDecision => ({ accepted: false, reason, proposalLatencyMs, signalAgeMs });
    const signal = this.signal;
    if (!signal) return reject('No frozen Over 3 signal is active.');
    if (input.symbol !== signal.symbol || input.target !== 3 || input.target !== signal.target ||
        input.digit !== signal.digit || input.epoch !== signal.epoch) {
      return reject('The proposal no longer matches the frozen Over 3 signal.');
    }
    if (input.latestDigit === null || input.latestDigit !== signal.digit || input.latestDigit < 4 || input.latestDigit > 9 ||
        input.latestEpoch !== signal.epoch) {
      return reject('The qualifying 4–9 live tick is no longer current.');
    }
    if (!Number.isFinite(proposalLatencyMs) || proposalLatencyMs < 0 ||
        proposalLatencyMs > (input.maxProposalLatencyMs ?? 1500)) {
      return reject('The Deriv proposal response exceeded the timing window.');
    }
    if (signalAgeMs === null || signalAgeMs < 0 ||
        signalAgeMs > (input.maxSignalAgeMs ?? 5000)) {
      return reject('The original Over 3 signal is no longer fresh.');
    }
    return { accepted: true, reason: null, proposalLatencyMs, signalAgeMs };
  }

  validatePurchase(input: {
    symbol: string;
    target: number;
    digit: number;
    epoch: number;
    contractType: string | undefined;
    barrier?: unknown;
  }): boolean {
    const signal = this.signal;
    if (!signal || input.symbol !== signal.symbol || input.target !== 3 ||
        input.target !== signal.target || input.digit !== signal.digit ||
        input.digit < 4 || input.digit > 9 || input.epoch !== signal.epoch ||
        input.contractType !== 'DIGITOVER') return false;
    if (input.barrier !== undefined && input.barrier !== null && String(input.barrier) !== '3') return false;
    return true;
  }

  clear(): void { this.signal = null; }
  snapshot(): Readonly<ClassicBotSniperSignal> | null { return this.signal; }
}
