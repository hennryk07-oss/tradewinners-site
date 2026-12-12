import { ClassicBotDecisionExecutionEngine, ClassicBotMarketSelectionEngine } from './classic-bot-decision-engine';

describe('Classic Bot decision and market selection engines', () => {
  const decisions = new ClassicBotDecisionExecutionEngine();

  it('selects Under 8 immediately from the recent sample', () => {
    const result = decisions.evaluate([...Array(45).fill(2), ...Array(35).fill(8)]);
    expect(result.contractType).toBe('DIGITUNDER');
    expect(result.sampleSize).toBe(80);
    expect(result.reason).toContain('observed frequency');
  });

  it('selects Over 5 when that side has the stronger observed frequency', () => {
    const result = decisions.evaluate([...Array(25).fill(2), ...Array(55).fill(8)]);
    expect(result.contractType).toBe('DIGITOVER');
  });

  it('uses Under 8 as the deterministic tie-break and accepts a short available sample', () => {
    expect(decisions.evaluate([1, 2, 3, 4]).contractType).toBe('DIGITUNDER');
    expect(decisions.evaluate([...Array(40).fill(2), ...Array(40).fill(8)]).contractType).toBe('DIGITUNDER');
  });

  it('chooses the strongest eligible available market and excludes the losing market', () => {
    const selector = new ClassicBotMarketSelectionEngine();
    const selected = selector.selectBestMarket([
      { symbol: 'R_10', available: true, digits: [...Array(45).fill(2), ...Array(35).fill(8)] },
      { symbol: 'R_25', available: true, digits: [...Array(55).fill(8), ...Array(25).fill(2)] },
      { symbol: 'R_50', available: false, digits: [...Array(60).fill(2), ...Array(20).fill(8)] },
    ], 'R_25');
    expect(selected).toBe('R_10');
  });

  it('selects an available market without waiting for a qualification threshold', () => {
    const selector = new ClassicBotMarketSelectionEngine();
    expect(selector.selectBestMarket([
      { symbol: 'R_10', available: true, digits: [...Array(40).fill(2), ...Array(40).fill(8)] },
    ])).toBe('R_10');
  });
});
