import { describe, expect, it } from '@jest/globals';
import { buildSmartTraderProposal, hasReachedProfitTarget, validateSmartTraderProposal } from './smart-trader-contract-adapter';

const options = {
  symbol: 'R_100', contractType: 'DIGITOVER', currency: 'USD',
  stake: 1, duration: 3, durationUnit: 't' as const, barrier: '3',
};

describe('Smart Trader Deriv contract adapter', () => {
  it('serializes the configured contract without choosing a strategy digit', () => {
    expect(buildSmartTraderProposal(options)).toMatchObject({
      proposal: 1, amount: 1, contract_type: 'DIGITOVER',
      underlying_symbol: 'R_100', duration: 3, duration_unit: 't', barrier: '3',
    });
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
  it('detects a positive configured session target', () => {
    expect(hasReachedProfitTarget(5, 5)).toBe(true);
    expect(hasReachedProfitTarget(4, 5)).toBe(false);
  });
});
