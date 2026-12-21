import { recognizeLastDigit, isOver2TriggerDigit, isValidLastDigit } from './classic-bot-signal-engine';
import { CLASSIC_BOT_BARRIER, isClassicBotContractAllowed } from '@/trading/classic-bot-contract-policy';

export type ProcessedDigitTick = {
  digit: number; epoch: number; fresh: boolean; triggerReady: boolean;
  recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean;
  repeatedPairs: Array<{ pattern: string; count: number }>;
  repeatedTriples: Array<{ pattern: string; count: number }>;
  autoSelectedDigit: number | null; autoSelectionReason: string;
  over2ObservedProbability: number; sampleSize: number; analysisScore: number;
};

export class DigitRecognitionEngine {
  recognize(quote: number, pipSize: number): number | null { return recognizeLastDigit(quote, pipSize); }
}

export class DigitFetchingEngine {
  private latestEpoch: number | null = null;
  private history: number[] = [];
  seed(items: Array<{ digit: number; epoch: number }>): void {
    const byEpoch = new Map<number, number>();
    items.filter(item => isValidLastDigit(item.digit) && Number.isSafeInteger(item.epoch) && item.epoch > 0)
      .forEach(item => byEpoch.set(item.epoch, item.digit));
    const valid = [...byEpoch.entries()].sort((a, b) => a[0] - b[0]).slice(-1000);
    this.history = valid.map(([, digit]) => digit);
    this.latestEpoch = valid.length ? valid[valid.length - 1][0] : null;
  }
  accept(digit: number, epoch: number): boolean {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0 || epoch <= this.latestEpoch) return false;
    this.latestEpoch = epoch; this.history.push(digit);
    if (this.history.length > 1000) this.history = this.history.slice(-1000);
    return true;
  }
  snapshot(): number[] { return [...this.history]; }
  recentDigits(count = 80): number[] { return this.history.slice(-Math.max(1, Math.min(1000, Math.floor(count)))); }
  reset(): void { this.latestEpoch = null; this.history = []; }
}

/** Rolling digit-frequency distribution; all ten digits are retained independently. */
export class DigitFrequencyAnalyzer {
  analyze(digits: number[], windowSize = 100): { counts: number[]; sampleSize: number; over2Probability: number } {
    const sample = digits.slice(-windowSize);
    const counts = Array.from({ length: 10 }, (_, digit) => sample.filter(value => value === digit).length);
    const over2Count = counts.slice(3).reduce((sum, count) => sum + count, 0);
    return { counts, sampleSize: sample.length, over2Probability: sample.length ? over2Count / sample.length : 0 };
  }
}

/** Empirical frequency only; it is not a guaranteed or forward-looking probability. */
export class Over2ProbabilityEngine {
  evaluate(frequency: { counts: number[]; sampleSize: number; over2Probability: number }): { eligible: boolean; observedRate: number; barrier: 2 } {
    return {
      eligible: frequency.sampleSize > 0,
      observedRate: frequency.over2Probability,
      barrier: CLASSIC_BOT_BARRIER,
    };
  }
}

export class RepetitionPatternsEngine {
  private history: number[] = [];
  observe(digit: number): {
    recentDigitTwoCount: number;
    currentRunLength: number;
    repeatingPattern: boolean;
    repeatedPairs: Array<{ pattern: string; count: number }>;
    repeatedTriples: Array<{ pattern: string; count: number }>;
  } {
    if (!isValidLastDigit(digit)) return { recentDigitTwoCount: 0, currentRunLength: 0, repeatingPattern: false, repeatedPairs: [], repeatedTriples: [] };
    this.history.push(digit);
    if (this.history.length > 1000) this.history = this.history.slice(-1000);
    const recent = this.history.slice(-20);
    let run = 0;
    for (let i = this.history.length - 1; i >= 0 && this.history[i] === digit; i--) run++;
    const tail = this.history.slice(-6);
    const alternating = tail.length === 6 && tail[0] === tail[2] && tail[2] === tail[4] && tail[1] === tail[3] && tail[3] === tail[5];
    const pairCounts = new Map<string, number>();
    const tripleCounts = new Map<string, number>();
    for (let i = 1; i < recent.length; i++) {
      const key = String(recent[i - 1]) + String(recent[i]);
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
      if (i >= 2) {
        const triple = String(recent[i - 2]) + key;
        tripleCounts.set(triple, (tripleCounts.get(triple) ?? 0) + 1);
      }
    }
    const repeatedPairs = [...pairCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([pattern, count]) => ({ pattern, count }))
      .sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern));
    const repeatedTriples = [...tripleCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([pattern, count]) => ({ pattern, count }))
      .sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern));
    return {
      recentDigitTwoCount: recent.filter(value => value === 2).length,
      currentRunLength: run,
      repeatingPattern: alternating || repeatedPairs.length > 0 || repeatedTriples.length > 0,
      repeatedPairs,
      repeatedTriples,
    };
  }
  seed(history: number[]): void { this.history = history.filter(isValidLastDigit).slice(-1000); }
  reset(): void { this.history = []; }
}

