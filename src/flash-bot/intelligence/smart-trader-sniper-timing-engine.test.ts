import { SmartTraderSniperTimingEngine } from './smart-trader-sniper-timing-engine';

describe('Smart Trader Sniper Timing Engine', () => {
  const signal = { symbol: 'R_100', digit: 7, epoch: 1000, createdAt: 10_000 };

  test('arms the default Over 3 signal and rejects its non-winning digits', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.arm({ ...signal, digit: 3 })).toBe(false);
    expect(engine.snapshot()).toBeNull();
  });

  test('arms a valid Under 4 signal for the selected direction', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm({ ...signal, digit: 2, contractType: 'DIGITUNDER', barrier: 4 })).toBe(true);
    expect(engine.arm({ ...signal, digit: 4, contractType: 'DIGITUNDER', barrier: 4 })).toBe(false);
  });

  test('accepts a matching fresh signal and fast proposal', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 10_800,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 700, signalAgeMs: 800 });
  });

  test('rejects a changed tick, slow proposal, or expired signal', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 2, latestEpoch: 1001,
      requestedAt: 10_100, nowMs: 10_200,
    }).accepted).toBe(false);
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 11_700,
    }).accepted).toBe(false);
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 11_900,
    }).accepted).toBe(false);
  });
});
