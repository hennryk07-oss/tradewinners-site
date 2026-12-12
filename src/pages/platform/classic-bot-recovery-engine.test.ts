import { canExecuteClassicBotRecoveryPurchase, createClassicBotRecoverySignal, isValidClassicBotRecoveryBuyConfirmation, selectClassicBotRecoveryContract, validateClassicBotRecoveryProposal } from './classic-bot-recovery-engine';

describe('Classic Bot Over 2 / Under 8 loss recovery', () => {
  it('selects a recovery side immediately from available recent digits', () => {
    expect(selectClassicBotRecoveryContract([...Array(70).fill(1), ...Array(10).fill(9)])).toBe('DIGITUNDER');
    expect(selectClassicBotRecoveryContract([...Array(10).fill(1), ...Array(70).fill(9)])).toBe('DIGITOVER');
    expect(selectClassicBotRecoveryContract([...Array(40).fill(4), ...Array(40).fill(5)])).toBe('DIGITUNDER');
    expect(selectClassicBotRecoveryContract([1, 2, 3])).toBe('DIGITUNDER');
  });
  it('freezes exact recovery barriers for the selected contract', () => {
    expect(createClassicBotRecoverySignal(4, 1_800_000_000, 'DIGITUNDER')).toEqual({ digit: 4, epoch: 1_800_000_000, contractType: 'DIGITUNDER', target: 8 });
    expect(createClassicBotRecoverySignal(4, 1_800_000_000, 'DIGITOVER')).toEqual({ digit: 4, epoch: 1_800_000_000, contractType: 'DIGITOVER', target: 2 });
    expect(createClassicBotRecoverySignal(10, 1_800_000_000, 'DIGITOVER')).toBeNull();
  });
  it('rejects stale and duplicate recovery tick purchases', () => {
    const signal = createClassicBotRecoverySignal(3, 1_800_000_000, 'DIGITUNDER')!;
    const valid = { signal, latestDigit: 3, latestEpoch: signal.epoch, lastExecutedEpoch: null };
    expect(canExecuteClassicBotRecoveryPurchase(valid)).toBe(true);
    expect(canExecuteClassicBotRecoveryPurchase({ ...valid, latestEpoch: signal.epoch + 1 })).toBe(false);
    expect(canExecuteClassicBotRecoveryPurchase({ ...valid, lastExecutedEpoch: signal.epoch })).toBe(false);
  });
  it('accepts only matching Over 2 and Under 8 proposals and confirmations', () => {
    for (const contractType of ['DIGITUNDER', 'DIGITOVER'] as const) {
      const target = contractType === 'DIGITUNDER' ? 8 : 2;
      const proposal = { proposalId: 'p-'+target, target, barrier: target, contractType, expectedContractType: contractType,
        symbol: '1HZ10V', expectedSymbol: '1HZ10V', signalDigit: 3, latestDigit: 3, latestEpoch: 1_800_000_000,
        signalEpoch: 1_800_000_000, responseAgeMs: 120, ask: 0.35, minStake: 0.01, maxStake: 0.35, payout: 0.62, balance: 20 };
      expect(validateClassicBotRecoveryProposal(proposal)).toBe(true);
      expect(validateClassicBotRecoveryProposal({ ...proposal, barrier: 5 })).toBe(false);
      const buy = { contractId: 123, target, signalDigit: 3, contractType, hasProposal: true, barrier: target };
      expect(isValidClassicBotRecoveryBuyConfirmation(buy)).toBe(true);
      expect(isValidClassicBotRecoveryBuyConfirmation({ ...buy, barrier: 5 })).toBe(false);
    }
  });
});
