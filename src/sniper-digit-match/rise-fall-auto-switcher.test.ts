import { analyzeSniperMarket, chooseInitialSniperDirection, nextSniperDirectionAfterSettlement } from './rise-fall-auto-switcher';

describe('Sniper background market indicators', () => {
  it('calculates a bounded indicator snapshot from recent tick prices', () => {
    const rising = Array.from({ length: 100 }, (_, index) => 100 + index * 0.1);
    const result = analyzeSniperMarket(rising);
    expect(result).not.toBeNull();
    expect(result?.direction).toBe('RISE');
    expect(result?.rsi).toBeGreaterThan(50);
    expect(['indicators', 'bounded-momentum-fallback']).toContain(result?.source);
  });

  it('returns no signal for insufficient or invalid history', () => {
    expect(analyzeSniperMarket(Array.from({ length: 34 }, (_, index) => 100 + index))).toBeNull();
    expect(analyzeSniperMarket([100, 101, Number.NaN, ...Array(40).fill(102)])).toBeNull();
    expect(chooseInitialSniperDirection([])).toBeNull();
  });

  it('uses bounded momentum when the indicators do not produce a majority', () => {
    const flatThenRise = [...Array(80).fill(100), ...Array.from({ length: 20 }, (_, index) => 100 + index * 0.01)];
    expect(analyzeSniperMarket(flatThenRise)?.direction).toBe('RISE');
  });

  it('selects a direction from a short recent tick window without waiting for 35 ticks', () => {
    expect(chooseInitialSniperDirection([100, 101, 102])).toBe('RISE');
    expect(chooseInitialSniperDirection([102, 101, 100])).toBe('FALL');
  });

  it('uses the latest non-flat movement and a stable tie-break for flat markets', () => {
    expect(chooseInitialSniperDirection([100, 100, 101, 101])).toBe('RISE');
    expect(chooseInitialSniperDirection([101, 101, 100, 100])).toBe('FALL');
    expect(chooseInitialSniperDirection([100, 100, 100])).toBe('RISE');
  });
});

describe('Sniper Rise/Fall Auto-Switcher settlement rules', () => {
  it('switches direction after a loss', () => {
    expect(nextSniperDirectionAfterSettlement('RISE', -0.35)).toBe('FALL');
    expect(nextSniperDirectionAfterSettlement('FALL', -0.35)).toBe('RISE');
  });

  it('keeps direction after a win or scratch', () => {
    expect(nextSniperDirectionAfterSettlement('RISE', 0.2)).toBe('RISE');
    expect(nextSniperDirectionAfterSettlement('FALL', 0.2)).toBe('FALL');
    expect(nextSniperDirectionAfterSettlement('RISE', 0)).toBe('RISE');
  });
});
