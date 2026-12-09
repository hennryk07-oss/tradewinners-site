import { recognizeLastDigit, isValidLastDigit } from './classic-bot-signal-engine';

export type ProcessedDigitTick = {
  digit: number;
  epoch: number;
  fresh: boolean;
  triggerReady: boolean;
  recentDigitTwoCount: number;
  currentRunLength: number;
};

/** Dedicated recognition layer: uses verified Deriv pip precision, never guesses. */
export class DigitRecognitionEngine {
  recognize(quote: number, pipSize: number): number | null {
    return recognizeLastDigit(quote, pipSize);
  }
}

/** Keeps a bounded, epoch-deduplicated stream of live digits. */
export class DigitFetchingEngine {
  private latestEpoch: number | null = null;
  private history: number[] = [];

  seed(items: Array<{ digit: number; epoch: number }>): void {
    this.history = items.filter(item => isValidLastDigit(item.digit) && Number.isSafeInteger(item.epoch))
      .slice(-2000).map(item => item.digit);
    this.latestEpoch = items.length ? Math.max(...items.map(item => item.epoch)) : null;
  }

  accept(digit: number, epoch: number): boolean {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0 || epoch === this.latestEpoch) return false;
    this.latestEpoch = epoch;
    this.history.push(digit);
    if (this.history.length > 2000) this.history = this.history.slice(-2000);
    return true;
  }

  snapshot(): number[] { return [...this.history]; }
  reset(): void { this.latestEpoch = null; this.history = []; }
}

/** Tracks repetitions and recent digit-2 frequency as context, not as a claimed edge. */
export class RepetitionPatternsEngine {
  private history: number[] = [];

  observe(digit: number): { recentDigitTwoCount: number; currentRunLength: number } {
    this.history.push(digit);
    if (this.history.length > 2000) this.history = this.history.slice(-2000);
    const recent = this.history.slice(-20);
    let run = 0;
    for (let i = this.history.length - 1; i >= 0 && this.history[i] === digit; i--) run++;
    return { recentDigitTwoCount: recent.filter(value => value === 2).length, currentRunLength: run };
  }

  seed(history: number[]): void { this.history = history.slice(-2000); }
  reset(): void { this.history = []; }
}

/** Detects only fresh digit-2 events and prevents reuse of the same tick. */
export class DigitDetectionEngine {
  private lastTriggerEpoch: number | null = null;

  detect(digit: number, epoch: number, fresh: boolean): boolean {
    if (!fresh || digit !== 2 || epoch === this.lastTriggerEpoch) return false;
    this.lastTriggerEpoch = epoch;
    return true;
  }

  reset(): void { this.lastTriggerEpoch = null; }
}

/** The picker is deliberately constrained to the user's fixed digit-2 trigger. */
export class DigitPickerAlgorithmsEngine {
  pick(digit: number): 2 | null { return digit === 2 ? 2 : null; }
}

/** Validates and packages each recognized live tick for the execution pipeline. */
export class DigitProcessorEngine {
  process(digit: number, epoch: number, fresh: boolean, detected: boolean, pattern: { recentDigitTwoCount: number; currentRunLength: number }): ProcessedDigitTick | null {
    if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch)) return null;
    const picked = new DigitPickerAlgorithmsEngine().pick(digit);
    return {
      digit, epoch, fresh,
      triggerReady: fresh && detected && picked === 2,
      recentDigitTwoCount: pattern.recentDigitTwoCount,
      currentRunLength: pattern.currentRunLength,
    };
  }
}

/** Reports trigger eligibility only; it does not fabricate a probability for random digits. */
export class AiPredictionEngine {
  analyze(tick: ProcessedDigitTick): { eligible: boolean; contractBarrier: 3; confidence: null } {
    return { eligible: tick.triggerReady && tick.digit === 2, contractBarrier: 3, confidence: null };
  }
}

/** Coordinates the requested background engines for every live Classic Bot tick. */
export class ClassicBotDigitEngines {
  private recognition = new DigitRecognitionEngine();
  private fetching = new DigitFetchingEngine();
  private patterns = new RepetitionPatternsEngine();
  private detection = new DigitDetectionEngine();
  private processor = new DigitProcessorEngine();
  private ai = new AiPredictionEngine();

  seed(items: Array<{ digit: number; epoch: number }>): void {
    this.fetching.seed(items);
    this.patterns.seed(this.fetching.snapshot());
  }

  processTick(quote: number, pipSize: number, epoch: number): ProcessedDigitTick | null {
    const digit = this.recognition.recognize(quote, pipSize);
    if (digit === null) return null;
    const fresh = this.fetching.accept(digit, epoch);
    const pattern = fresh
      ? this.patterns.observe(digit)
      : { recentDigitTwoCount: 0, currentRunLength: 0 };
    const detected = this.detection.detect(digit, epoch, fresh);
    const processed = this.processor.process(digit, epoch, fresh, detected, pattern);
    if (!processed) return null;
    const prediction = this.ai.analyze(processed);
    return { ...processed, triggerReady: prediction.eligible };
  }

  reset(): void {
    this.fetching.reset();
    this.patterns.reset();
    this.detection.reset();
  }
}
