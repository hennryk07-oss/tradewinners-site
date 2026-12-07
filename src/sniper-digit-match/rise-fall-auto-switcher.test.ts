import { analyzeSniperMarket, chooseInitialSniperDirection, nextSniperDirectionAfterSettlement } from './rise-fall-auto-switcher';

describe('Deriv live multi-factor market direction engine', () => {
  it('confirms a persistent rising market only after enough Deriv ticks', () => {
    const rising = Array.from({ length: 100 }, (_, index) => 100 + index * 0.1);
    const result = analyzeSniperMarket(rising);
    expect(result?.direction).toBe('RISE');
    expect(result?.votes).toBeGreaterThanOrEqual(4);
    expect(result?.source).toBe('deriv-live-multi-factor');
    expect(result?.emaFast).toBeGreaterThan(result?.emaSlow ?? Infinity);
  });

  it('confirms a persistent falling market', () => {
    const falling = Array.from({ length: 100 }, (_, index) => 120 - index * 0.1);
    expect(analyzeSniperMarket(falling)?.direction).toBe('FALL');
  });

  it('does not guess from short history, flat prices, invalid values or weak disagreement', () => {
    expect(chooseInitialSniperDirection([100, 101, 102])).toBeNull();
    expect(analyzeSniperMarket(Array(100).fill(100))).toBeNull();
    expect(analyzeSniperMarket([100, 101, Number.NaN, ...Array(70).fill(102)])).toBeNull();
    expect(analyzeSniperMarket(Array.from({ length: 59 }, (_, index) => 100 + index))).toBeNull();
  });

  it('does not let a previous loss or win dictate the next direction', () => {
    expect(nextSniperDirectionAfterSettlement('RISE', -2)).toBe('RISE');
    expect(nextSniperDirectionAfterSettlement('FALL', 2)).toBe('FALL');
  });
});
