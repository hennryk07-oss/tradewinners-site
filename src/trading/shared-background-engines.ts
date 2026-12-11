/**
 * Shared, event-driven background analysis for SEVEN 7 bots.
 *
 * This service consumes accepted live ticks only. It keeps a bounded rolling
 * window, reports digit frequencies and adjacent transitions, and detects
 * repeated runs. It deliberately does not authorize a contract or predict a
 * guaranteed next digit: each bot's own strategy remains the sole signal rule.
 */
export type BackgroundTick = { symbol: string; digit: number; epoch: number; quote: number };
export type DigitFrequency = { digit: number; count: number; rate: number };
export type DigitTransition = { from: number; to: number; count: number };

export type BackgroundEngineSnapshot = {
  symbol: string;
  sampleCount: number;
  latestDigit: number;
  latestEpoch: number;
  frequencies: DigitFrequency[];
  transitions: DigitTransition[];
  repeatedTail: number;
  ready: boolean;
  analysisWindow: number;
  signalAuthority: 'BOT_STRATEGY_ONLY';
};

type SymbolState = { ticks: BackgroundTick[]; repeatedTail: number };

export class SharedBackgroundEngines {
  static readonly WINDOW_SIZE = 120;
  static readonly READY_SAMPLE_COUNT = 30;
  static readonly MAX_TRACKED_SYMBOLS = 32;
  private readonly markets = new Map<string, SymbolState>();

  observe(tick: BackgroundTick): BackgroundEngineSnapshot | null {
    if (!/^[A-Z0-9_]{2,30}$/.test(tick.symbol) ||
        !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
        !Number.isSafeInteger(tick.epoch) || tick.epoch <= 0 ||
        !Number.isFinite(tick.quote) || tick.quote <= 0) return null;

    const previous = this.markets.get(tick.symbol);
    if (previous?.ticks.length && tick.epoch <= previous.ticks[previous.ticks.length - 1].epoch) return null;
    const repeatedTail = previous?.ticks.length && previous.ticks[previous.ticks.length - 1].digit === tick.digit
      ? previous.repeatedTail + 1 : 1;
    const ticks = [...(previous?.ticks ?? []), tick].slice(-SharedBackgroundEngines.WINDOW_SIZE);
    // Keep a bounded LRU-style market registry so unexpected symbols cannot
    // grow background memory without limit. Existing markets move to the end.
    if (!previous && this.markets.size >= SharedBackgroundEngines.MAX_TRACKED_SYMBOLS) {
      const oldestSymbol = this.markets.keys().next().value;
      if (oldestSymbol) this.markets.delete(oldestSymbol);
    }
    this.markets.delete(tick.symbol);
    this.markets.set(tick.symbol, { ticks, repeatedTail });

    const counts = Array.from({ length: 10 }, (_, digit) => ({
      digit, count: ticks.reduce((total, sample) => total + Number(sample.digit === digit), 0),
    }));
    const sampleCount = ticks.length;
    const frequencies = counts.map(item => ({
      ...item, rate: sampleCount ? item.count / sampleCount : 0,
    })).sort((a, b) => b.count - a.count || a.digit - b.digit);

    const pairs = new Map<string, number>();
    for (let index = 1; index < ticks.length; index += 1) {
      const key = ticks[index - 1].digit + ':' + ticks[index].digit;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    const transitions = [...pairs.entries()]
      .map(([key, count]) => {
        const [from, to] = key.split(':').map(Number);
        return { from, to, count };
      })
      .sort((a, b) => b.count - a.count || a.from - b.from || a.to - b.to)
      .slice(0, 20);

    return {
      symbol: tick.symbol, sampleCount, latestDigit: tick.digit, latestEpoch: tick.epoch,
      frequencies, transitions, repeatedTail,
      ready: sampleCount >= SharedBackgroundEngines.READY_SAMPLE_COUNT,
      analysisWindow: SharedBackgroundEngines.WINDOW_SIZE,
      signalAuthority: 'BOT_STRATEGY_ONLY',
    };
  }

  get trackedSymbolCount(): number {
    return this.markets.size;
  }

  snapshot(symbol: string): BackgroundEngineSnapshot | null {
    const state = this.markets.get(symbol);
    if (!state?.ticks.length) return null;
    // Rebuild a stable snapshot without adding another tick.
    const copy = new SharedBackgroundEngines();
    let result: BackgroundEngineSnapshot | null = null;
    for (const tick of state.ticks) result = copy.observe(tick);
    return result ? { ...result, repeatedTail: state.repeatedTail, ready: state.ticks.length >= SharedBackgroundEngines.READY_SAMPLE_COUNT } : null;
  }

  reset(symbol?: string): void {
    if (symbol) this.markets.delete(symbol);
    else this.markets.clear();
  }
}
