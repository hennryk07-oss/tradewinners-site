export type MarketCandidate = {
  symbol: string;
  available: boolean;
  latestEpoch: number | null;
  sampleSize: number;
};

export type MarketSelection = {
  symbol: string;
  score: number;
  reason: string;
};

/**
 * Ranks only markets with enough observations and a fresh live tick.
 * The score measures data quality/activity, not the probability of winning.
 */
export class ClassicBotMarketSelectionEngine {
  constructor(
    private readonly minSampleSize = 40,
    private readonly maxTickAgeSeconds = 5,
  ) {
    if (!Number.isSafeInteger(minSampleSize) || minSampleSize < 1) throw new Error('Minimum market sample must be positive.');
    if (!Number.isFinite(maxTickAgeSeconds) || maxTickAgeSeconds <= 0) throw new Error('Maximum tick age must be positive.');
  }

  select(candidates: MarketCandidate[], nowEpoch = Math.floor(Date.now() / 1000)): MarketSelection | null {
    const ranked = candidates
      .filter(candidate => candidate.available &&
        Number.isSafeInteger(candidate.latestEpoch) &&
        candidate.latestEpoch !== null &&
        nowEpoch - candidate.latestEpoch >= 0 &&
        nowEpoch - candidate.latestEpoch <= this.maxTickAgeSeconds &&
        Number.isSafeInteger(candidate.sampleSize) &&
        candidate.sampleSize >= this.minSampleSize)
      .map(candidate => {
        const age = nowEpoch - (candidate.latestEpoch as number);
        const coverage = Math.min(candidate.sampleSize, 500) / 500;
        const freshness = 1 - age / this.maxTickAgeSeconds;
        const score = Math.round((coverage * 70 + freshness * 30) * 100) / 100;
        return { symbol: candidate.symbol, score, age };
      })
      .sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));

    const best = ranked[0];
    return best ? {
      symbol: best.symbol,
      score: best.score,
      reason: 'fresh live data with at least ' + this.minSampleSize + ' recent observations',
    } : null;
  }
}

/**
 * Explicit bounded decision gate. It validates readiness only; it never
 * predicts an outcome or changes the bot's configured contract strategy.
 */
export class ClassicBotDecisionEngine {
  decide(input: {
    signalReady: boolean;
    marketSelected: boolean;
    marketAvailable: boolean;
    tickFresh: boolean;
    executionClear: boolean;
    riskApproved: boolean;
  }): { approved: boolean; reason: string } {
    if (!input.executionClear) return { approved: false, reason: 'an execution or settlement is already in progress' };
    if (!input.riskApproved) return { approved: false, reason: 'the existing risk controls blocked this entry' };
    if (!input.marketAvailable) return { approved: false, reason: 'the selected market does not support the required contract' };
    if (!input.tickFresh) return { approved: false, reason: 'the live tick is stale' };
    if (!input.marketSelected) return { approved: false, reason: 'another eligible market is currently ranked higher' };
    if (!input.signalReady) return { approved: false, reason: 'no valid strategy signal on this tick' };
    return { approved: true, reason: 'fresh strategy signal passed the background decision gate' };
  }
}
