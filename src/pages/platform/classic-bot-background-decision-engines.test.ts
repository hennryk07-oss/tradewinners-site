import { ClassicBotDecisionEngine, ClassicBotMarketSelectionEngine } from './classic-bot-background-decision-engines';

describe('Classic Bot background market selection engine', () => {
  const selector = new ClassicBotMarketSelectionEngine(40, 5);

  it('selects the freshest eligible market with sufficient observations', () => {
    const result = selector.select([
      { symbol: 'R_10', available: true, latestEpoch: 100, sampleSize: 500 },
      { symbol: 'R_25', available: true, latestEpoch: 104, sampleSize: 100 },
      { symbol: 'R_50', available: true, latestEpoch: 104, sampleSize: 20 },
    ], 104);
    expect(result?.symbol).toBe('R_25');
  });

  it('rejects unavailable, undersampled and stale markets', () => {
    expect(selector.select([
      { symbol: 'R_10', available: false, latestEpoch: 100, sampleSize: 500 },
      { symbol: 'R_25', available: true, latestEpoch: 90, sampleSize: 500 },
      { symbol: 'R_50', available: true, latestEpoch: 100, sampleSize: 10 },
    ], 104)).toBeNull();
  });
});

describe('Classic Bot background decision engine', () => {
  const engine = new ClassicBotDecisionEngine();

  it('approves only when every execution precondition is true', () => {
    expect(engine.decide({
      signalReady: true, marketSelected: true, marketAvailable: true,
      tickFresh: true, executionClear: true, riskApproved: true,
    }).approved).toBe(true);
  });

  it('blocks a stale tick, pending execution, or rejected risk decision', () => {
    const base = {
      signalReady: true, marketSelected: true, marketAvailable: true,
      tickFresh: true, executionClear: true, riskApproved: true,
    };
    expect(engine.decide({ ...base, tickFresh: false }).approved).toBe(false);
    expect(engine.decide({ ...base, executionClear: false }).approved).toBe(false);
    expect(engine.decide({ ...base, riskApproved: false }).approved).toBe(false);
  });
});
