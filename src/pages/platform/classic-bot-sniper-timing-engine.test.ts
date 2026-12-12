import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';

describe('Classic Bot rotating entry sniper timing engine', () => {
  const signal = { symbol: '1HZ10V', target: 1, digit: 1, epoch: 1_800_000_000, createdAt: 10_000 };

  it('freezes and validates a fresh selected entry digit', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 1, digit: 1, epoch: signal.epoch,
      latestDigit: 1, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 130, signalAgeMs: 180 });
  });

  it('accepts all three configured entry digits and rejects other digits', () => {
    for (const digit of [1, 4, 7]) {
      const engine = new ClassicBotSniperTimingEngine();
      expect(engine.arm({ ...signal, target: digit, digit })).toBe(true);
    }
    for (const digit of [0, 2, 3, 5, 6, 8, 9, 10]) {
      const engine = new ClassicBotSniperTimingEngine();
      expect(engine.arm({ ...signal, target: digit, digit })).toBe(false);
    }
  });

  it('rejects a newer tick, slow quote, and aged signal', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const base = { symbol: '1HZ10V', target: 1, digit: 1, epoch: signal.epoch, latestDigit: 1, latestEpoch: signal.epoch, requestedAt: 10_050 };
    expect(engine.validateProposal({ ...base, latestEpoch: signal.epoch + 1, nowMs: 10_180 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 11_600 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 15_100 }).accepted).toBe(false);
  });

  it('requires the same market, selected barrier, epoch and DIGITDIFF at purchase', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const valid = { symbol: '1HZ10V', target: 1, digit: 1, epoch: signal.epoch, contractType: 'DIGITDIFF' };
    expect(engine.validatePurchase(valid)).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 1 })).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 4 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, contractType: 'DIGITUNDER' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, symbol: 'R_100' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, digit: 4 })).toBe(false);
  });

  it('supports frozen Under 8 and Over 2 recovery signals', () => {
    const engine = new ClassicBotSniperTimingEngine();
    const under = { symbol: '1HZ10V', target: 8, contractType: 'DIGITUNDER' as const, digit: 3, epoch: 1_800_000_001, createdAt: 10_000 };
    expect(engine.arm(under)).toBe(true);
    expect(engine.validatePurchase({ symbol: under.symbol, target: 8, digit: 3, epoch: under.epoch, contractType: 'DIGITUNDER', barrier: 8 })).toBe(true);
    const over = { ...under, target: 2, contractType: 'DIGITOVER' as const };
    expect(engine.arm(over)).toBe(true);
    expect(engine.validatePurchase({ symbol: over.symbol, target: 2, digit: 3, epoch: over.epoch, contractType: 'DIGITOVER', barrier: 2 })).toBe(true);
    expect(engine.arm({ ...under, target: 7 })).toBe(false);
  });

  it('clears the signal so a late proposal cannot be reused', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal); engine.clear();
    expect(engine.snapshot()).toBeNull();
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 1, digit: 1, epoch: signal.epoch,
      latestDigit: 1, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });
});
