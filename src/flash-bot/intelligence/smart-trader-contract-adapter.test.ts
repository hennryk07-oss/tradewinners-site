import { describe, expect, it } from '@jest/globals';
import { SmartTraderSniperTimingEngine } from './smart-trader-sniper-timing-engine';
import { buildSmartTraderExecutionKeys, buildSmartTraderProposal, hasReachedProfitTarget, validateSmartTraderProposal } from './smart-trader-contract-adapter';

const options = {
  symbol: 'R_100', contractType: 'DIGITOVER', currency: 'USD',
  stake: 1, duration: 3, durationUnit: 't' as const, barrier: '3',
};
const liteBotIdentity = {
  accountType: 'demo' as const, accountId: 'VRTC123', symbol: 'R_100',
  epoch: 1_800_000_000, digit: 3, quote: 100.03, contractType: 'DIGITOVER',
  barrier: 3, duration: 1, durationUnit: 't',
};

describe('Smart Trader Deriv contract adapter', () => {
  it('serializes the configured contract without choosing a strategy digit', () => {
    expect(buildSmartTraderProposal(options)).toMatchObject({
      proposal: 1, amount: 1, contract_type: 'DIGITOVER',
      underlying_symbol: 'R_100', duration: 3, duration_unit: 't', barrier: '3',
    });
  });
  it('builds an independent execution identity for Lite Bot Over 2', () => {
     expect(buildSmartTraderExecutionKeys({ ...liteBotIdentity, barrier: '2' }).idempotencyKey).toContain('_2_');\n     expect(() => buildSmartTraderExecutionKeys({ ...liteBotIdentity, digit: 7, barrier: '2' })).toThrow(/trigger digit 3/);
   });

  it('builds a distinct execution identity for the one-tick Under 7 digit-8 entry and recovery', () => {
    const recovery = buildSmartTraderExecutionKeys({ ...liteBotIdentity, digit: 8, contractType: 'DIGITUNDER', barrier: 7 });
    expect(recovery.idempotencyKey).toContain('DIGITUNDER_7');
    expect(() => buildSmartTraderExecutionKeys({ ...liteBotIdentity, digit: 4, contractType: 'DIGITUNDER', barrier: 7 })).toThrow(/trigger digit 3.*digit 8/);
  });

   it('rejects invalid stake, duration and digit barrier parameters', () => {
    expect(() => buildSmartTraderProposal({ ...options, stake: 0 })).toThrow(/Stake/);
    expect(() => buildSmartTraderProposal({ ...options, duration: 0 })).toThrow(/duration/i);
    expect(() => buildSmartTraderProposal({ ...options, barrier: '' })).toThrow(/prediction digit/);
  });
  it('validates the exact fresh Deriv proposal and payout', () => {
    const proposal = {
      id: 'proposal-1', contract_type: 'DIGITOVER', underlying_symbol: 'R_100',
      ask_price: 1, payout: 1.8, spot_time: 1000, valid_to: 1010,
    };
    expect(validateSmartTraderProposal(proposal, options, 1000).valid).toBe(true);
    expect(validateSmartTraderProposal({ ...proposal, underlying_symbol: 'R_50' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, valid_to: 999 }, options, 1000).valid).toBe(false);
  });
  it('rejects malformed quote values and mismatched contract terms', () => {
    const proposal = {
      id: 'proposal-1', contract_type: 'DIGITOVER', underlying_symbol: 'R_100',
      ask_price: 1, payout: 1.8, spot_time: 1000, valid_to: 1010,
      barrier: '3', duration: 3, duration_unit: 't',
    };
    expect(validateSmartTraderProposal({ ...proposal, ask_price: 'not-a-number' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, payout: 'not-a-number' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, barrier: '4' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, duration: 2 }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, duration_unit: 's' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, valid_to: 'invalid' }, options, 1000).valid).toBe(false);
    expect(validateSmartTraderProposal({ ...proposal, id: '' }, options, 1000).valid).toBe(false);
  });
  it('uses deterministic execution keys for the same frozen signal and new keys for a new tick', () => {
    const identity = {
      accountType: 'demo' as const, accountId: 'VRTC123', symbol: 'R_100',
      epoch: 1_800_000_000, digit: 7, quote: 100.19, contractType: 'DIGITOVER',
      barrier: 3, duration: 1, durationUnit: 't',
    };
    const first = buildSmartTraderExecutionKeys(identity);
    const retry = buildSmartTraderExecutionKeys(identity);
    const nextTick = buildSmartTraderExecutionKeys({ ...identity, epoch: identity.epoch + 1 });
    const changedQuote = buildSmartTraderExecutionKeys({ ...identity, quote: 100.20 });
    expect(retry).toEqual(first);
    expect(nextTick.signalId).not.toBe(first.signalId);
    expect(nextTick.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(changedQuote.signalId).not.toBe(first.signalId);
    expect(changedQuote.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(first.signalId).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(first.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{12,128}$/);
    expect(() => buildSmartTraderExecutionKeys({ ...identity, digit: 2 })).toThrow(/3–9 Over 2\/3 candidate range/);
    expect(() => buildSmartTraderExecutionKeys({ ...identity, barrier: 4 })).toThrow(/3–9 Over 2\/3 candidate range/);
  });
  it('detects a positive configured session target', () => {
    expect(hasReachedProfitTarget(5, 5)).toBe(true);
    expect(hasReachedProfitTarget(4, 5)).toBe(false);
  });
});

describe('Smart Trader Sniper timing and candidate integrity', () => {
  const signal = {
    symbol: 'R_100', digit: 7, quote: 100.19, contractType: 'DIGITOVER' as const,
    barrier: 3 as const, epoch: 100, createdAt: 1_000,
  };

  test('freezes only supported candidate digits 3–9 independently of the Over 3 barrier', () => {
    const engine = new SmartTraderSniperTimingEngine();
    expect(engine.arm(signal)).toBe(true);
    expect(engine.snapshot()).toMatchObject({ digit: 7, contractType: 'DIGITOVER', barrier: 3 });
    expect(engine.arm({ ...signal, digit: 2 })).toBe(false);
    expect(engine.snapshot()).toBeNull();
    expect(engine.arm({ ...signal, digit: 9 })).toBe(true);
  });

  test('accepts a matching fresh tick and quote within the bounded timing window', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100,
      requestedAt: 1_000, nowMs: 1_250,
    })).toMatchObject({ accepted: true, proposalLatencyMs: 250, signalAgeMs: 250 });
  });

  test('rejects a changed market, digit, or tick epoch', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    for (const changed of [
      { symbol: 'R_50', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100 },
      { symbol: 'R_100', latestDigit: 8, latestQuote: 100.19, latestEpoch: 100 },
      { symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 101 },
    ]) {
      expect(engine.validateProposal({
        ...changed, requestedAt: 1_000, nowMs: 1_100,
      }).accepted).toBe(false);
    }
  });

  test('rejects slow proposals and expired frozen signals', () => {
    const slowEngine = new SmartTraderSniperTimingEngine();
    slowEngine.arm(signal);
    expect(slowEngine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100,
      requestedAt: 1_000, nowMs: 2_501,
    }).reason).toMatch(/1.5-second/);

    const expiredEngine = new SmartTraderSniperTimingEngine();
    expiredEngine.arm(signal);
    expect(expiredEngine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100,
      requestedAt: 2_000, nowMs: 2_801,
    }).reason).toMatch(/1.8-second/);
  });

  test('requires the candidate, contract family, and barrier to remain unchanged', () => {
    const engine = new SmartTraderSniperTimingEngine();
    engine.arm(signal);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100,
      requestedAt: 1_000, nowMs: 1_100, contractType: 'DIGITOVER', barrier: 3,
    }).accepted).toBe(true);
    expect(engine.validateProposal({
      symbol: 'R_100', latestDigit: 7, latestQuote: 100.19, latestEpoch: 100,
      requestedAt: 1_000, nowMs: 1_100, contractType: 'DIGITOVER', barrier: 4 as unknown as 2 | 3,
    }).accepted).toBe(false);
  });
});
