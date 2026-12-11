import { describe, expect, it } from '@jest/globals';
import { TradeIntegrityGuard } from './trade-integrity';

describe('shared SEVEN 7 trade integrity guard', () => {
  it('rejects invalid, duplicate, out-of-order and stale ticks', () => {
    const guard = new TradeIntegrityGuard();
    const now = 1_800_000_000_000;
    expect(guard.observeTick({ symbol: 'R_100', quote: 100.12, epoch: 1_800_000_000, digit: 2 }, now).accepted).toBe(true);
    expect(guard.getBackgroundSnapshot('R_100')?.sampleCount).toBe(1);
    expect(guard.getBackgroundSnapshot('R_100')?.signalAuthority).toBe('BOT_STRATEGY_ONLY');
    expect(guard.observeTick({ symbol: 'R_100', quote: 100.12, epoch: 1_800_000_000 }, now).reason).toMatch(/Duplicate/);
    expect(guard.observeTick({ symbol: 'R_100', quote: 100.10, epoch: 1_799_999_999 }, now).reason).toMatch(/Out-of-order/);
    expect(guard.observeTick({ symbol: 'R_100', quote: 100.10, epoch: 1_799_999_980 }, now).reason).toMatch(/five-second/);
    expect(guard.observeTick({ symbol: 'R_100', quote: Number.NaN, epoch: 1_800_000_001 }, now).accepted).toBe(false);
  });

  it('flags repeated digits and price jumps without rejecting a valid tick', () => {
    const guard = new TradeIntegrityGuard();
    const now = 1_800_000_000_000;
    for (let i = 0; i < 6; i += 1) {
      guard.observeTick({ symbol: 'R_100', quote: 100 + i * 0.01, epoch: 1_800_000_000 + i, digit: 7 }, now + i * 1000);
    }
    const repeated = guard.observeTick({ symbol: 'R_100', quote: 101.5, epoch: 1_800_000_006, digit: 7 }, now + 6000);
    expect(repeated.accepted).toBe(true);
    expect(repeated.anomalies).toContain('REPEATED_DIGIT_RUN');
    expect(repeated.anomalies).toContain('PRICE_JUMP');
  });

  it('validates quote identity, price, expiry and triggering tick alignment', () => {
    const guard = new TradeIntegrityGuard();
    const now = 1_800_000_000_000;
    const expected = { symbol: 'R_100', contractType: 'DIGITUNDER', barrier: 7, duration: 1, durationUnit: 't', signalEpoch: 1_800_000_000 };
    const proposal = { id: 'p-1', ask_price: 0.35, valid_to: 1_800_000_010, spot_time: 1_800_000_000, contract_type: 'DIGITUNDER', underlying_symbol: 'R_100', barrier: 7, duration: 1, duration_unit: 't' };
    expect(guard.validateProposal(proposal, expected, now).valid).toBe(true);
    expect(guard.validateProposal({ ...proposal, ask_price: 0 }, expected, now).valid).toBe(false);
    expect(guard.validateProposal({ ...proposal, valid_to: 1_799_999_999 }, expected, now).reason).toMatch(/expired/);
    expect(guard.validateProposal({ ...proposal, spot_time: 1_800_000_005 }, expected, now + 5000).reason).toMatch(/triggering live tick/);
    expect(guard.validateProposal({ ...proposal, contract_type: 'DIGITOVER' }, expected, now).valid).toBe(false);
  });

  it('accepts a fresh proposal quote from a subsequent tick when no exact signal-time binding is requested', () => {
    const guard = new TradeIntegrityGuard();
    const now = 1_800_000_005_000;
    const proposal = { id: 'p-next-tick', ask_price: 0.35, valid_to: 1_800_000_020, spot_time: 1_800_000_004, contract_type: 'DIGITOVER', underlying_symbol: 'R_100', barrier: 2, duration: 3, duration_unit: 't' };
    const expected = { symbol: 'R_100', contractType: 'DIGITOVER', barrier: 2, duration: 3, durationUnit: 't' };
    expect(guard.validateProposal(proposal, expected, now).valid).toBe(true);
    expect(guard.validateProposal({ ...proposal, spot_time: 1_799_999_999 }, expected, now).reason).toMatch(/stale/);
  });

  it('claims a signal once and atomically supports paired contract legs', () => {
    const guard = new TradeIntegrityGuard();
    const base = { accountId: 'CR123', accountType: 'demo' as const, botId: 'flash', symbol: 'R_100', duration: 1, signalEpoch: 100 };
    expect(guard.claimPurchases([{ ...base, contractType: 'DIGITOVER', barrier: 2 }, { ...base, contractType: 'DIGITUNDER', barrier: 7 }])).toBe(true);
    expect(guard.claimPurchases([{ ...base, contractType: 'DIGITOVER', barrier: 2 }, { ...base, contractType: 'DIGITUNDER', barrier: 7 }])).toBe(false);
    expect(guard.claimPurchases([{ ...base, contractType: 'DIGITUNDER', barrier: 7 }])).toBe(false);
  });

  it('shares short-lived purchase claims across independent bot guards', () => {
    const firstBot = new TradeIntegrityGuard();
    const secondBot = new TradeIntegrityGuard();
    const claim = { accountId: 'CR456', accountType: 'demo' as const, botId: 'diamond', symbol: 'R_100', contractType: 'DIGITEVEN', duration: 1, signalEpoch: 200 };
    expect(firstBot.claimPurchases([claim])).toBe(true);
    expect(secondBot.claimPurchases([claim])).toBe(false);
  });

  it('bounds read-only retry delays and never retries a BUY', () => {
    expect(TradeIntegrityGuard.retryDelayMs(1)).toBe(100);
    expect(TradeIntegrityGuard.retryDelayMs(2)).toBe(200);
    expect(TradeIntegrityGuard.retryDelayMs(3)).toBe(400);
    expect(TradeIntegrityGuard.retryDelayMs(4)).toBeNull();
    expect(TradeIntegrityGuard.mayRetry('read', 2, true)).toBe(true);
    expect(TradeIntegrityGuard.mayRetry('proposal', 1, false)).toBe(false);
    expect(TradeIntegrityGuard.mayRetry('buy', 1, true)).toBe(false);
    expect(TradeIntegrityGuard.mayRetry('buy', 1, false)).toBe(false);
  });
  it('fails closed at the market-state limit without evicting active integrity history', () => {
    const guard = new TradeIntegrityGuard();
    const now = 1_800_000_000_000;
    for (let index = 0; index < 32; index += 1) {
      const symbol = 'R_' + (100 + index);
      expect(guard.observeTick({
        symbol, quote: 100 + index, epoch: 1_800_000_000, digit: index % 10,
      }, now).accepted).toBe(true);
    }
    const overflow = guard.observeTick({
      symbol: 'R_132', quote: 132, epoch: 1_800_000_000, digit: 2,
    }, now);
    expect(overflow.accepted).toBe(false);
    expect(overflow.reason).toMatch(/capacity/);
    expect(guard.getBackgroundSnapshot('R_100')?.latestDigit).toBe(0);
    expect(guard.getBackgroundSnapshot('R_132')).toBeNull();
  });

});
