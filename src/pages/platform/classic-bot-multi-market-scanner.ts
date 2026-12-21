import { ClassicBotDigitEngines, type ProcessedDigitTick } from './classic-bot-digit-engines';
import { resolveTickPipSize } from './classic-bot-signal-engine';

// Do not arm a live signal until the market has enough observations for a
// meaningful descriptive sample. This matches the AI confidence warm-up.
export const CLASSIC_BOT_MIN_SIGNAL_SAMPLE = 80;

export const CLASSIC_BOT_MARKETS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V',
  '1HZ75V', '1HZ90V', '1HZ100V',
] as const;

type MarketState = {
  engines: ClassicBotDigitEngines;
  pipSize: number | null;
  latestDigit: number | null;
  latestEpoch: number | null;
  latestProcessed: ProcessedDigitTick | null;
};

export type MarketTickSnapshot = {
  digit: number | null;
  epoch: number | null;
  pipSize: number | null;
  sampleSize: number;
  observedOver2Rate: number;
  analysisScore: number;
  currentRunLength: number;
  repeatedPairs: Array<{ pattern: string; count: number }>;
  repeatedTriples: Array<{ pattern: string; count: number }>;
  autoSelectedDigit: number | null;
};

/** Maintains independent precision, history and digit engines for every subscribed market. */
export class ClassicBotMultiMarketScanner {
  private states = new Map<string, MarketState>();

  constructor(markets: readonly string[] = CLASSIC_BOT_MARKETS) {
    markets.forEach(symbol => this.ensure(symbol));
  }

  private ensure(symbol: string): MarketState {
    let state = this.states.get(symbol);
    if (!state) {
      state = { engines: new ClassicBotDigitEngines(), pipSize: null, latestDigit: null, latestEpoch: null, latestProcessed: null };
      this.states.set(symbol, state);
    }
    return state;
  }

  seed(symbol: string, items: Array<{ digit: number; epoch: number }>, pipSize: number | null): void {
    const state = this.ensure(symbol);
    if (!items.length) {
      if (state.pipSize === null) state.pipSize = pipSize;
      return;
    }
    const latest = items.reduce((current, item) => item.epoch > current.epoch ? item : current);
    if (state.latestEpoch !== null && latest.epoch <= state.latestEpoch) {
      if (state.pipSize === null) state.pipSize = pipSize;
      return;
    }
    state.pipSize = pipSize;
    state.engines.seed(items);
    state.latestDigit = latest.digit;
    state.latestEpoch = latest.epoch;
    state.latestProcessed = null;
  }

  processTick(symbol: string, quote: number, tickPipSize: unknown, epoch: number): ProcessedDigitTick | null {
    const state = this.ensure(symbol);
    const pip = resolveTickPipSize(tickPipSize, state.pipSize);
    if (pip === null) return null;
    state.pipSize = pip;
    const processed = state.engines.processTick(quote, pip, epoch);
    if (!processed?.fresh) return null;
    state.latestDigit = processed.digit;
    state.latestEpoch = processed.epoch;
    state.latestProcessed = processed;
    return processed.sampleSize >= CLASSIC_BOT_MIN_SIGNAL_SAMPLE
      ? processed
      : { ...processed, triggerReady: false };
  }

  snapshot(symbol: string): MarketTickSnapshot {
    const state = this.ensure(symbol);
    const insight = state.latestProcessed;
    return {
      digit: state.latestDigit, epoch: state.latestEpoch, pipSize: state.pipSize,
      sampleSize: insight?.sampleSize ?? this.recentDigits(symbol, 100).length,
      observedOver2Rate: insight?.over2ObservedProbability ?? 0,
      analysisScore: insight?.analysisScore ?? 0,
      currentRunLength: insight?.currentRunLength ?? 0,
      repeatedPairs: insight?.repeatedPairs ?? [],
      repeatedTriples: insight?.repeatedTriples ?? [],
      autoSelectedDigit: insight?.autoSelectedDigit ?? null,
    };
  }

  recentDigits(symbol: string, count = 80): number[] {
    return this.ensure(symbol).engines.recentDigits(count);
  }

  resetMarket(symbol: string): void {
    const state = this.ensure(symbol);
    state.engines.reset();
    state.pipSize = null;
    state.latestDigit = null;
    state.latestEpoch = null;
    state.latestProcessed = null;
  }
}
