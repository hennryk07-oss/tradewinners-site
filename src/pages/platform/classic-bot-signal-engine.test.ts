import { ClassicBotEntryRotation, canExecuteOver2Purchase, createOver2ExecutionSignal, isOver2TriggerDigit, isValidOver2BuyConfirmation, recognizeLastDigit, resolveTickPipSize, validateOver2Proposal } from './classic-bot-signal-engine';
import { isClassicBotContractAllowed } from '@/trading/classic-bot-contract-policy';

describe('Classic Bot rotating Over 2 execution pipeline', () => {
  it('resolves quote precision and recognizes final digits', () => {
    expect(resolveTickPipSize(3, 2)).toBe(3);
    expect(resolveTickPipSize(undefined, 2)).toBe(2);
    expect(resolveTickPipSize(undefined, null)).toBeNull();
    expect(recognizeLastDigit(123.45, 2)).toBe(5);
    expect(recognizeLastDigit(Number.NaN, 2)).toBeNull();
  });
  it('rotates entry digits 1, 4 and 7 after every two wins', () => {
    const rotation = new ClassicBotEntryRotation();
    expect(rotation.currentEntryDigit).toBe(1);
    expect(rotation.accepts(4)).toBe(false);
    expect(rotation.accepts(1)).toBe(true);
    rotation.recordOutcome(true);
    expect(rotation.currentEntryDigit).toBe(1);
    rotation.recordOutcome(true);
    expect(rotation.currentEntryDigit).toBe(4);
    rotation.recordOutcome(false);
    expect(rotation.currentEntryDigit).toBe(4);
    rotation.recordOutcome(true);
    rotation.recordOutcome(true);
    expect(rotation.currentEntryDigit).toBe(7);
    rotation.recordOutcome(true); rotation.recordOutcome(true);
    expect(rotation.currentEntryDigit).toBe(1);
  });
  it('allows only Over 2 and Under 8 contract barriers', () => {
    expect(isClassicBotContractAllowed('DIGITOVER', 2)).toBe(true);
    expect(isClassicBotContractAllowed('DIGITUNDER', 8)).toBe(true);
    expect(isClassicBotContractAllowed('DIGITUNDER', 2)).toBe(false);
    expect(isClassicBotContractAllowed('DIGITOVER', 5)).toBe(false);
    expect(isClassicBotContractAllowed('DIGITDIFF', 9)).toBe(false);
  });
  it('freezes only fresh rotating entry digits for Over 2', () => {
    for (const digit of [1, 4, 7]) expect(isOver2TriggerDigit(digit)).toBe(true);
    for (const digit of [0, 2, 3, 5, 6, 8, 9, 10, -1, null, undefined]) expect(isOver2TriggerDigit(digit)).toBe(false);
    expect(createOver2ExecutionSignal(1, 1_800_000_000)).toEqual({ digit: 1, epoch: 1_800_000_000, contractType: 'DIGITOVER', target: 2 });
    expect(createOver2ExecutionSignal(9, 1_800_000_000)).toBeNull();
  });
  it('rejects stale and duplicate entry ticks', () => {
    const signal = createOver2ExecutionSignal(4, 1_800_000_000)!;
    const valid = { signal, latestDigit: 4, latestEpoch: signal.epoch, lastExecutedEpoch: null };
    expect(canExecuteOver2Purchase(valid)).toBe(true);
    expect(canExecuteOver2Purchase({ ...valid, latestEpoch: signal.epoch + 1 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, lastExecutedEpoch: signal.epoch })).toBe(false);
  });
  it('validates matching Over 2 proposals and buy confirmations', () => {
    const proposal = { proposalId: 'p-2', target: 2, barrier: 2, contractType: 'DIGITOVER', symbol: '1HZ10V', expectedSymbol: '1HZ10V',
      signalDigit: 1, latestDigit: 1, latestEpoch: 1_800_000_000, signalEpoch: 1_800_000_000, responseAgeMs: 120,
      ask: 0.35, minStake: 0.01, maxStake: 0.35, payout: 0.62, balance: 20 };
    expect(validateOver2Proposal(proposal)).toBe(true);
    expect(validateOver2Proposal({ ...proposal, barrier: 8 })).toBe(false);
    expect(validateOver2Proposal({ ...proposal, latestDigit: 4 })).toBe(false);
    const buy = { contractId: 123, target: 2, signalDigit: 1, contractType: 'DIGITOVER', hasProposal: true, barrier: 2 };
    expect(isValidOver2BuyConfirmation(buy)).toBe(true);
    expect(isValidOver2BuyConfirmation({ ...buy, barrier: 8 })).toBe(false);
  });
});
