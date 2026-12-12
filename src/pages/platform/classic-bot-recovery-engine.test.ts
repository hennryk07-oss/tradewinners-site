import {
  canExecuteClassicBotRecoveryPurchase,
  createClassicBotRecoverySignal,
  isValidClassicBotRecoveryBuyConfirmation,
  selectClassicBotRecoveryContract,
  validateClassicBotRecoveryProposal,
} from './classic-bot-recovery-engine';

describe('Classic Bot Under 5 / Over 5 loss recovery', () => {
  it('chooses the more frequent side from a sufficiently large recent sample', () => {
    expect(selectClassicBotRecoveryContract([...Array(45).fill(2), ...Array(35).fill(8)])).toBe('DIGITUNDER');
    expect(selectClassicBotRecoveryContract([...Array(35).fill(2), ...Array(45).fill(8)])).toBe('DIGITOVER');
    expect(selectClassicBotRecoveryContract([...Array(40).fill(2), ...Array(40).fill(8)])).toBeNull();
    expect(selectClassicBotRecoveryContract([1, 2, 3])).toBeNull();
  });

  it('freezes only a valid fresh recovery signal', () => {
    expect(createClassicBotRecoverySignal(4, 1_800_000_000, 'DIGITUNDER')).toEqual({
      digit: 4, epoch: 1_800_000_000, contractType: 'DIGITUNDER', target: 5,
    });
    expect(createClassicBotRecoverySignal(10, 1_800_000_000, 'DIGITOVER')).toBeNull();
    expect(createClassicBotRecoverySignal(4, 0, 'DIGITUNDER')).toBeNull();
  });

  it('rejects stale or duplicate recovery tick purchases', () => {
    const signal = createClassicBotRecoverySignal(3, 1_800_000_000, 'DIGITUNDER')!;
    const valid = { signal, latestDigit: 3, latestEpoch: signal.epoch, lastExecutedEpoch: null };
    expect(canExecuteClassicBotRecoveryPurchase(valid)).toBe(true);
    expect(canExecuteClassicBotRecoveryPurchase({ ...valid, latestEpoch: signal.epoch + 1 })).toBe(false);
    expect(canExecuteClassicBotRecoveryPurchase({ ...valid, lastExecutedEpoch: signal.epoch })).toBe(false);
  });

  it('accepts only matching barrier-5 proposals and buy confirmations', () => {
    const proposal = {
      proposalId: 'proposal-5', target: 5, barrier: 5, contractType: 'DIGITUNDER',
      expectedContractType: 'DIGITUNDER' as const, symbol: '1HZ10V', expectedSymbol: '1HZ10V',
      signalDigit: 3, latestDigit: 3, latestEpoch: 1_800_000_000, signalEpoch: 1_800_000_000,
      responseAgeMs: 120, ask: 0.35, minStake: 0.01, maxStake: 0.35, payout: 0.62, balance: 20,
    };
    expect(validateClassicBotRecoveryProposal(proposal)).toBe(true);
    expect(validateClassicBotRecoveryProposal({ ...proposal, barrier: 4 })).toBe(false);
    expect(validateClassicBotRecoveryProposal({ ...proposal, contractType: 'DIGITOVER' })).toBe(false);
    const buy = { contractId: 123, target: 5, signalDigit: 3, contractType: 'DIGITUNDER', hasProposal: true, barrier: 5 };
    expect(isValidClassicBotRecoveryBuyConfirmation(buy)).toBe(true);
    expect(isValidClassicBotRecoveryBuyConfirmation({ ...buy, barrier: 4 })).toBe(false);
    expect(isValidClassicBotRecoveryBuyConfirmation({ ...buy, contractType: 'DIGITDIFF' })).toBe(false);
  });
});
