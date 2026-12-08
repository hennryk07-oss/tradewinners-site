import {
  analyzeOddContractTarget,
  canExecuteOddPurchase,
  createOddExecutionSignal,
  isOddDigit,
  isValidOddBuyConfirmation,
  recognizeLastDigit,
  validateOddProposal,
} from './classic-bot-signal-engine';

const qualifyingHistory = Array.from({ length: 200 }, (_, index) => index % 10 < 6 ? 1 : 2);

describe('Classic Bot background odd-only execution pipeline', () => {
  it('recognizes the final quote digit using the market pip size', () => {
    expect(recognizeLastDigit(123.45, 2)).toBe(5);
    expect(recognizeLastDigit(123, 0)).toBe(3);
    expect(recognizeLastDigit(Number.NaN, 2)).toBeNull();
    expect(recognizeLastDigit(123.45, -1)).toBeNull();
  });

  it('allows only 1, 3, 5, 7 and 9 through the odd restriction', () => {
    for (const digit of [1, 3, 5, 7, 9]) expect(isOddDigit(digit)).toBe(true);
    for (const digit of [0, 2, 4, 6, 8, null, undefined]) expect(isOddDigit(digit)).toBe(false);
  });

  it('summarizes available 50/100/200 windows without delaying a live odd signal', () => {
    const analysis = analyzeOddContractTarget(qualifyingHistory);
    expect(analysis).not.toBeNull();
    expect(analysis?.contractType).toBe('DIGITODD');
    expect(analysis?.target).toBe('ODD');
    expect(analysis?.windowsSupported).toBe(3);
    expect(analysis?.observations).toBe(200);
  });

  it('does not create a signal from an even live digit or invalid tick epoch', () => {
    expect(createOddExecutionSignal(2, 1_700_000_000, qualifyingHistory)).toBeNull();
    expect(createOddExecutionSignal(9, 0, qualifyingHistory)).toBeNull();
  });

  it('creates an immediate odd-only execution signal for a qualifying live odd tick', () => {
    const signal = createOddExecutionSignal(7, 1_700_000_000, qualifyingHistory);
    expect(signal).not.toBeNull();
    expect(signal?.digit).toBe(7);
    expect(signal?.contractType).toBe('DIGITODD');
    expect(signal?.target).toBe('ODD');
  });

  it('does not wait for 200 historical ticks or block an odd digit on balanced history', () => {
    expect(analyzeOddContractTarget([])).toBeNull();
    expect(analyzeOddContractTarget([1])?.observations).toBe(1);
    expect(createOddExecutionSignal(9, 1_700_000_000, [0, 2, 4, 6, 8])).not.toBeNull();
  });

  it('rechecks the odd digit and same live tick immediately before purchase', () => {
    const signal = createOddExecutionSignal(7, 1_700_000_000, qualifyingHistory)!;
    const valid = {
      signal,
      latestDigit: 7,
      latestEpoch: 1_700_000_000,
      lastExecutedEpoch: null,
    };
    expect(canExecuteOddPurchase(valid)).toBe(true);
    expect(canExecuteOddPurchase({ ...valid, latestDigit: 8 })).toBe(false);
    expect(canExecuteOddPurchase({ ...valid, latestEpoch: 1_700_000_001 })).toBe(false);
    expect(canExecuteOddPurchase({ ...valid, lastExecutedEpoch: 1_700_000_000 })).toBe(false);
  });
  it('validates a fresh DIGITODD proposal for the same odd tick and selected market', () => {
    const valid = {
      proposalId: 'proposal-odd-1',
      target: 'ODD',
      contractType: 'DIGITODD',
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
    expect(validateOddProposal(valid)).toBe(true);
    expect(validateOddProposal({ ...valid, signalDigit: 8 })).toBe(false);
    expect(validateOddProposal({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(validateOddProposal({ ...valid, latestEpoch: 1_700_000_001 })).toBe(false);
    expect(validateOddProposal({ ...valid, responseAgeMs: 1600 })).toBe(false);
    expect(validateOddProposal({ ...valid, symbol: 'R_100' })).toBe(false);
  });

  it('accepts only a confirmed DIGITODD contract with an odd signal and proposal', () => {
    const valid = {
      contractId: 123456,
      target: 'ODD',
      signalDigit: 9,
      contractType: 'DIGITODD',
      hasProposal: true,
    };
    expect(isValidOddBuyConfirmation(valid)).toBe(true);
    expect(isValidOddBuyConfirmation({ ...valid, signalDigit: 2 })).toBe(false);
    expect(isValidOddBuyConfirmation({ ...valid, contractType: 'DIGITMATCH' })).toBe(false);
    expect(isValidOddBuyConfirmation({ ...valid, hasProposal: false })).toBe(false);
    expect(isValidOddBuyConfirmation({ ...valid, contractId: 0 })).toBe(false);
  });

  it('simulates the complete live odd tick → target → Deriv quote → guarded buy confirmation path', () => {
    const liveQuote = 123.47;
    const pipSize = 2;
    const epoch = 1_700_000_001;
    const digit = recognizeLastDigit(liveQuote, pipSize);
    expect(digit).toBe(7);

    const signal = createOddExecutionSignal(digit!, epoch, [...qualifyingHistory, digit!]);
    expect(signal).not.toBeNull();

    const proposalAccepted = validateOddProposal({
      proposalId: 'mock-deriv-proposal',
      target: signal!.target,
      contractType: 'DIGITODD',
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

    const purchaseAllowed = canExecuteOddPurchase({
      signal: signal!,
      latestDigit: digit,
      latestEpoch: epoch,
      lastExecutedEpoch: null,
    });
    expect(purchaseAllowed).toBe(true);

    const derivBuyConfirmed = isValidOddBuyConfirmation({
      contractId: 987654321,
      target: signal!.target,
      signalDigit: digit!,
      contractType: 'DIGITODD',
      hasProposal: true,
    });
    expect(derivBuyConfirmed).toBe(true);
  });

});
