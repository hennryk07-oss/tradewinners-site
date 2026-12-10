import { recognizeLastDigit, isValidLastDigit } from './classic-bot-signal-engine';
import { CLASSIC_BOT_BARRIER } from '@/trading/classic-bot-contract-policy';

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
    this.history = items.filter(item => isValidLastDigit(item.digit) && Number.isSafeInteger(item.epoch)).slice(-2000).map(item => item.digit);
    this.latestEpoch = items.length ? Math.max(...items.map(item => item.epoch)) : null;
  }
  accept(digit: number, epoch: number): boolean {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0 || epoch <= this.latestEpoch) return false;
    this.latestEpoch = epoch; this.history.push(digit);
    if (this.history.length > 2000) this.history = this.history.slice(-2000);
    return true;
  }
  snapshot(): number[] { return [...this.history]; }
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
      eligible: frequency.sampleSize >= 30 && frequency.over2Probability >= 0.70,
      observedRate: frequency.over2Probability,
      barrier: CLASSIC_BOT_BARRIER,
    };
  }
}

export class RepetitionPatternsEngine {
  private history: number[] = [];
  observe(digit: number): { recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean } {
    this.history.push(digit);
    if (this.history.length > 2000) this.history = this.history.slice(-2000);
    const recent = this.history.slice(-20);
    let run = 0;
    for (let i = this.history.length - 1; i >= 0 && this.history[i] === digit; i--) run++;
    const tail = this.history.slice(-6);
    const repeatingPattern = tail.length === 6 && tail[0] === tail[2] && tail[2] === tail[4] && tail[1] === tail[3] && tail[3] === tail[5];
    return { recentDigitTwoCount: recent.filter(value => value === 1).length, currentRunLength: run, repeatingPattern };
  }
  seed(history: number[]): void { this.history = history.slice(-2000); }
  reset(): void { this.history = []; }
}

export class DigitDetectionEngine {
  private lastTriggerEpoch: number | null = null;
  detect(digit: number, epoch: number, fresh: boolean): boolean {
    if (!fresh || digit !== 1 || epoch === this.lastTriggerEpoch) return false;
    this.lastTriggerEpoch = epoch; return true;
  }
  reset(): void { this.lastTriggerEpoch = null; }
}

export class DigitPickerAlgorithmsEngine {
  pick(digit: number): 2 | null { return digit === 1 ? CLASSIC_BOT_BARRIER : null; }
}

export class DigitProcessorEngine {
  process(digit: number, epoch: number, fresh: boolean, detected: boolean,
    pattern: { recentDigitTwoCount: number; currentRunLength: number; repeatingPattern: boolean },
    probability: { eligible: boolean; observedRate: number }): ProcessedDigitTick | null {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch)) return null;
    const picked = new DigitPickerAlgorithmsEngine().pick(digit);
    const analysisScore = Math.round(probability.observedRate * 100);
    return {
      digit, epoch, fresh, triggerReady: fresh && detected && picked === CLASSIC_BOT_BARRIER && probability.eligible && !pattern.repeatingPattern,
      recentDigitTwoCount: pattern.recentDigitTwoCount, currentRunLength: pattern.currentRunLength,
      over2ObservedProbability: probability.observedRate, sampleSize: 0, analysisScore,
    };
  }
}

export class AiPredictionEngine {
  analyze(tick: ProcessedDigitTick): { eligible: boolean; contractBarrier: 2; confidence: number | null } {
    return { eligible: tick.triggerReady && tick.digit === 1, contractBarrier: CLASSIC_BOT_BARRIER, confidence: tick.sampleSize >= 30 ? tick.over2ObservedProbability : null };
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

  processTick(quote: number, pipSize: number, epoch: number): ProcessedDigitTick | null {
    const digit = this.recognition.recognize(quote, pipSize);
    if (digit === null) return null;
    const fresh = this.fetching.accept(digit, epoch);
    const history = this.fetching.snapshot();
    const frequency = this.frequency.analyze(history, 100);
    const probability = this.probability.evaluate(frequency);
    const pattern = fresh ? this.patterns.observe(digit) : { recentDigitTwoCount: 0, currentRunLength: 0, repeatingPattern: false };
    const detected = this.detection.detect(digit, epoch, fresh);
    const processed = this.processor.process(digit, epoch, fresh, detected, pattern, probability);
    if (!processed) return null;
    processed.sampleSize = frequency.sampleSize;
    const prediction = this.ai.analyze(processed);
    return { ...processed, triggerReady: prediction.eligible };
  }

  reset(): void { this.fetching.reset(); this.patterns.reset(); this.detection.reset(); }
}
