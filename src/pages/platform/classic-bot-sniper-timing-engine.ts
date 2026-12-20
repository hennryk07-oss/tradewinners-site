import { CLASSIC_BOT_BARRIER, CLASSIC_BOT_CONTRACT_TYPE, isClassicBotContractAllowed, type ClassicBotContractType } from '@/trading/classic-bot-contract-policy';

export type ClassicBotSniperSignal = {
  symbol: string;
  target: number;
  contractType?: ClassicBotContractType;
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

/** Freezes one fresh entry signal and validates its exact Deriv contract family. */
export class ClassicBotSniperTimingEngine {
  private signal: ClassicBotSniperSignal | null = null;

  arm(signal: ClassicBotSniperSignal): boolean {
    const contractType = signal.contractType ?? CLASSIC_BOT_CONTRACT_TYPE;
    // Classic Bot/Lite Bot is strictly Over 2. Reject recovery-style Under
    // signals at arming time as well as at proposal/purchase validation.
    const validTarget = isClassicBotContractAllowed(contractType, signal.target) &&
      signal.target === CLASSIC_BOT_BARRIER &&
      Number.isInteger(signal.digit) && signal.digit >= 0 && signal.digit <= 9;
    if (!/^[A-Z0-9_]{2,30}$/.test(signal.symbol) ||
        !validTarget ||
        !Number.isInteger(signal.digit) || signal.digit < 0 || signal.digit > 9 ||
        !Number.isSafeInteger(signal.epoch) || signal.epoch <= 0 ||
        !Number.isFinite(signal.createdAt) || signal.createdAt <= 0) {
      this.signal = null;
      return false;
    }
    this.signal = Object.freeze({ ...signal, contractType });
    return true;
  }

  validateProposal(input: {
    symbol: string; target: number; digit: number; epoch: number; contractType?: ClassicBotContractType;
    latestDigit: number | null; latestEpoch: number | null; requestedAt: number;
    nowMs?: number; maxProposalLatencyMs?: number; maxSignalAgeMs?: number;
  }): SniperTimingDecision {
    const nowMs = input.nowMs ?? Date.now();
    const proposalLatencyMs = nowMs - input.requestedAt;
    const signalAgeMs = this.signal ? nowMs - this.signal.createdAt : null;
    const reject = (reason: string): SniperTimingDecision => ({ accepted: false, reason, proposalLatencyMs, signalAgeMs });
    const signal = this.signal;
    if (!signal) return reject('No frozen Classic Bot signal is active.');
    if (input.symbol !== signal.symbol || input.target !== signal.target ||
        (input.contractType ?? CLASSIC_BOT_CONTRACT_TYPE) !== (signal.contractType ?? CLASSIC_BOT_CONTRACT_TYPE) ||
        input.digit !== signal.digit || input.epoch !== signal.epoch) {
      return reject('The proposal no longer matches the frozen contract signal.');
    }
    if (input.latestDigit !== signal.digit || input.latestEpoch !== signal.epoch) {
      return reject('The qualifying live tick is no longer current.');
    }
    if (!Number.isFinite(proposalLatencyMs) || proposalLatencyMs < 0 ||
        proposalLatencyMs > (input.maxProposalLatencyMs ?? 1500)) {
      return reject('The Deriv proposal response exceeded the timing window.');
    }
    if (signalAgeMs === null || signalAgeMs < 0 || signalAgeMs > (input.maxSignalAgeMs ?? 1800)) {
      return reject('The original contract signal is no longer fresh.');
    }
    return { accepted: true, reason: null, proposalLatencyMs, signalAgeMs };
  }

  validatePurchase(input: {
    symbol: string; target: number; digit: number; epoch: number;
    contractType: string | undefined; barrier?: unknown;
  }): boolean {
    const signal = this.signal;
    const expectedType = signal?.contractType ?? CLASSIC_BOT_CONTRACT_TYPE;
    return !!signal && input.symbol === signal.symbol &&
      input.target === signal.target &&
      input.digit === signal.digit && Number.isInteger(input.digit) && input.digit >= 0 && input.digit <= 9 && input.epoch === signal.epoch &&
      (input.contractType ?? CLASSIC_BOT_CONTRACT_TYPE) === expectedType &&
      isClassicBotContractAllowed(input.contractType ?? expectedType, input.barrier ?? signal.target);
  }

  clear(): void { this.signal = null; }
  snapshot(): Readonly<ClassicBotSniperSignal> | null { return this.signal; }
}
