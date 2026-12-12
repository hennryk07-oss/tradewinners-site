import { extractFinalDigit } from '@/trading/central-tick-intelligence';
import { CLASSIC_BOT_BARRIER, CLASSIC_BOT_CONTRACT_TYPE, isClassicBotContractAllowed } from '@/trading/classic-bot-contract-policy';

export type Over2ExecutionSignal = {
  digit: number;
  epoch: number;
  contractType: typeof CLASSIC_BOT_CONTRACT_TYPE;
  target: number;
};

/** A valid Deriv last digit is an integer from 0 through 9. */
export function isValidLastDigit(digit: number | null | undefined): digit is number {
  return typeof digit === 'number' && Number.isInteger(digit) && digit >= 0 && digit <= 9;
}

/** Classic Bot sniper entry filter: only a fresh last digit 9 qualifies. */
export function isOver2TriggerDigit(digit: number | null | undefined, entryDigit = 1): digit is number {
  return isValidLastDigit(digit) && digit === entryDigit && [1, 4, 7].includes(entryDigit);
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
  const digit = extractFinalDigit(quote, pipSize);
  return isValidLastDigit(digit) ? digit : null;
}

/** Freeze one fresh trigger while the contract remains permanently DIGITDIFF / barrier 9. */
export function createOver2ExecutionSignal(digit: number, epoch: number, entryDigit = 1): Over2ExecutionSignal | null {
  if (!isOver2TriggerDigit(digit, entryDigit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  return { digit, epoch, contractType: CLASSIC_BOT_CONTRACT_TYPE, target: entryDigit };
}

/** Recheck the exact qualifying tick and prevent duplicate purchases for its epoch. */
export function canExecuteOver2Purchase(input: {
  signal: Over2ExecutionSignal;
  latestDigit: number | null;
  latestEpoch: number | null;
  lastExecutedEpoch: number | null;
}): boolean {
  const { signal, latestDigit, latestEpoch, lastExecutedEpoch } = input;
  return isClassicBotContractAllowed(signal.contractType, signal.target)
    && isOver2TriggerDigit(signal.digit, signal.target)
    && latestDigit === signal.digit
    && isValidLastDigit(latestDigit)
    && latestEpoch === signal.epoch
    && lastExecutedEpoch !== signal.epoch;
}

/** Validate Deriv's quote, fixed contract, market, payout and signal freshness. */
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
    && isClassicBotContractAllowed(input.contractType, input.barrier)
    && input.target === input.barrier && isOver2TriggerDigit(input.signalDigit, input.target)
    && input.latestDigit === input.signalDigit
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

/** Accept only a confirmed DIGITDIFF / barrier 9 purchase. */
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
    && input.target === Number(input.barrier ?? input.target) && isOver2TriggerDigit(input.signalDigit, input.target)
    && isClassicBotContractAllowed(input.contractType, input.barrier ?? input.target)
    && input.hasProposal;
}

// Differs 9 public names used by the dashboard; legacy exports remain for compatibility.
export {
  isOver2TriggerDigit as isDiffers9TriggerDigit,
  createOver2ExecutionSignal as createDiffers9ExecutionSignal,
  canExecuteOver2Purchase as canExecuteDiffers9Purchase,
  validateOver2Proposal as validateDiffers9Proposal,
  isValidOver2BuyConfirmation as isValidDiffers9BuyConfirmation,
};
export type Differs9ExecutionSignal = Over2ExecutionSignal;
