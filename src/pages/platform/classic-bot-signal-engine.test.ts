import {
  canExecuteOver2Purchase,
  createOver2ExecutionSignal,
  isOver2TriggerDigit,
  isValidOver2BuyConfirmation,
  recognizeLastDigit,
  resolveTickPipSize,
  validateOver2Proposal,
} from './classic-bot-signal-engine';

describe('Classic Bot Digit Over 2 execution pipeline', () => {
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

  it('qualifies only trigger digit 1', () => {
    expect(isOver2TriggerDigit(2)).toBe(true);
    for (const digit of [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, -1, null, undefined]) expect(isOver2TriggerDigit(digit)).toBe(false);
  });

  it('creates a fixed barrier-3 Digit Over signal from a qualifying fresh tick', () => {
    for (const digit of [2]) {
      expect(createOver2ExecutionSignal(digit, 1_800_000_000)).toEqual({
        digit, epoch: 1_800_000_000, contractType: 'DIGITOVER', target: 2,
      });
    }
    expect(createOver2ExecutionSignal(3, 1_800_000_000)).toBeNull();
    expect(createOver2ExecutionSignal(7, 1_800_000_000)).toBeNull();
    expect(createOver2ExecutionSignal(9, 0)).toBeNull();
  });

  it('rechecks the exact qualifying tick and prevents duplicate epoch purchases', () => {
    const signal = createOver2ExecutionSignal(2, 1_800_000_000)!;
    const valid = { signal, latestDigit: 2, latestEpoch: signal.epoch, lastExecutedEpoch: null };
    expect(canExecuteOver2Purchase(valid)).toBe(true);
    expect(canExecuteOver2Purchase({ ...valid, latestDigit: 3 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, latestDigit: 8 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, latestEpoch: signal.epoch + 1 })).toBe(false);
    expect(canExecuteOver2Purchase({ ...valid, lastExecutedEpoch: signal.epoch })).toBe(false);
  });

  it('accepts only a fresh Digit Over quote for barrier 2 and an entry digit 1', () => {
    const valid = {
      proposalId: 'proposal-over-3',
      target: 2,
      barrier: 2,
      contractType: 'DIGITOVER',
      symbol: '1HZ10V',
      expectedSymbol: '1HZ10V',
      signalDigit: 2,
      latestDigit: 2,
      latestEpoch: 1_800_000_000,
      signalEpoch: 1_800_000_000,
      responseAgeMs: 120,
      ask: 0.35,
      minStake: 0.35,
      maxStake: 0.35,
      payout: 0.62,
      balance: 20,
    };
    expect(validateOver2Proposal(valid)).toBe(true);
    expect(validateOver2Proposal({ ...valid, target: 3, barrier: 3 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, barrier: 3 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, signalDigit: 2, latestDigit: 2 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(validateOver2Proposal({ ...valid, latestDigit: 8 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, latestEpoch: valid.signalEpoch + 1 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, responseAgeMs: 1600 })).toBe(false);
    expect(validateOver2Proposal({ ...valid, symbol: 'R_100' })).toBe(false);
  });

  it('accepts only a confirmed Digit Over 2 purchase', () => {
    const valid = {
      contractId: 123456,
      target: 2,
      signalDigit: 2,
      contractType: 'DIGITOVER',
      hasProposal: true,
      barrier: 2,
    };
    expect(isValidOver2BuyConfirmation(valid)).toBe(true);
    expect(isValidOver2BuyConfirmation({ ...valid, target: 4 })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, signalDigit: 3 })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, barrier: 3 })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, hasProposal: false })).toBe(false);
    expect(isValidOver2BuyConfirmation({ ...valid, contractId: 0 })).toBe(false);
  });
});
