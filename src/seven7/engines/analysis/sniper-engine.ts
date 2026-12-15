import type { PredictiveEvidence, Tick } from '../contracts';

export type SniperConfig = { maxSignalAgeMs: number; minSamples: number; minLowerBound: number };
export type SniperResult = { eligible: boolean; reason: string; signalKey: string; expiresAt: number };

/** Bounded gate: evaluates once per fresh tick and expires instead of scanning forever. */
export class SniperTimingEngine {
  private lastSequence = -1;
  constructor(private readonly config: SniperConfig = { maxSignalAgeMs: 1800, minSamples: 500, minLowerBound: 0.5 }) {}
  evaluate(tick: Tick, evidence: PredictiveEvidence, now = Date.now()): SniperResult {
    const key = tick.symbol + ':' + tick.sequence;
    if (tick.sequence <= this.lastSequence) return { eligible: false, reason: 'Tick already evaluated.', signalKey: key, expiresAt: now };
    this.lastSequence = tick.sequence;
    const age = now - tick.receivedAtMs;
    const expiresAt = tick.receivedAtMs + this.config.maxSignalAgeMs;
    if (age < 0 || age > this.config.maxSignalAgeMs) return { eligible: false, reason: 'Tick expired; wait for a new tick.', signalKey: key, expiresAt };
    if (now > evidence.expiresAt || evidence.evaluatedAt > now) return { eligible: false, reason: 'Predictive evidence expired or invalid.', signalKey: key, expiresAt };
    if (!evidence.outOfSample || evidence.sampleSize < this.config.minSamples) return { eligible: false, reason: 'Insufficient out-of-sample evidence.', signalKey: key, expiresAt };
    if (evidence.lowerConfidenceBound < this.config.minLowerBound) return { eligible: false, reason: 'Evidence does not clear the confidence threshold.', signalKey: key, expiresAt };
    return { eligible: true, reason: 'Fresh tick and validated evidence passed.', signalKey: key, expiresAt };
  }
  reset(): void { this.lastSequence = -1; }
}
