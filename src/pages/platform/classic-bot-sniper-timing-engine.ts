export type ClassicBotSniperSignal = {
  symbol: string;
  target: number;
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

/**
 * Background timing guard for Classic Bot.
 * It freezes one eligible signal and checks that the exact signal is still
 * current when the Deriv proposal returns. It does not predict digits.
 */
export class ClassicBotSniperTimingEngine {
  private signal: ClassicBotSniperSignal | null = null;

  arm(signal: ClassicBotSniperSignal): boolean {
    if (!/^[A-Z0-9_]{2,30}$/.test(signal.symbol) ||
        !Number.isInteger(signal.target) || signal.target < 0 || signal.target > 9 ||
        !Number.isInteger(signal.digit) || signal.digit < 0 || signal.digit > 9 ||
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
    const reject = (reason: string): SniperTimingDecision => ({
      accepted: false, reason, proposalLatencyMs, signalAgeMs,
    });
    const signal = this.signal;
    if (!signal) return reject('No frozen sniper signal is active.');
    if (input.symbol !== signal.symbol || input.target !== signal.target ||
        input.digit !== signal.digit || input.epoch !== signal.epoch) {
      return reject('The proposal no longer matches the frozen signal.');
    }
    if (input.latestDigit !== signal.digit || input.latestEpoch !== signal.epoch) {
      return reject('A newer live tick arrived before the proposal was ready.');
    }
    if (!Number.isFinite(proposalLatencyMs) || proposalLatencyMs < 0 ||
        proposalLatencyMs > (input.maxProposalLatencyMs ?? 1500)) {
      return reject('The Deriv proposal response exceeded the timing window.');
    }
    if (signalAgeMs === null || signalAgeMs < 0 ||
        signalAgeMs > (input.maxSignalAgeMs ?? 5000)) {
      return reject('The original signal is no longer fresh.');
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
    if (!signal || input.symbol !== signal.symbol ||
        input.target !== signal.target || input.digit !== signal.digit ||
        input.epoch !== signal.epoch || input.contractType !== 'DIGITMATCH') return false;
    if (input.barrier !== undefined && input.barrier !== null &&
        String(input.barrier) !== String(signal.target)) return false;
    return true;
  }

  clear(): void {
    this.signal = null;
  }

  snapshot(): Readonly<ClassicBotSniperSignal> | null {
    return this.signal;
  }
}
