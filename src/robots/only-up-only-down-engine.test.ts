import { createOverUnderContracts } from './only-up-only-down-engine';

describe('Over 1 / Under 8 paired execution engine', () => {
  it('creates Digit Over 1 and Digit Under 8 contracts together', () => {
    expect(createOverUnderContracts({ market: 'R_100', overStake: 2, underStake: 3, duration: 5 })).toEqual([
      { side: 'over', contract_type: 'DIGITOVER', barrier: 1, market: 'R_100', stake: 2, duration: 5, duration_unit: 't' },
      { side: 'under', contract_type: 'DIGITUNDER', barrier: 8, market: 'R_100', stake: 3, duration: 5, duration_unit: 't' },
    ]);
  });
  it('allows one through seven ticks', () => {
    expect(createOverUnderContracts({ market: 'R_10', overStake: 1, underStake: 1, duration: 1 })).toHaveLength(2);
    expect(() => createOverUnderContracts({ market: 'R_10', overStake: 1, underStake: 1, duration: 8 })).toThrow('Only 1–7 tick');
  });
  it('rejects invalid market and either invalid stake', () => {
    expect(() => createOverUnderContracts({ market: '', overStake: 1, underStake: 1, duration: 2 })).toThrow();
    expect(() => createOverUnderContracts({ market: 'R_10', overStake: 0, underStake: 1, duration: 2 })).toThrow();
    expect(() => createOverUnderContracts({ market: 'R_10', overStake: 1, underStake: -1, duration: 2 })).toThrow();
  });
});
