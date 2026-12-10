export type Over2ExecutionSignal = {
  digit: number;
  epoch: number;
  contractType: 'DIGITOVER';
  target: 2;
};

/** A valid Deriv last digit is an integer from 0 through 9. */
export function isValidLastDigit(digit: number | null | undefined): digit is number {
  return typeof digit === 'number' && Number.isInteger(digit) && digit >= 0 && digit <= 9;
}

/** Classic Bot now uses only a fresh live digit 1 as the entry trigger for Digit Over 2. */
export function isOver2TriggerDigit(digit: number | null | undefined): digit is number {
  return isValidLastDigit(digit) && digit === 1;
}

/** Prefer Deriv's authoritative pip_size; fall back only to cached market-history precision. */
export function resolveTickPipSize(tickPipSize: unknown, historyPipSize: number | null): number | null {
  const live = Number(tickPipSize);
  if (tickPipSize !== undefined && tickPipSize !== null && Number.isInteger(live) && live >= 0 && live <= 10) return live;
  return Number.isInteger(historyPipSize) && historyPipSize !== null && historyPipSize >= 0 && historyPipSize <= 10
    ? historyPipSize
    : null;
}

/** Derive the final displayed quote digit using Deriv's market precision. */
export function recognizeLastDigit(quote: number, pipSize: number): number | null {
  if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const digit = Number(quote.toFixed(pipSize).replace('.', '').slice(-1));
  return isValidLastDigit(digit) ? digit : null;
}

/** Freeze the Over 2 contract after a qualifying live tick; the barrier is always 3. */
export function createOver2ExecutionSignal(digit: number, epoch: number): Over2ExecutionSignal | null {
  if (!isOver2TriggerDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  return { digit, epoch, contractType: 'DIGITOVER', target: 2 };
}

/** Recheck the exact qualifying tick and prevent duplicate purchases for its epoch. */
export function canExecuteOver2Purchase(input: {
  signal: Over2ExecutionSignal;
  latestDigit: number | null;
  latestEpoch: number | null;
  lastExecutedEpoch: number | null;
}): boolean {
  const { signal, latestDigit, latestEpoch, lastExecutedEpoch } = input;
  return signal.contractType === 'DIGITOVER'
    && signal.target === 2
    && isOver2TriggerDigit(signal.digit)
    && latestDigit === signal.digit
    && isOver2TriggerDigit(latestDigit)
    && latestEpoch === signal.epoch
    && lastExecutedEpoch !== signal.epoch;
}

/** Validate a fresh Deriv Digit Over quote for the fixed barrier 3 and trigger digit 1. */
export function validateOver2Proposal(input: {
  proposalId: unknown;
  target: number;
  barrier: number;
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
    && input.target === 2
    && input.barrier === 2
    && isOver2TriggerDigit(input.signalDigit)
    && input.latestDigit === input.signalDigit
    && input.contractType === 'DIGITOVER'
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

/** Accept only Deriv's confirmed Digit Over purchase for barrier 3 and trigger digit 1. */
export function isValidOver2BuyConfirmation(input: {
  contractId: number;
  target: number;
  signalDigit: number;
  contractType: string | undefined;
  hasProposal: boolean;
  barrier?: unknown;
}): boolean {
  return Number.isSafeInteger(input.contractId)
    && input.contractId > 0
    && input.target === 2
    && isOver2TriggerDigit(input.signalDigit)
    && input.contractType === 'DIGITOVER'
    && (input.barrier === undefined || input.barrier === null || String(input.barrier) === '2')
    && input.hasProposal;
}
