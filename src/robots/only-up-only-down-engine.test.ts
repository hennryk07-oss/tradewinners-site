import { createOnlyUpDownContracts } from './only-up-only-down-engine';

describe('OnlyUp / OnlyDown execution engine', () => {
  it('creates RUNHIGH and RUNLOW contracts for one paired entry', () => {
    expect(createOnlyUpDownContracts({ market: 'R_100', stake: 2, duration: 5 })).toEqual([
      { side: 'up', contract_type: 'RUNHIGH', market: 'R_100', stake: 2, duration: 5, duration_unit: 't' },
      { side: 'down', contract_type: 'RUNLOW', market: 'R_100', stake: 2, duration: 5, duration_unit: 't' },
    ]);
  });
  it('rejects one tick and durations above seven ticks', () => {
    expect(() => createOnlyUpDownContracts({ market: 'R_10', stake: 1, duration: 1 })).toThrow('Only 2–7 tick');
    expect(() => createOnlyUpDownContracts({ market: 'R_10', stake: 1, duration: 8 })).toThrow('Only 2–7 tick');
  });
  it('rejects invalid market and stake values', () => {
    expect(() => createOnlyUpDownContracts({ market: '', stake: 1, duration: 2 })).toThrow();
    expect(() => createOnlyUpDownContracts({ market: 'R_10', stake: 0, duration: 2 })).toThrow();
  });
});
