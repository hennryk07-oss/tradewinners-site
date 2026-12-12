import { isValidLastDigit } from './classic-bot-signal-engine';

export type RecoveryDecision = {
  contractType: 'DIGITUNDER' | 'DIGITOVER' | null;
  sampleSize: number;
  underCount: number;
  overCount: number;
  margin: number;
  observedShare: number | null;
  reason: string;
};

/**
 * Bounded recovery decision policy. It evaluates a fixed recent sample and
 * refuses weak/tied samples; observed frequencies are descriptive, not forecasts.
 */
export class ClassicBotDecisionExecutionEngine {
  evaluate(digits: number[], windowSize = 80): RecoveryDecision {
    const safeWindow = Math.max(40, Math.min(200, Math.floor(windowSize)));
    const sample = digits.slice(-safeWindow).filter(isValidLastDigit);
    const underCount = sample.filter(digit => digit <= 4).length;
    const overCount = sample.filter(digit => digit >= 6).length;
    const margin = Math.abs(underCount - overCount);
    if (sample.length < 40) {
      return { contractType: null, sampleSize: sample.length, underCount, overCount, margin, observedShare: null, reason: 'Insufficient fresh observations' };
    }
    if (margin < 3) {
      return { contractType: null, sampleSize: sample.length, underCount, overCount, margin, observedShare: null, reason: 'No clear frequency separation' };
    }
    const contractType = underCount > overCount ? 'DIGITUNDER' : 'DIGITOVER';
    return {
      contractType,
      sampleSize: sample.length,
      underCount,
      overCount,
      margin,
      observedShare: Math.max(underCount, overCount) / sample.length,
      reason: 'Selected from recent observed frequency',
    };
  }
}

export type RecoveryMarketCandidate = {
  symbol: string;
  digits: number[];
  available: boolean;
};

/**
 * Selects the strongest eligible market from the current subscribed set,
 * excluding the market that just lost or was just scanned when requested.
 */
export class ClassicBotMarketSelectionEngine {
  private readonly decisions = new ClassicBotDecisionExecutionEngine();

  selectBestMarket(candidates: RecoveryMarketCandidate[], excludeMarket?: string): string | null {
    const ranked = candidates
      .filter(candidate => candidate.available && candidate.symbol !== excludeMarket)
      .map(candidate => ({ symbol: candidate.symbol, decision: this.decisions.evaluate(candidate.digits) }))
      .filter(candidate => candidate.decision.contractType !== null)
      .sort((a, b) => {
        const scoreA = a.decision.margin / a.decision.sampleSize;
        const scoreB = b.decision.margin / b.decision.sampleSize;
        return scoreB - scoreA || b.decision.sampleSize - a.decision.sampleSize || a.symbol.localeCompare(b.symbol);
      });
    return ranked[0]?.symbol ?? null;
  }
}
