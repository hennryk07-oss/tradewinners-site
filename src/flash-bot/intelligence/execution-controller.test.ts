import { buildDerivBuyRequest, CapitalEfficiencyGuardian, selectBestValidQuote, selectPositiveExpectedValueQuote, SingleTradeGate, validateProposal } from './execution-controller';
import type { DurationEvidence } from './analytics';

const evidence = (lowerBound: number, validated = true): DurationEvidence => ({
  duration: 1, trainObservations: 300, validationObservations: 80, testObservations: 120, testWins: 100,
  trainWinRate: 0.8, validationWinRate: 0.82, testWinRate: 0.83, lowerBound, validated,
});

describe('fixed stake execution controls', () => {
  const validProposal = { id: 'proposal-1', ask_price: 0.35, payout: 1.25, contract_type: 'DIGITOVER', barrier: '2', underlying_symbol: 'R_10', valid_to: 9999999999, spot_time: Math.floor(Date.now() / 1000) };
  test('accepts an exact fixed-stake Over 2 proposal', () => {
    expect(validateProposal(validProposal, { symbol: 'R_10', stake: 0.35, balance: 1 }).valid).toBe(true);
  });
  test('rejects stake changes, wrong barrier, wrong market and expired proposals', () => {
    expect(validateProposal({ ...validProposal, ask_price: 0.4 }, { symbol: 'R_10', stake: 0.35, balance: 1 }).valid).toBe(false);
    expect(validateProposal({ ...validProposal, barrier: '3' }, { symbol: 'R_10', stake: 0.35, balance: 1 }).valid).toBe(false);
    expect(validateProposal({ ...validProposal, underlying_symbol: 'R_25' }, { symbol: 'R_10', stake: 0.35, balance: 1 }).valid).toBe(false);
    expect(validateProposal({ ...validProposal, valid_to: 1 }, { symbol: 'R_10', stake: 0.35, balance: 1, nowEpoch: 2 }).valid).toBe(false);
  });
  test('selects the best fresh streamed fixed-stake proposal without historical validation', () => {
    const streamed = { ...validProposal, streamed: true };
    const quote = selectBestValidQuote(
      { 1: streamed, 2: { ...streamed, id: 'proposal-2', payout: 1.1 } },
      { symbol: 'R_10', stake: 0.35, balance: 1, digit: 5 }
    );
    expect(quote?.duration).toBe(1);
    expect(quote?.proposal.id).toBe('proposal-1');
    expect(selectBestValidQuote({ 1: { ...streamed, streamed: false } }, { symbol: 'R_10', stake: 0.35, balance: 1, digit: 5 })).toBeNull();
  });
  test('selects only validated positive conservative expected value', () => {
    const quote = selectPositiveExpectedValueQuote(
      { 1: validProposal, 2: { ...validProposal, id: 'proposal-2', payout: 1.1 } },
      { 1: evidence(0.6), 2: { ...evidence(0.4), duration: 2 } },
      { symbol: 'R_10', stake: 0.35, balance: 1 }
    );
    expect(quote?.duration).toBe(1);
    expect(quote?.conservativeExpectedNet).toBeGreaterThan(0);
    expect(selectPositiveExpectedValueQuote({ 1: validProposal }, { 1: evidence(0.2), 2: evidence(0.2) }, { symbol: 'R_10', stake: 0.35, balance: 1 })).toBeNull();
  });
  test('a weak second duration cannot veto a profitable first duration', () => {
    const quote = selectPositiveExpectedValueQuote(
      { 1: validProposal, 2: { ...validProposal, id: 'proposal-2' } },
      { 1: evidence(0.6), 2: { ...evidence(0.05), duration: 2 } },
      { symbol: 'R_10', stake: 0.35, balance: 1 }
    );
    expect(quote?.duration).toBe(1);
    expect(quote?.conservativeExpectedNet).toBeCloseTo(0.4, 5);
  });
  test('allows one independently validated duration while rejecting the unvalidated duration', () => {
    const quote = selectPositiveExpectedValueQuote(
      { 1: validProposal, 2: { ...validProposal, id: 'proposal-2' } },
      { 1: evidence(0.6), 2: { ...evidence(0.4, false), duration: 2 } },
      { symbol: 'R_10', stake: 0.35, balance: 1 }
    );
    expect(quote?.duration).toBe(1);
    expect(quote?.conservativeExpectedNet).toBeGreaterThan(0);
  });
  test('uses proposal IDs only for streamed quotes and direct parameters for unary quotes', () => {
    const streamed = buildDerivBuyRequest({ proposal: { id: 'stream-id', streamed: true, contract_type: 'DIGITOVER', barrier: '2', underlying_symbol: '1HZ10V' }, cost: 0.35, reqId: 10, stake: 0.35, symbol: '1HZ10V', currency: 'USD', duration: 1, digit: 5 });
    expect(streamed).toMatchObject({ buy: 'stream-id', price: 0.35, req_id: 10 });
    const unary = buildDerivBuyRequest({ proposal: { id: 'informational-id', streamed: false, contract_type: 'DIGITOVER', barrier: '2', underlying_symbol: 'R_10' }, cost: 0.35, reqId: 11, stake: 0.35, symbol: 'R_10', currency: 'USD', duration: 2, digit: 5 });
    expect(unary.buy).toBe('1');
    expect(unary.parameters).toEqual({ amount: 0.35, basis: 'stake', contract_type: 'DIGITOVER', currency: 'USD', duration: 2, duration_unit: 't', underlying_symbol: 'R_10', barrier: '2' });
    expect(unary.price).toBe(0.35);
  });
  test('builds an Even/Odd recovery purchase without an Over 2 barrier', () => {
    const request = buildDerivBuyRequest({ proposal: { id: 'parity-id', streamed: false, contract_type: 'DIGITEVEN', underlying_symbol: 'R_10' }, cost: 0.35, reqId: 12, stake: 0.35, symbol: 'R_10', currency: 'USD', duration: 1, digit: 5, contractType: 'DIGITEVEN' });
    expect(request.parameters).toEqual({ amount: 0.35, basis: 'stake', contract_type: 'DIGITEVEN', currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_10' });
  });
  test('prevents duplicate and overlapping signals', () => {
    const gate = new SingleTradeGate();
    expect(gate.begin('R_10:100')).toBe(true);
    expect(gate.begin('R_25:101')).toBe(false);
    gate.finish('R_10:100');
    expect(gate.begin('R_10:100')).toBe(false);
    expect(gate.begin('R_25:101')).toBe(true);
  });
  test('blocks a stake that could cross the remaining daily-loss budget', () => {
    const guardian = new CapitalEfficiencyGuardian({ maxDailyLoss: 1, maxConsecutiveLosses: 3, maxSimultaneousExposure: 1, minimumBalance: 0.01 });
    guardian.settled(-0.8);
    expect(guardian.canOpen(0.35, 2).allowed).toBe(false);
    expect(guardian.canOpen(0.2, 2).allowed).toBe(true);
  });
  test('enforces balance, daily loss, consecutive loss and single exposure', () => {
    const guardian = new CapitalEfficiencyGuardian({ maxDailyLoss: 1, maxConsecutiveLosses: 2, maxSimultaneousExposure: 1, minimumBalance: 0.35 });
    expect(guardian.canOpen(0.35, 0.34).allowed).toBe(false);
    expect(guardian.canOpen(0.35, 1).allowed).toBe(true);
    guardian.opened();
    expect(guardian.canOpen(0.35, 1).allowed).toBe(false);
    guardian.settled(-0.5);
    guardian.settled(-0.5);
    expect(guardian.canOpen(0.35, 1).allowed).toBe(false);
  });
});
