import { ClassicBotDigitEngines, type ProcessedDigitTick } from './classic-bot-digit-engines';
import { resolveTickPipSize } from './classic-bot-signal-engine';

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
  quoteHistory: number[];
};

export type MarketTickSnapshot = {
  digit: number | null;
  epoch: number | null;
  pipSize: number | null;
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
      state = { engines: new ClassicBotDigitEngines(), pipSize: null, latestDigit: null, latestEpoch: null, quoteHistory: [] };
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
    state.quoteHistory.push(quote);
    if (state.quoteHistory.length > 64) state.quoteHistory = state.quoteHistory.slice(-64);
    return processed;
  }

  /** Average absolute tick movement in pip units over the recent live window. */
  marketStrength(symbol: string): number | null {
    const state = this.ensure(symbol);
    if (state.pipSize === null || state.quoteHistory.length < 21) return null;
    const prices = state.quoteHistory.slice(-21);
    const pipUnit = Math.pow(10, -state.pipSize);
    if (!Number.isFinite(pipUnit) || pipUnit <= 0) return null;
    const moves = prices.slice(1).map((price, index) => Math.abs(price - prices[index]) / pipUnit);
    const score = moves.reduce((sum, value) => sum + value, 0) / moves.length;
    return Number.isFinite(score) ? score : null;
  }

  /** Returns the strongest sufficiently active market; null means keep scanning, never force an entry. */
  strongestMarket(minStrength = 1): { symbol: string; score: number } | null {
    let best: { symbol: string; score: number } | null = null;
    for (const symbol of this.states.keys()) {
      const score = this.marketStrength(symbol);
      if (score !== null && score >= minStrength && (!best || score > best.score)) best = { symbol, score };
    }
    return best;
  }

  snapshot(symbol: string): MarketTickSnapshot {
    const state = this.ensure(symbol);
    return { digit: state.latestDigit, epoch: state.latestEpoch, pipSize: state.pipSize };
  }

  resetMarket(symbol: string): void {
    const state = this.ensure(symbol);
    state.engines.reset();
    state.pipSize = null;
    state.latestDigit = null;
    state.latestEpoch = null;
    state.quoteHistory = [];
  }
}
