import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';

describe('Classic Bot sniper timing engine', () => {
  const signal = {
    symbol: '1HZ10V',
    target: 4,
    digit: 7,
    epoch: 1_800_000_000,
    createdAt: 10_000,
  };

  it('freezes the selected target and accepts only the same fresh live tick', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.snapshot()?.target).toBe(4);
    expect(engine.validateProposal({
      symbol: '1HZ10V',
      target: 4,
      digit: 7,
      epoch: 1_800_000_000,
      latestDigit: 7,
      latestEpoch: 1_800_000_000,
      requestedAt: 10_050,
      nowMs: 10_180,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 130, signalAgeMs: 180 });
  });

  it('rejects a changed target even when the market tick is unchanged', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 7, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });

  it('rejects a newer tick, a slow proposal response, and an aged signal', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const base = {
      symbol: '1HZ10V', target: 4, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050,
    };
    expect(engine.validateProposal({ ...base, latestEpoch: signal.epoch + 1, nowMs: 10_180 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 11_600 }).accepted).toBe(false);
    expect(engine.validateProposal({ ...base, nowMs: 15_100 }).accepted).toBe(false);
  });

  it('requires the same market, target, signal digit, epoch and Digit Match contract at purchase', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    const valid = {
      symbol: '1HZ10V', target: 4, digit: 7, epoch: signal.epoch,
      contractType: 'DIGITMATCH',
    };
    expect(engine.validatePurchase(valid)).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 4 })).toBe(true);
    expect(engine.validatePurchase({ ...valid, barrier: 7 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, target: 7 })).toBe(false);
    expect(engine.validatePurchase({ ...valid, contractType: 'DIGITODD' })).toBe(false);
    expect(engine.validatePurchase({ ...valid, symbol: 'R_100' })).toBe(false);
  });

  it('accepts zero as a valid target and entry digit', () => {
    const engine = new ClassicBotSniperTimingEngine();
    expect(engine.arm({ ...signal, target: 0, digit: 0 })).toBe(true);
    expect(engine.validatePurchase({
      symbol: '1HZ10V', target: 0, digit: 0, epoch: signal.epoch,
      contractType: 'DIGITMATCH', barrier: 0,
    })).toBe(true);
  });

  it('clears the signal so a late proposal cannot be reused', () => {
    const engine = new ClassicBotSniperTimingEngine();
    engine.arm(signal);
    engine.clear();
    expect(engine.snapshot()).toBeNull();
    expect(engine.validateProposal({
      symbol: '1HZ10V', target: 4, digit: 7, epoch: signal.epoch,
      latestDigit: 7, latestEpoch: signal.epoch, requestedAt: 10_050, nowMs: 10_180,
    }).accepted).toBe(false);
  });
});
