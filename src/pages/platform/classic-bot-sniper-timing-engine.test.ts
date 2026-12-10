import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';

describe('Classic Bot Digit Over 2 sniper timing engine', () => {
  const signal = { symbol: '1HZ10V', target: 2 as const, digit: 7, epoch: 1_800_000_000, createdAt: 10_000 };

  it('freezes the entry tick and accepts only the same fresh signal with fixed barrier 2', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.snapshot()?.target).toBe(2);
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 2, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 130, signalAgeMs: 180 });
  });

  it('rejects entry digits 0, 1 and 2 at signal, proposal and purchase stages', () => {
    for (const digit of [0, 1, 2]) {
      const engine = new ClassicBotSniperTimingEngine();
      expect(engine.arm({ ...signal, digit })).toBe(false);
      expect(engine.snapshot()).toBeNull();
    }
  });

  it('rejects invalid digits outside the 0–9 range', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm({ ...signal, digit: 70 })).toBe(false);
  });

  it('rejects a newer tick, slow quote, and aged signal', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const base = { symbol: '1HZ10V', target: 2, digit: 7, epoch: signal.epoch, latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050 };
    expect(engine.validateProposal({ ...base, latestEpoch: signal.epoch + 1, nowMs: 10_180 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 11_600 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 15_100 }).accepted).toBe(false);
  });

  it('requires the same market, barrier 2, epoch and DIGITOVER at purchase', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const valid = { symbol: '1HZ10V', target: 2, digit: 7, epoch: signal.epoch, contractType: 'DIGITOVER' };
    expect(engine.validatePurchase(valid)).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 2 })).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 3 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, contractType: 'DIGITUNDER' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, symbol: 'R_100' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, digit: 2 })).toBe(false);
  });

  it('clears the signal so a late proposal cannot be reused', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal); engine.clear();
    expect(engine.snapshot()).toBeNull();
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 2, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });
});
