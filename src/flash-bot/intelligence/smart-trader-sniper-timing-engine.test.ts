import { SmartTraderSniperTimingEngine } from './smart-trader-sniper-timing-engine';

describe('Smart Trader Sniper Timing Engine', () => {
  const signal = { symbol: 'R_100', digit: 7, quote: 100.19, contractType: 'DIGITOVER' as const, barrier: 3 as const, epoch: 1000, createdAt: 10_000 };

  test('accepts a one-tick Under 7 signal on the exact live trigger digit 8', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm({ symbol: 'R_100', digit: 8, quote: 100.08, epoch: 1000, createdAt: 1000000, contractType: 'DIGITUNDER', barrier: 7 })).toBe(true);
    expect(engine.snapshot()).toMatchObject({ contractType: 'DIGITUNDER', barrier: 7, digit: 8 });
  });

  test('arms a 3–9 candidate with independent Over 3 or Over 2 barrier and rejects 0–2', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
     expect(new SmartTraderSniperTimingEngine().arm({ ...signal, digit: 3, barrier: 2 })).toBe(true);\n    expect(new SmartTraderSniperTimingEngine().arm({ ...signal, digit: 7, barrier: 2 })).toBe(false);
    expect(engine.arm({ ...signal, digit: 2 })).toBe(false);
    expect(engine.snapshot()).toBeNull();
  });

  test('accepts every candidate 3–9 and rejects digits 0–2', () => {
    for (const digit of [3, 4, 5, 6, 7, 8, 9]) expect(new SmartTraderSniperTimingEngine().arm({ ...signal, digit })).toBe(true);
    for (const digit of [0, 1, 2]) expect(new SmartTraderSniperTimingEngine().arm({ ...signal, digit })).toBe(false);
  });

  test('a captured candidate remains available after the timing engine clears its active signal', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    const frozenCandidate = engine.snapshot();
    engine.clear();

    expect(engine.snapshot()).toBeNull();
    expect(frozenCandidate).toMatchObject({
      symbol: 'R_100',
      digit: 7,
      epoch: 1000,
      contractType: 'DIGITOVER',
      barrier: 3,
    });
  });

  test('accepts a matching fresh signal and fast proposal', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 10_800,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 700, signalAgeMs: 800 });
  });

  test('rejects a changed quote even when the second and final digit are unchanged', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.20, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 10_200,
    }).accepted).toBe(false);
  });

  test('rejects a changed tick, slow proposal, or expired signal', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 1, latestQuote: 100.01, latestEpoch: 1001,
      requestedAt: 10_100, nowMs: 10_200,
    }).accepted).toBe(false);
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 11_700,
    }).accepted).toBe(false);
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 1000,
      requestedAt: 10_100, nowMs: 11_900,
    }).accepted).toBe(false);
  });
});
