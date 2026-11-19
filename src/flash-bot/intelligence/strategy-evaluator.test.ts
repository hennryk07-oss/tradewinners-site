import { AdaptiveStrategyEvaluator } from './strategy-evaluator';

describe('adaptive strategy evaluator', () => {
  test('records actual settlements once and reports net return and drawdown', () => {
    const evaluator = new AdaptiveStrategyEvaluator();
    expect(evaluator.record({ signalId: 'contract-1', strategyId: 'over2', timestamp: 1, stake: 0.35, netPnl: 0.4, won: true })).toBe(true);
    expect(evaluator.record({ signalId: 'contract-1', strategyId: 'over2', timestamp: 1, stake: 0.35, netPnl: 0.4, won: true })).toBe(false);
    evaluator.record({ signalId: 'contract-2', strategyId: 'over2', timestamp: 2, stake: 0.35, netPnl: -0.35, won: false });
    const metrics = evaluator.evaluate('over2');
    expect(metrics.observations).toBe(2);
    expect(metrics.netPnl).toBeCloseTo(0.05);
    expect(metrics.maxDrawdown).toBeCloseTo(0.35);
    expect(metrics.enabled).toBe(false);
  });

  test('uses chronological train/test separation and disables degraded strategies', () => {
    const evaluator = new AdaptiveStrategyEvaluator();
    for (let i = 0; i < 200; i++) {
      const won = i < 140 ? i % 5 !== 0 : i % 3 === 0;
      evaluator.record({
        signalId: 'contract-' + i, strategyId: 'over2', timestamp: i,
        stake: 0.35, netPnl: won ? 0.2 : -0.35, won,
      });
    }
    const metrics = evaluator.evaluate('over2');
    expect(metrics.outOfSampleObservations).toBe(60);
    expect(metrics.validated).toBe(false);
    expect(metrics.enabled).toBe(false);
  });
});