export class DigitDetectionEngine {
  private lastTriggerEpoch: number | null = null;
  detect(digit: number, epoch: number, fresh: boolean): boolean {
    if (!fresh || !isValidLastDigit(digit) || epoch === this.lastTriggerEpoch) return false;
    this.lastTriggerEpoch = epoch; return true;
  }
  reset(): void { this.lastTriggerEpoch = null; }
}

/** Policy-constrained picker: evaluates live digits but may only select digit 1 for Over 2. */
export class DigitPickerAlgorithmsEngine {
  private readonly allowedEntryDigits = new Set<number>([1]);
  pick(digit: number): 2 | null {
    return isValidLastDigit(digit) && this.allowedEntryDigits.has(digit) && isOver2TriggerDigit(digit)
      ? CLASSIC_BOT_BARRIER
      : null;
  }
  explain(digit: number): string {
    return this.pick(digit) === CLASSIC_BOT_BARRIER
      ? 'Live digit 1 matches the configured Over 2 entry policy.'
      : 'No entry selected: current digit is outside the configured Over 2 entry policy.';
  }
}

/** Selects only the current live policy digit. It never predicts a future digit. */
export class DigitAutoSelectionEngine {
  private picker = new DigitPickerAlgorithmsEngine();
  select(input: { digit: number; epoch: number; fresh: boolean; detected: boolean }): {
    eligible: boolean; selectedDigit: number | null; barrier: 2; reason: string;
  } {
    const barrier = this.picker.pick(input.digit);
    if (!input.fresh || !input.detected || !Number.isSafeInteger(input.epoch) || input.epoch <= 0) {
      return { eligible: false, selectedDigit: null, barrier: CLASSIC_BOT_BARRIER, reason: 'Waiting for a fresh, unique Deriv tick.' };
    }
    if (barrier === null) {
      return { eligible: false, selectedDigit: null, barrier: CLASSIC_BOT_BARRIER, reason: 'Current digit does not match the fixed Over 2 entry rule.' };
    }
    return { eligible: true, selectedDigit: input.digit, barrier, reason: 'Digit 1 selected by the fixed Over 2 policy.' };
  }
}

export class DigitProcessorEngine {
  process(digit: number, epoch: number, fresh: boolean, detected: boolean,
    pattern: { recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean; repeatedPairs: Array<{ pattern: string; count: number }>; repeatedTriples: Array<{ pattern: string; count: number }> },
    probability: { eligible: boolean; observedRate: number }): ProcessedDigitTick | null {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch)) return null;
    const picked = new DigitPickerAlgorithmsEngine().pick(digit);
    const analysisScore = Math.round(probability.observedRate * 100);
    return {
      digit, epoch, fresh, triggerReady: fresh && detected && picked === CLASSIC_BOT_BARRIER && probability.eligible,
      recentDigitTwoCount: pattern.recentDigitTwoCount, currentRunLength: pattern.currentRunLength,
      repeatingPattern: pattern.repeatingPattern, repeatedPairs: pattern.repeatedPairs, repeatedTriples: pattern.repeatedTriples,
      autoSelectedDigit: null, autoSelectionReason: 'Awaiting automatic digit selection.',
      over2ObservedProbability: probability.observedRate, sampleSize: 0, analysisScore,
    };
  }
}

/** Allows only the base Over 2 contract or the guarded Over 2 / Under 8 recovery contracts. */
export class SniperBarrierEngine {
  readonly contractType = 'DIGITOVER' as const;
  readonly barrier = CLASSIC_BOT_BARRIER;
  validate(contractType: unknown, barrier: unknown): boolean {
    return isClassicBotContractAllowed(contractType, barrier);
  }
}

/** Rejects stale or out-of-order ticks before timing can arm a signal. */
export class TimingEngine {
  isFresh(epoch: number, nowSeconds = Date.now() / 1000, maxAgeSeconds = 5): boolean {
    return Number.isSafeInteger(epoch) && epoch > 0 && Math.abs(nowSeconds - epoch) <= maxAgeSeconds;
  }
  selectDuration(input: { observedRate: number; sampleSize: number; currentRunLength: number }): 1 | 2 | 3 {
    if (input.sampleSize >= 80 && input.observedRate >= 0.88 && input.currentRunLength <= 2) return 1;
    if (input.sampleSize >= 50 && input.observedRate >= 0.82) return 2;
    return 3;
  }
}

