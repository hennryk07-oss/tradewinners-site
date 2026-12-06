import { chooseInitialSniperDirection, nextSniperDirectionAfterSettlement } from './rise-fall-auto-switcher';

describe('Sniper Rise/Fall Auto-Switcher', () => {
  it('chooses the initial direction from recent price movement', () => {
    expect(chooseInitialSniperDirection([100, 100.1, 100.2])).toBe('RISE');
    expect(chooseInitialSniperDirection([100.2, 100.1, 100])).toBe('FALL');
  });

  it('does not invent an initial direction from flat, short, or invalid data', () => {
    expect(chooseInitialSniperDirection([])).toBeNull();
    expect(chooseInitialSniperDirection([100])).toBeNull();
    expect(chooseInitialSniperDirection([100, 100])).toBeNull();
    expect(chooseInitialSniperDirection([100, Number.NaN])).toBeNull();
  });

  it('switches to the opposite direction after a loss', () => {
    expect(nextSniperDirectionAfterSettlement('RISE', -0.35)).toBe('FALL');
    expect(nextSniperDirectionAfterSettlement('FALL', -0.35)).toBe('RISE');
  });

  it('keeps the same direction after a win or scratch', () => {
    expect(nextSniperDirectionAfterSettlement('RISE', 0.2)).toBe('RISE');
    expect(nextSniperDirectionAfterSettlement('FALL', 0.2)).toBe('FALL');
    expect(nextSniperDirectionAfterSettlement('RISE', 0)).toBe('RISE');
  });
});
