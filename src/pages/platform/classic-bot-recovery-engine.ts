import { isValidLastDigit } from './classic-bot-signal-engine';
import type { ClassicBotContractType } from '@/trading/classic-bot-contract-policy';
export type ClassicBotRecoverySignal = { digit: number; epoch: number; contractType: 'DIGITUNDER' | 'DIGITOVER'; target: 8 | 2; };
/** Bounded descriptive selection between Over 2 and Under 8; it is not a prediction. */
export function selectClassicBotRecoveryContract(digits: number[]): 'DIGITUNDER' | 'DIGITOVER' | null {
  const sample = digits.slice(-80).filter(isValidLastDigit);
  if (sample.length < 40) return null;
  const under8Count = sample.filter(digit => digit <= 7).length;
  const over2Count = sample.filter(digit => digit >= 3).length;
  if (under8Count === over2Count) return null;
  return under8Count > over2Count ? 'DIGITUNDER' : 'DIGITOVER';
}
export function createClassicBotRecoverySignal(digit: number, epoch: number, contractType: 'DIGITUNDER' | 'DIGITOVER'): ClassicBotRecoverySignal | null {
  if (!isValidLastDigit(digit) || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  return { digit, epoch, contractType, target: contractType === 'DIGITUNDER' ? 8 : 2 };
}
export function canExecuteClassicBotRecoveryPurchase(input: { signal: ClassicBotRecoverySignal; latestDigit: number | null; latestEpoch: number | null; lastExecutedEpoch: number | null }): boolean {
  return isValidLastDigit(input.signal.digit) && input.latestDigit === input.signal.digit && input.latestEpoch === input.signal.epoch && input.lastExecutedEpoch !== input.signal.epoch;
}
export function validateClassicBotRecoveryProposal(input: {
  proposalId: unknown; target: number; barrier: number; contractType: string; expectedContractType: ClassicBotContractType;
  symbol: string; expectedSymbol: string; signalDigit: number; latestDigit: number | null; latestEpoch: number | null;
  signalEpoch: number; responseAgeMs: number; ask: number; minStake: number; maxStake: number; payout: number; balance: number | null;
}): boolean {
  const expectedTarget = input.expectedContractType === 'DIGITUNDER' ? 8 : 2;
  return !!input.proposalId && (input.expectedContractType === 'DIGITUNDER' || input.expectedContractType === 'DIGITOVER') &&
    input.contractType === input.expectedContractType && input.target === expectedTarget && input.barrier === expectedTarget &&
    input.latestDigit === input.signalDigit && input.symbol === input.expectedSymbol &&
    Number.isFinite(input.ask) && input.ask >= input.minStake && input.ask <= input.maxStake + 0.000001 &&
    Number.isFinite(input.payout) && input.payout > input.ask && input.responseAgeMs >= 0 && input.responseAgeMs <= 1500 &&
    input.latestEpoch === input.signalEpoch && (input.balance === null || input.ask <= input.balance);
}
export function isValidClassicBotRecoveryBuyConfirmation(input: { contractId: number; target: number; signalDigit: number; contractType: string | undefined; hasProposal: boolean; barrier?: unknown }): boolean {
  const expectedTarget = input.contractType === 'DIGITUNDER' ? 8 : 2;
  return Number.isSafeInteger(input.contractId) && input.contractId > 0 && input.target === expectedTarget &&
    (input.contractType === 'DIGITUNDER' || input.contractType === 'DIGITOVER') && isValidLastDigit(input.signalDigit) &&
    Number(input.barrier ?? expectedTarget) === expectedTarget && input.hasProposal;
}
