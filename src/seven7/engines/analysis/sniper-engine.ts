import type { PredictiveEvidence, Tick } from '../contracts';

export type SniperConfig = { maxSignalAgeMs: number; minSamples: number; minLowerBound: number; maxEvaluationsPerSession: number };
export type SniperResult = { eligible: boolean; halted: boolean; reason: string; signalKey: string; expiresAt: number };

/** Bounded gate: evaluates each fresh tick once and permanently halts after a finite session budget. */
export class SniperTimingEngine {
  private readonly lastSequenceBySymbol = new Map<string, number>();
  private evaluations = 0;
  private halted = false;
  constructor(private readonly config: SniperConfig = { maxSignalAgeMs: 1800, minSamples: 500, minLowerBound: 0.5, maxEvaluationsPerSession: 250 }) {}
  evaluate(tick: Tick, evidence: PredictiveEvidence, now = Date.now()): SniperResult {
    const key = tick.symbol + ':' + tick.sequence;
    const expiresAt = tick.receivedAtMs + this.config.maxSignalAgeMs;
    if (this.halted) return { eligible: false, halted: true, reason: 'Finite scan budget exhausted; session stopped. Restart explicitly to scan again.', signalKey: key, expiresAt: now };
    const previous = this.lastSequenceBySymbol.get(tick.symbol) ?? -1;
    if (tick.sequence <= previous) return { eligible: false, halted: false, reason: 'Tick already evaluated or out of order.', signalKey: key, expiresAt: now };
    this.lastSequenceBySymbol.set(tick.symbol, tick.sequence);
    this.evaluations += 1;
    if (this.evaluations > this.config.maxEvaluationsPerSession) {
      this.halted = true;
      return { eligible: false, halted: true, reason: 'Finite scan budget exhausted; session stopped. Restart explicitly to scan again.', signalKey: key, expiresAt };
    }
    const age = now - tick.receivedAtMs;
    if (age < 0 || age > this.config.maxSignalAgeMs) return { eligible: false, halted: false, reason: 'Tick expired; discard it and evaluate only a new tick.', signalKey: key, expiresAt };
    const evidenceValid = evidence.outOfSample && Number.isInteger(evidence.sampleSize) && evidence.sampleSize >= this.config.minSamples &&
      Number.isFinite(evidence.estimatedWinProbability) && evidence.estimatedWinProbability >= 0 && evidence.estimatedWinProbability <= 1 &&
      Number.isFinite(evidence.lowerConfidenceBound) && evidence.lowerConfidenceBound >= 0 && evidence.lowerConfidenceBound <= 1 &&
      typeof evidence.methodology === 'string' && evidence.methodology.length > 0 &&
      Number.isFinite(evidence.evaluatedAt) && evidence.evaluatedAt <= now && now - evidence.evaluatedAt <= 24 * 60 * 60 * 1000 &&
      Number.isFinite(evidence.expiresAt) && evidence.expiresAt > now;
    if (!evidenceValid) return { eligible: false, halted: false, reason: 'Predictive evidence is insufficient, invalid, stale or expired.', signalKey: key, expiresAt };
    if (evidence.lowerConfidenceBound < this.config.minLowerBound) return { eligible: false, halted: false, reason: 'Evidence does not clear the confidence threshold.', signalKey: key, expiresAt };
    return { eligible: true, halted: false, reason: 'Fresh tick and validated evidence passed.', signalKey: key, expiresAt };
  }
  reset(): void { this.lastSequenceBySymbol.clear(); this.evaluations = 0; this.halted = false; }
  getEvaluationCount(): number { return this.evaluations; }
  isHalted(): boolean { return this.halted; }
}
