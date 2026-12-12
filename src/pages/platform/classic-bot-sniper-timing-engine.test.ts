import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';

describe('Classic Bot Differs 9 sniper timing engine', () => {
  const signal = { symbol: '1HZ10V', target: 9 as const, digit: 9, epoch: 1_800_000_000, createdAt: 10_000 };

  it('freezes the entry tick and accepts only the same fresh signal with fixed barrier 9', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.snapshot()?.target).toBe(9);
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 9, digit: 9, epoch: signal.epoch,
      latestDigit: 9, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 130, signalAgeMs: 180 });
  });

  it('rejects entry digits 0, 1 and 8 at signal, proposal and purchase stages', () => {
    for (const digit of [0, 1, 8]) {
      const engine = new ClassicBotSniperTimingEngine();
      expect(engine.arm({ ...signal, digit })).toBe(false);
      expect(engine.snapshot()).toBeNull();
    }
  });

  it('rejects invalid digits outside the 0–9 range', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm({ ...signal, digit: 10 })).toBe(false);
  });

  it('rejects a newer tick, slow quote, and aged signal', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const base = { symbol: '1HZ10V', target: 9, digit: 9, epoch: signal.epoch, latestDigit: 9, latestEpoch: signal.epoch, requestedAt: 10_050 };
    expect(engine.validateProposal({ ...base, latestEpoch: signal.epoch + 1, nowMs: 10_180 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 11_600 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 15_100 }).accepted).toBe(false);
  });

  it('requires the same market, barrier 9, epoch and DIGITDIFF at purchase', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const valid = { symbol: '1HZ10V', target: 9, digit: 9, epoch: signal.epoch, contractType: 'DIGITDIFF' };
    expect(engine.validatePurchase(valid)).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 9 })).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 3 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, contractType: 'DIGITUNDER' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, symbol: 'R_100' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, digit: 8 })).toBe(false);
  });

  it('clears the signal so a late proposal cannot be reused', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal); engine.clear();
    expect(engine.snapshot()).toBeNull();
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 9, digit: 9, epoch: signal.epoch,
      latestDigit: 9, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });
});
