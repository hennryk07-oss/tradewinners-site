import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';

describe('Classic Bot Over 3 sniper timing engine', () => {
  const signal = { symbol: '1HZ10V', target: 3 as const, digit: 7, epoch: 1_800_000_000, createdAt: 10_000 };

  it('freezes a qualifying 4–9 trigger and accepts only the same fresh tick', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.snapshot()?.target).toBe(3);
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 3, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 130, signalAgeMs: 180 });
  });

  it('rejects trigger digits outside 4–9 and any barrier other than 3', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm({ ...signal, digit: 3 })).toBe(false);
    expect(engine.arm({ ...signal, digit: 9, target: 4 as 3 })).toBe(false);
  });

  it('rejects a newer tick, slow quote, and aged signal', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const base = { symbol: '1HZ10V', target: 3, digit: 7, epoch: signal.epoch, latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050 };
    expect(engine.validateProposal({ ...base, latestEpoch: signal.epoch + 1, nowMs: 10_180 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 11_600 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 15_100 }).accepted).toBe(false);
  });

  it('requires the same market, trigger, barrier 3, epoch and Digit Over contract at purchase', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const valid = { symbol: '1HZ10V', target: 3, digit: 7, epoch: signal.epoch, contractType: 'DIGITOVER' };
    expect(engine.validatePurchase(valid)).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 3 })).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 4 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, target: 4 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, symbol: 'R_100' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, digit: 3 })).toBe(false);
  });

  it('clears the signal so a late proposal cannot be reused', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    engine.clear();
    expect(engine.snapshot()).toBeNull();
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 3, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });
});
