import { isValidLastDigit } from './classic-bot-signal-engine';
import type { ClassicBotContractType } from '@/trading/classic-bot-contract-policy';

export type ClassicBotRecoverySignal = {
  digit: number;
  epoch: number;
  contractType: 'DIGITUNDER' | 'DIGITOVER';
  target: 2 | 8;
};

/**
 * Chooses the side with the stronger observed frequency in the latest 80 ticks.
 * This is a descriptive filter, not a prediction or guarantee. Ties/weak samples
 * deliberately produce no trade.
 */
export function selectClassicBotRecoveryContract(digits: number[]): 'DIGITUNDER' | 'DIGITOVER' | null {
  const sample = digits.slice(-80).filter(isValidLastDigit);
  if (sample.length < 40) return null;
  const lowTail = sample.filter(digit => digit <= 2).length;
  const highTail = sample.filter(digit => digit >= 8).length;
  if (Math.abs(lowTail - highTail) < 3) return null;
  return lowTail < highTail ? 'DIGITOVER' : 'DIGITUNDER';
}

export function createClassicBotRecoverySignal(
  digit: number,
  epoch: number,
  contractType: 'DIGITUNDER' | 'DIGITOVER',
): ClassicBotRecoverySignal | null {
  if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  return { digit, epoch, contractType, target: contractType === 'DIGITOVER' ? 2 : 8 };
}

export function canExecuteClassicBotRecoveryPurchase(input: {
  signal: ClassicBotRecoverySignal;
  latestDigit: number | null;
  latestEpoch: number | null;
  lastExecutedEpoch: number | null;
}): boolean {
  return isValidLastDigit(input.signal.digit) &&
    input.latestDigit === input.signal.digit &&
    input.latestEpoch === input.signal.epoch &&
    input.lastExecutedEpoch !== input.signal.epoch;
}

export function validateClassicBotRecoveryProposal(input: {
  proposalId: unknown;
  target: number;
  barrier: number;
  contractType: string;
  expectedContractType: ClassicBotContractType;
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
  return !!input.proposalId &&
    (input.expectedContractType === 'DIGITUNDER' || input.expectedContractType === 'DIGITOVER') &&
    input.contractType === input.expectedContractType &&
    input.target === (input.expectedContractType === 'DIGITOVER' ? 2 : 8) && input.barrier === input.target &&
    input.latestDigit === input.signalDigit &&
    input.symbol === input.expectedSymbol &&
    Number.isFinite(input.ask) && input.ask >= input.minStake &&
    input.ask <= input.maxStake + 0.000001 &&
    Number.isFinite(input.payout) && input.payout > input.ask &&
    input.responseAgeMs >= 0 && input.responseAgeMs <= 1500 &&
    input.latestEpoch === input.signalEpoch &&
    (input.balance === null || input.ask <= input.balance);
}

export function isValidClassicBotRecoveryBuyConfirmation(input: {
  contractId: number;
  target: number;
  signalDigit: number;
  contractType: string | undefined;
  hasProposal: boolean;
  barrier?: unknown;
}): boolean {
  return Number.isSafeInteger(input.contractId) && input.contractId > 0 &&
    (input.contractType === 'DIGITUNDER' || input.contractType === 'DIGITOVER') &&
    input.target === (input.contractType === 'DIGITOVER' ? 2 : 8) && isValidLastDigit(input.signalDigit) &&
    Number(input.barrier ?? input.target) === input.target && input.hasProposal;
}