/** Ranks only fresh, well-sampled markets with a strong observed Over-2 distribution.
 * This is a descriptive filter, not a promise or prediction of future outcomes.
 */
export const CLASSIC_BOT_MIN_STRONG_OVER2_RATE = 0.75;
export const CLASSIC_BOT_MIN_STRONG_SAMPLE = 80;

export class VolatilityIntelligenceEngine {
  score(input: { symbol: string; observedRate: number; sampleSize: number; available: boolean; epoch: number | null; nowSeconds?: number }): number | null {
    const now = input.nowSeconds ?? Date.now() / 1000;
    const fresh = input.epoch !== null && Number.isFinite(input.epoch) && now - input.epoch >= -1 && now - input.epoch <= 5;
    if (!input.available || !fresh || input.sampleSize < CLASSIC_BOT_MIN_STRONG_SAMPLE ||
        !Number.isFinite(input.observedRate) || input.observedRate < CLASSIC_BOT_MIN_STRONG_OVER2_RATE) return null;
    const sampleConfidence = Math.min(input.sampleSize / 200, 1);
    return Math.round(input.observedRate * 80 + sampleConfidence * 20);
  }
}

/** Payout gate: a quote is eligible only when its payout exceeds its stake. */
export class PayoutOptimizationEngine {
  accepts(ask: number, payout: number): boolean {
    return Number.isFinite(ask) && ask > 0 && Number.isFinite(payout) && payout > ask;
  }
}

/** User-configured session count; account balance and execution-integrity checks remain separate hard guards. */
export class RiskProtectionEngine {
  canStart(stake: number, balance: number | null): boolean {
    return Number.isFinite(stake) && stake >= 0.01 && (balance === null || stake <= balance);
  }
  canContinue(input: { settledTrades: number; maxTradesPerSession: number }): boolean {
    const limit = input.maxTradesPerSession;
    return Number.isInteger(limit) && limit >= 1 && limit <= 1000 && input.settledTrades < limit;
  }
}

export class AiPredictionEngine {
  analyze(tick: ProcessedDigitTick): { eligible: boolean; contractBarrier: 2; confidence: number | null } {
    return { eligible: tick.triggerReady && isValidLastDigit(tick.digit), contractBarrier: CLASSIC_BOT_BARRIER, confidence: tick.sampleSize >= 30 ? tick.over2ObservedProbability : null };
  }
}

export class ClassicBotDigitEngines {
  private recognition = new DigitRecognitionEngine();
  private fetching = new DigitFetchingEngine();
  private frequency = new DigitFrequencyAnalyzer();
  private probability = new Over2ProbabilityEngine();
  private patterns = new RepetitionPatternsEngine();
  private detection = new DigitDetectionEngine();
  private processor = new DigitProcessorEngine();
  private autoSelection = new DigitAutoSelectionEngine();
  private ai = new AiPredictionEngine();

  seed(items: Array<{ digit: number; epoch: number }>): void {
    this.fetching.seed(items); this.patterns.seed(this.fetching.snapshot());
  }

  recentDigits(count = 80): number[] { return this.fetching.recentDigits(count); }

  processTick(quote: number, pipSize: number, epoch: number): ProcessedDigitTick | null {
    const digit = this.recognition.recognize(quote, pipSize);
    if (digit === null) return null;
    const fresh = this.fetching.accept(digit, epoch);
    const history = this.fetching.snapshot();
    const frequency = this.frequency.analyze(history, 100);
    const probability = this.probability.evaluate(frequency);
    const pattern = fresh ? this.patterns.observe(digit) : { recentDigitTwoCount: 0, currentRunLength: 0, repeatingPattern: false, repeatedPairs: [], repeatedTriples: [] };
    const detected = this.detection.detect(digit, epoch, fresh);
    const processed = this.processor.process(digit, epoch, fresh, detected, pattern, probability);
    if (!processed) return null;
    processed.sampleSize = frequency.sampleSize;
    const selection = this.autoSelection.select({ digit, epoch, fresh, detected });
    processed.autoSelectedDigit = selection.selectedDigit;
    processed.autoSelectionReason = selection.reason;
    processed.triggerReady = processed.triggerReady && selection.eligible;
    const prediction = this.ai.analyze(processed);
    return { ...processed, triggerReady: prediction.eligible };
  }

  reset(): void { this.fetching.reset(); this.patterns.reset(); this.detection.reset(); }
}
