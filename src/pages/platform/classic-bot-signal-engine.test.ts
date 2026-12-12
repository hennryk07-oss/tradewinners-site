import {
  canExecuteOver2Purchase, createOver2ExecutionSignal, isOver2TriggerDigit,
  isValidOver2BuyConfirmation, recognizeLastDigit, resolveTickPipSize, validateOver2Proposal,
} from './classic-bot-signal-engine';
import { isClassicBotContractAllowed } from '@/trading/classic-bot-contract-policy';

describe('Classic Bot fixed Digit Differs 9 execution pipeline', () => {
  it('uses Deriv tick precision or cached history precision without guessing', () => {
    expect(resolveTickPipSize(3, 2)).toBe(3);
    expect(resolveTickPipSize(undefined, 2)).toBe(2);
    expect(resolveTickPipSize(null, 0)).toBe(0);
    expect(resolveTickPipSize(undefined, null)).toBeNull();
    expect(resolveTickPipSize(11, null)).toBeNull();
  });

  it('recognizes the final quote digit using market pip size', () => {
    expect(recognizeLastDigit(123.45, 2)).toBe(5);
    expect(recognizeLastDigit(123, 0)).toBe(3);
    expect(recognizeLastDigit(Number.NaN, 2)).toBeNull();
    expect(recognizeLastDigit(123.45, -1)).toBeNull();
  });

  it('locks only DIGITDIFF with barrier 9; rejects DIGITUNDER and every other barrier', () => {
    expect(isClassicBotContractAllowed('DIGITDIFF', 9)).toBe(true);
    expect(isClassicBotContractAllowed('DIGITUNDER', 2)).toBe(false);
    expect(isClassicBotContractAllowed('DIGITUNDER', 5)).toBe(true);
    expect(isClassicBotContractAllowed('DIGITOVER', 5)).toBe(true);
    expect(isClassicBotContractAllowed('DIGITOVER', 6)).toBe(false);
    for (const barrier of [0, 1, 2, 3, 4, 5, 6, 7, 8, '3', '09', '9.0', 9.01, null, undefined]) {
      expect(isClassicBotContractAllowed('DIGITDIFF', barrier)).toBe(false);
    }
    expect(isClassicBotContractAllowed('DIGITMATCH', 2)).toBe(false);
  });

  it('accepts only fresh entry digit 9 without changing the fixed contract', () => {
    for (const digit of [9]) expect(isOver2TriggerDigit(digit)).toBe(true);
    for (const digit of [0, 1, 2, 10, -1, null, undefined]) expect(isOver2TriggerDigit(digit)).toBe(false);
    expect(createOver2ExecutionSignal(8, 1_800_000_000)).toBeNull();
    expect(createOver2ExecutionSignal(9, 1_800_000_000)).toEqual({ digit: 9, epoch: 1_800_000_000, contractType: 'DIGITDIFF', target: 9 });
    expect(createOver2ExecutionSignal(1, 0)).toBeNull();
  });

  it('rechecks the exact qualifying tick and prevents duplicate epoch purchases', () => {
    const signal = createOver2ExecutionSignal(9, 1_800_000_000)!;
    const valid = { signal, latestDigit: 9, latestEpoch: signal.epoch, lastExecutedEpoch: null };
    expect(canExecuteOver2Purchase(valid)).toBe(true);
    expect(canExecuteOver2Purchase({ ...valid, latestDigit: 3 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, latestEpoch: signal.epoch + 1 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, lastExecutedEpoch: signal.epoch })).toBe(false);
  });

  it('accepts only a fresh DIGITDIFF barrier-9 proposal with valid payout and signal', () => {
    const valid = {
      proposalId: 'proposal-differs-9', target: 9, barrier: 9, contractType: 'DIGITDIFF',
      symbol: '1HZ10V', expectedSymbol: '1HZ10V', signalDigit: 9, latestDigit: 9,
      latestEpoch: 1_800_000_000, signalEpoch: 1_800_000_000, responseAgeMs: 120,
      ask: 0.35, minStake: 0.35, maxStake: 0.35, payout: 0.62, balance: 20,
    };
    expect(validateOver2Proposal(valid)).toBe(true);
    expect(validateOver2Proposal({ ...valid, target: 8, barrier: 8 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, barrier: 3 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, contractType: 'DIGITUNDER' })).toBe(false);
    expect(validateOver2Proposal({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(validateOver2Proposal({ ...valid, latestDigit: 8 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, responseAgeMs: 1600 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, symbol: 'R_100' })).toBe(false);
  });

  it('accepts only a confirmed Digit Over 2 purchase', () => {
    const valid = { contractId: 123456, target: 9, signalDigit: 9, contractType: 'DIGITDIFF', hasProposal: true, barrier: 9 };
    expect(isValidOver2BuyConfirmation(valid)).toBe(true);
    expect(isValidOver2BuyConfirmation({ ...valid, target: 3 })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, contractType: 'DIGITUNDER' })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, barrier: 3 })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, hasProposal: false })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, contractId: 0 })).toBe(false);
  });
});
