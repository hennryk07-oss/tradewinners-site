import { recognizeLastDigit, isOver2TriggerDigit, isValidLastDigit } from './classic-bot-signal-engine';
import { CLASSIC_BOT_BARRIER, isClassicBotContractAllowed } from '@/trading/classic-bot-contract-policy';

export type ProcessedDigitTick = {
  digit: number; epoch: number; fresh: boolean; triggerReady: boolean;
  recentDigitTwoCount: number; currentRunLength: number;
  over2ObservedProbability: number; sampleSize: number; analysisScore: number;
};

export class DigitRecognitionEngine {
  recognize(quote: number, pipSize: number): number | null { return recognizeLastDigit(quote, pipSize); }
}

export class DigitFetchingEngine {
  private latestEpoch: number | null = null;
  private history: number[] = [];
  seed(items: Array<{ digit: number; epoch: number }>): void {
    this.history = items.filter(item => isValidLastDigit(item.digit) && Number.isSafeInteger(item.epoch)).slice(-1000).map(item => item.digit);
    this.latestEpoch = items.length ? Math.max(...items.map(item => item.epoch)) : null;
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
  evaluate(frequency: { counts: number[]; sampleSize: number; over2Probability: number }): { eligible: boolean; observedRate: number; barrier: 9 } {
    return {
      eligible: frequency.sampleSize > 0,
      observedRate: frequency.over2Probability,
      barrier: CLASSIC_BOT_BARRIER,
    };
  }
}

export class RepetitionPatternsEngine {
  private history: number[] = [];
  observe(digit: number): { recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean } {
    this.history.push(digit);
    if (this.history.length > 1000) this.history = this.history.slice(-1000);
    const recent = this.history.slice(-20);
    let run = 0;
    for (let i = this.history.length - 1; i >= 0 && this.history[i] === digit; i--) run++;
    const tail = this.history.slice(-6);
    const repeatingPattern = tail.length === 6 && tail[0] === tail[2] && tail[2] === tail[4] && tail[1] === tail[3] && tail[3] === tail[5];
    return { recentDigitTwoCount: recent.filter(value => value === 1).length, currentRunLength: run, repeatingPattern };
  }
  seed(history: number[]): void { this.history = history.slice(-1000); }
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

export class DigitPickerAlgorithmsEngine {
  pick(digit: number, entryDigit = 1): number | null { return isOver2TriggerDigit(digit, entryDigit) ? entryDigit : null; }
}

export class DigitProcessorEngine {
  process(digit: number, epoch: number, fresh: boolean, detected: boolean,
    pattern: { recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean },
    probability: { eligible: boolean; observedRate: number }, entryDigit = 1): ProcessedDigitTick | null {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch)) return null;
    const picked = new DigitPickerAlgorithmsEngine().pick(digit, entryDigit);
    const analysisScore = Math.round(probability.observedRate * 100);
    return {
      digit, epoch, fresh, triggerReady: fresh && detected && picked === entryDigit && probability.eligible,
      recentDigitTwoCount: pattern.recentDigitTwoCount, currentRunLength: pattern.currentRunLength,
      over2ObservedProbability: probability.observedRate, sampleSize: 0, analysisScore,
    };
  }
}

/** Allows only the base Differs 9 contract or the guarded Under/Over 5 recovery contracts. */
export class SniperBarrierEngine {
  readonly contractType = 'DIGITDIFF' as const;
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

/** Selects only a market with sufficient recent observations and an observed Differs-9 rate. */
export class VolatilityIntelligenceEngine {
  score(input: { symbol: string; observedRate: number; sampleSize: number; available: boolean }): number | null {
    if (!input.available) return null;
    return Math.round(input.observedRate * 100);
  }
}

/** Payout gate: a quote is eligible only when its payout exceeds its stake. */
export class PayoutOptimizationEngine {
  accepts(ask: number, payout: number): boolean {
    return Number.isFinite(ask) && ask > 0 && Number.isFinite(payout) && payout > ask;
  }
}

/** Conservative session controls; the dashboard's ten-trade cap remains in force. */
export class RiskProtectionEngine {
  readonly maxTradesPerSession = 10;
  readonly maxConsecutiveLosses = 2;
  canStart(stake: number, balance: number | null): boolean {
    return Number.isFinite(stake) && stake >= 0.01 && (balance === null || stake <= balance);
  }
  canContinue(input: { settledTrades: number; consecutiveLosses: number; sessionNet: number; stake: number }): boolean {
    return input.settledTrades < this.maxTradesPerSession &&
      input.consecutiveLosses < this.maxConsecutiveLosses &&
      input.sessionNet > -(input.stake * 3);
  }
}

export class AiPredictionEngine {
  analyze(tick: ProcessedDigitTick): { eligible: boolean; contractBarrier: number; confidence: number | null } {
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
  private ai = new AiPredictionEngine();

  seed(items: Array<{ digit: number; epoch: number }>): void {
    this.fetching.seed(items); this.patterns.seed(this.fetching.snapshot());
  }

  recentDigits(count = 80): number[] { return this.fetching.recentDigits(count); }

  processTick(quote: number, pipSize: number, epoch: number, entryDigit = 1): ProcessedDigitTick | null {
    const digit = this.recognition.recognize(quote, pipSize);
    if (digit === null) return null;
    const fresh = this.fetching.accept(digit, epoch);
    const history = this.fetching.snapshot();
    const frequency = this.frequency.analyze(history, 100);
    const probability = this.probability.evaluate(frequency);
    const pattern = fresh ? this.patterns.observe(digit) : { recentDigitTwoCount: 0, currentRunLength: 0, repeatingPattern: false };
    const detected = this.detection.detect(digit, epoch, fresh);
    const processed = this.processor.process(digit, epoch, fresh, detected, pattern, probability, entryDigit);
    if (!processed) return null;
    processed.sampleSize = frequency.sampleSize;
    const prediction = this.ai.analyze(processed);
    return { ...processed, triggerReady: prediction.eligible };
  }

  reset(): void { this.fetching.reset(); this.patterns.reset(); this.detection.reset(); }
}
