export type SettledStrategyObservation = {
  signalId: string;
  strategyId: string;
  timestamp: number;
  stake: number;
  netPnl: number;
  won: boolean;
};

export type StrategyPerformance = {
  strategyId: string;
  observations: number;
  wins: number;
  winRate: number;
  netPnl: number;
  netReturnPerStake: number;
  maxDrawdown: number;
  outOfSampleObservations: number;
  outOfSampleWinRate: number;
  validated: boolean;
  enabled: boolean;
};

/**
 * Session-scoped evaluator for actual settled contracts. Persisting this
 * history across devices/sessions requires a trusted backend and is deliberately
 * not faked with browser-only storage.
 */
export class AdaptiveStrategyEvaluator {
  private observations: SettledStrategyObservation[] = [];
  private signalIds = new Set<string>();
  private disabled = new Set<string>();

  record(observation: SettledStrategyObservation): boolean {
    if (!observation.signalId || this.signalIds.has(observation.signalId) ||
        !Number.isFinite(observation.timestamp) || !Number.isFinite(observation.stake) ||
        observation.stake <= 0 || !Number.isFinite(observation.netPnl)) return false;
    this.signalIds.add(observation.signalId);
    this.observations.push({ ...observation });
    this.observations.sort((a, b) => a.timestamp - b.timestamp);
    return true;
  }

  evaluate(strategyId: string): StrategyPerformance {
    const rows = this.observations.filter(item => item.strategyId === strategyId);
    const split = Math.floor(rows.length * 0.7);
    const train = rows.slice(0, split), test = rows.slice(split);
    const wins = rows.filter(item => item.won).length;
    const netPnl = rows.reduce((sum, item) => sum + item.netPnl, 0);
    const totalStake = rows.reduce((sum, item) => sum + item.stake, 0);
    let equity = 0, peak = 0, maxDrawdown = 0;
    rows.forEach(item => {
      equity += item.netPnl;
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, peak - equity);
    });
    const testWins = test.filter(item => item.won).length;
    const outOfSampleWinRate = test.length ? testWins / test.length : 0;
    const trainWinRate = train.length ? train.filter(item => item.won).length / train.length : 0;
    const validated = train.length >= 100 && test.length >= 50 &&
      outOfSampleWinRate >= 0.5 && outOfSampleWinRate >= trainWinRate - 0.15 &&
      test.reduce((sum, item) => sum + item.netPnl, 0) > 0;
    if (rows.length >= 150 && !validated) this.disabled.add(strategyId);
    if (validated) this.disabled.delete(strategyId);
    return {
      strategyId, observations: rows.length, wins,
      winRate: rows.length ? wins / rows.length : 0,
      netPnl, netReturnPerStake: totalStake ? netPnl / totalStake : 0,
      maxDrawdown, outOfSampleObservations: test.length, outOfSampleWinRate,
      validated, enabled: !this.disabled.has(strategyId) && validated,
    };
  }

  history(strategyId?: string): SettledStrategyObservation[] {
    return this.observations.filter(item => !strategyId || item.strategyId === strategyId).map(item => ({ ...item }));
  }
}
