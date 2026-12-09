import {
  canExecuteMatchPurchase,
  createMatchExecutionSignal,
  isMatchDigit,
  isValidMatchBuyConfirmation,
  predictMatchDigit,
  recognizeLastDigit,
  resolveTickPipSize,
  validateMatchProposal,
} from './classic-bot-signal-engine';

const qualifyingHistory: number[] = [];
for (let index = 0; index < 40; index += 1) qualifyingHistory.push(7, 5, 2);
qualifyingHistory.push(7);

describe('Classic Bot 0–9 Digit Match execution pipeline', () => {
  it('uses Deriv tick precision or the cached history precision without guessing', () => {
    expect(resolveTickPipSize(3, 2)).toBe(3);
    expect(resolveTickPipSize(undefined, 2)).toBe(2);
    expect(resolveTickPipSize(null, 0)).toBe(0);
    expect(resolveTickPipSize(undefined, null)).toBeNull();
    expect(resolveTickPipSize(11, null)).toBeNull();
  });

  it('recognizes the final quote digit using the market pip size', () => {
    expect(recognizeLastDigit(123.45, 2)).toBe(5);
    expect(recognizeLastDigit(123, 0)).toBe(3);
    expect(recognizeLastDigit(Number.NaN, 2)).toBeNull();
    expect(recognizeLastDigit(123.45, -1)).toBeNull();
  });

  it('permits every match target from 0 through 9', () => {
    for (const digit of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) expect(isMatchDigit(digit)).toBe(true);
    for (const digit of [10, -1, null, undefined]) expect(isMatchDigit(digit)).toBe(false);
  });

  it('selects the strongest qualified next-digit target from the current live-digit context', () => {
    const prediction = predictMatchDigit(qualifyingHistory);
    expect(prediction).not.toBeNull();
    expect(prediction?.contractType).toBe('DIGITMATCH');
    expect(prediction?.contextDigit).toBe(7);
    expect(prediction?.target).toBe(5);
    expect(prediction?.observations).toBe(40);
    expect(prediction?.hits).toBe(40);
    expect(prediction?.lowerBound).toBeGreaterThan(0.125);
  });

  it('accepts 0 and 1 as live contexts and match barriers', () => {
    const historyForZero = Array.from({ length: 10 }, () => [0, 3, 4]).flat().concat(0);
    const historyForOne = Array.from({ length: 10 }, () => [1, 6, 2]).flat().concat(1);
    expect(predictMatchDigit(historyForZero)?.target).toBe(3);
    expect(predictMatchDigit(historyForOne)?.target).toBe(6);
    expect(createMatchExecutionSignal(0, 1_700_000_000, historyForZero)).not.toBeNull();
    expect(createMatchExecutionSignal(1, 1_700_000_000, historyForOne)).not.toBeNull();
  });

  it('does not create a signal when history is insufficient or eligible transitions are absent', () => {
    expect(predictMatchDigit([7, 5, 2, 7])).toBeNull();
    const insufficientContext = Array.from({ length: 60 }, (_, index) => index % 10);
    expect(predictMatchDigit(insufficientContext)).toBeNull();
  });

  it('creates a fresh Digit Match signal with a specific AI-selected target', () => {
    const signal = createMatchExecutionSignal(7, 1_700_000_000, qualifyingHistory);
    expect(signal).not.toBeNull();
    expect(signal?.digit).toBe(7);
    expect(signal?.target).toBe(5);
    expect(signal?.contractType).toBe('DIGITMATCH');
  });

  it('rechecks eligible live digit, exact tick and duplicate protection before purchase', () => {
    const signal = createMatchExecutionSignal(7, 1_700_000_000, qualifyingHistory)!;
    const valid = {
      signal,
      latestDigit: 7,
      latestEpoch: 1_700_000_000,
      lastExecutedEpoch: null,
    };
    expect(canExecuteMatchPurchase(valid)).toBe(true);
    expect(canExecuteMatchPurchase({ ...valid, latestDigit: 1 })).toBe(false);
    expect(canExecuteMatchPurchase({ ...valid, latestDigit: 8 })).toBe(false);
    expect(canExecuteMatchPurchase({ ...valid, latestEpoch: 1_700_000_001 })).toBe(false);
    expect(canExecuteMatchPurchase({ ...valid, lastExecutedEpoch: 1_700_000_000 })).toBe(false);
  });

  it('validates a fresh Digit Match proposal for the exact selected barrier and market', () => {
    const valid = {
      proposalId: 'proposal-match-5',
      target: 5,
      barrier: 5,
      contractType: 'DIGITMATCH',
      symbol: '1HZ10V',
      expectedSymbol: '1HZ10V',
      signalDigit: 7,
      latestDigit: 7,
      latestEpoch: 1_700_000_000,
      signalEpoch: 1_700_000_000,
      responseAgeMs: 120,
      ask: 0.35,
      minStake: 0.35,
      maxStake: 0.35,
      payout: 0.62,
      balance: 20,
    };
    expect(validateMatchProposal(valid)).toBe(true);
    expect(validateMatchProposal({ ...valid, target: 10, barrier: 10 })).toBe(false);
    expect(validateMatchProposal({ ...valid, target: 0, barrier: 0 })).toBe(true);
    expect(validateMatchProposal({ ...valid, target: 1, barrier: 1 })).toBe(true);
    expect(validateMatchProposal({ ...valid, barrier: 4 })).toBe(false);
    expect(validateMatchProposal({ ...valid, contractType: 'DIGITODD' })).toBe(false);
    expect(validateMatchProposal({ ...valid, latestDigit: 1 })).toBe(false);
    expect(validateMatchProposal({ ...valid, latestEpoch: 1_700_000_001 })).toBe(false);
    expect(validateMatchProposal({ ...valid, responseAgeMs: 1600 })).toBe(false);
    expect(validateMatchProposal({ ...valid, symbol: 'R_100' })).toBe(false);
  });

  it('accepts only a confirmed Deriv Digit Match contract with eligible digits and proposal', () => {
    const valid = {
      contractId: 123456,
      target: 5,
      signalDigit: 7,
      contractType: 'DIGITMATCH',
      hasProposal: true,
    };
    expect(isValidMatchBuyConfirmation(valid)).toBe(true);
    expect(isValidMatchBuyConfirmation({ ...valid, target: 0 })).toBe(true);
    expect(isValidMatchBuyConfirmation({ ...valid, signalDigit: 0 })).toBe(true);
    expect(isValidMatchBuyConfirmation({ ...valid, target: 10 })).toBe(false);
    expect(isValidMatchBuyConfirmation({ ...valid, contractType: 'DIGITODD' })).toBe(false);
    expect(isValidMatchBuyConfirmation({ ...valid, hasProposal: false })).toBe(false);
    expect(isValidMatchBuyConfirmation({ ...valid, contractId: 0 })).toBe(false);
  });

  it('simulates the live tick → AI target → Deriv quote → guarded purchase confirmation path', () => {
    const liveQuote = 123.47;
    const pipSize = 2;
    const epoch = 1_700_000_001;
    const digit = recognizeLastDigit(liveQuote, pipSize);
    expect(digit).toBe(7);

    const signal = createMatchExecutionSignal(digit!, epoch, [...qualifyingHistory, digit!]);
    expect(signal).not.toBeNull();

    const proposalAccepted = validateMatchProposal({
      proposalId: 'mock-deriv-proposal',
      target: signal!.target,
      barrier: signal!.target,
      contractType: 'DIGITMATCH',
      symbol: '1HZ10V',
      expectedSymbol: '1HZ10V',
      signalDigit: digit!,
      latestDigit: digit,
      latestEpoch: epoch,
      signalEpoch: signal!.epoch,
      responseAgeMs: 80,
      ask: 0.35,
      minStake: 0.35,
      maxStake: 0.35,
      payout: 0.63,
      balance: 100,
    });
    expect(proposalAccepted).toBe(true);

    const purchaseAllowed = canExecuteMatchPurchase({
      signal: signal!,
      latestDigit: digit,
      latestEpoch: epoch,
      lastExecutedEpoch: null,
    });
    expect(purchaseAllowed).toBe(true);

    const derivBuyConfirmed = isValidMatchBuyConfirmation({
      contractId: 987654321,
      target: signal!.target,
      signalDigit: digit!,
      contractType: 'DIGITMATCH',
      hasProposal: true,
    });
    expect(derivBuyConfirmed).toBe(true);
  });
});
