import { ClassicBotDecisionExecutionEngine, ClassicBotMarketSelectionEngine, nextClassicBotEntryDigit } from './classic-bot-decision-engine';

describe('Classic Bot decision and market selection engines', () => {
  const decisions = new ClassicBotDecisionExecutionEngine();

  it('selects Under 8 when low-tail digits dominate the recent sample', () => {
    const result = decisions.evaluate([...Array(45).fill(2), ...Array(35).fill(8)]);
    expect(result.contractType).toBe('DIGITUNDER');
    expect(result.sampleSize).toBe(80);
    expect(result.reason).toContain('tail frequency');
  });

  it('selects Over 2 when high-tail digits dominate the recent sample', () => {
    const result = decisions.evaluate([...Array(25).fill(2), ...Array(55).fill(8)]);
    expect(result.contractType).toBe('DIGITOVER');
  });

  it('rejects insufficient or nearly balanced samples instead of forcing a trade', () => {
    expect(decisions.evaluate([1, 2, 3, 4]).contractType).toBeNull();
    expect(decisions.evaluate([...Array(40).fill(2), ...Array(40).fill(8)]).contractType).toBeNull();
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

  it('rotates entry digits 1 → 4 → 7 after each pair of wins', () => {
    expect(nextClassicBotEntryDigit(1, 1)).toBe(1);
    expect(nextClassicBotEntryDigit(1, 2)).toBe(4);
    expect(nextClassicBotEntryDigit(4, 2)).toBe(7);
    expect(nextClassicBotEntryDigit(7, 2)).toBe(1);
  });

  it('returns null when no market has a qualified decision', () => {
    const selector = new ClassicBotMarketSelectionEngine();
    expect(selector.selectBestMarket([
      { symbol: 'R_10', available: true, digits: [...Array(40).fill(2), ...Array(40).fill(8)] },
    ])).toBeNull();
  });
});
