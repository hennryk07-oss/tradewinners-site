export type OddDigit = 1 | 3 | 5 | 7 | 9;

export type OddContractTarget = {
  contractType: 'DIGITODD';
  target: 'ODD';
  observations: number;
  oddHits: number;
  oddRate: number;
  lowerBound: number;
  windowsSupported: number;
};

export type OddExecutionSignal = {
  digit: OddDigit;
  epoch: number;
  contractType: 'DIGITODD';
  target: 'ODD';
  analysis: OddContractTarget;
};

/** Live Tick Fetching -> Last Digit Recognition. */
export function recognizeLastDigit(quote: number, pipSize: number): number | null {
  if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const digit = Number(quote.toFixed(pipSize).replace('.', '').slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
}

/** Odd Digit Detection + Odd-Only Restriction. Even digits always fail this gate. */
export function isOddDigit(digit: number | null | undefined): digit is OddDigit {
  return digit === 1 || digit === 3 || digit === 5 || digit === 7 || digit === 9;
}

function wilsonLowerBound(hits: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96;
  const p = hits / observations;
  const z2 = z * z;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / (1 + z2 / observations));
}

const WINDOWS = [50, 100, 200] as const;

/**
 * Sniper Analysis + Sniper Target Analysis for Deriv DIGITODD.
 * This bounded calculation checks rolling 50/100/200-tick parity windows.
 * It stands aside unless all windows show an above-even odd frequency and
 * the 200-tick Wilson lower confidence bound is above 50%.
 * Historical frequency is not a guarantee about the next independent tick.
 */
export function analyzeOddContractTarget(history: number[]): OddContractTarget | null {
  const clean = history
    .filter(value => Number.isInteger(value) && value >= 0 && value <= 9)
    .slice(-2000);
  if (clean.length < 200) return null;

  let widestObservations = 0;
  let widestOddHits = 0;
  let windowsSupported = 0;

  for (const windowSize of WINDOWS) {
    const window = clean.slice(-windowSize);
    if (window.length !== windowSize) continue;
    const oddHits = window.reduce((total, digit) => total + (digit % 2 === 1 ? 1 : 0), 0);
    if (oddHits / window.length > 0.5) windowsSupported += 1;
    if (windowSize === 200) {
      widestObservations = window.length;
      widestOddHits = oddHits;
    }
  }

  const lowerBound = wilsonLowerBound(widestOddHits, widestObservations);
  const oddRate = widestObservations ? widestOddHits / widestObservations : 0;
  if (windowsSupported !== 3 || widestObservations !== 200 || lowerBound <= 0.5) return null;

  return {
    contractType: 'DIGITODD',
    target: 'ODD',
    observations: widestObservations,
    oddHits: widestOddHits,
    oddRate,
    lowerBound,
    windowsSupported,
  };
}

/** Instant Signal Engine: an odd live digit plus a qualified sniper target. */
export function createOddExecutionSignal(
  digit: number,
  epoch: number,
  history: number[],
): OddExecutionSignal | null {
  if (!isOddDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  const analysis = analyzeOddContractTarget(history);
  if (!analysis) return null;
  return { digit, epoch, contractType: 'DIGITODD', target: 'ODD', analysis };
}

/**
 * Final Odd-Only Restriction + Duplicate Protection immediately before BUY.
 * A signal is executable only while its original odd tick is still the latest
 * live tick and that tick has not already triggered a purchase.
 */
export function canExecuteOddPurchase(input: {
  signal: OddExecutionSignal;
  latestDigit: number | null;
  latestEpoch: number | null;
  lastExecutedEpoch: number | null;
}): boolean {
  const { signal, latestDigit, latestEpoch, lastExecutedEpoch } = input;
  return signal.contractType === 'DIGITODD'
    && signal.target === 'ODD'
    && isOddDigit(signal.digit)
    && latestDigit === signal.digit
    && latestEpoch === signal.epoch
    && lastExecutedEpoch !== signal.epoch;
}

/** Validate the Deriv quote response immediately before the buy stage. */
export function validateOddProposal(input: {
  proposalId: unknown;
  target: string | undefined;
  contractType: string;
  symbol: string;
  expectedSymbol: string;
  signalDigit: number;
  latestDigit: number | null;
  latestEpoch: number | null;
  signalEpoch: number;
  responseAgeMs: number;
  ask: number;
  minStake: number;
  maxStake: number;
  payout: number;
  balance: number | null;
}): boolean {
  return !!input.proposalId
    && input.target === 'ODD'
    && isOddDigit(input.signalDigit)
    && input.latestDigit === input.signalDigit
    && input.contractType === 'DIGITODD'
    && input.symbol === input.expectedSymbol
    && Number.isFinite(input.ask)
    && input.ask >= input.minStake
    && input.ask <= input.maxStake + 0.000001
    && Number.isFinite(input.payout)
    && input.payout > input.ask
    && input.responseAgeMs >= 0
    && input.responseAgeMs <= 1500
    && input.latestEpoch === input.signalEpoch
    && (input.balance === null || input.ask <= input.balance);
}

/** Contract Confirmation Engine: accept only a real Deriv DIGITODD buy ID. */
export function isValidOddBuyConfirmation(input: {
  contractId: number;
  target: string | undefined;
  signalDigit: number;
  contractType: string | undefined;
  hasProposal: boolean;
}): boolean {
  return Number.isSafeInteger(input.contractId)
    && input.contractId > 0
    && input.target === 'ODD'
    && isOddDigit(input.signalDigit)
    && input.contractType === 'DIGITODD'
    && input.hasProposal;
}
