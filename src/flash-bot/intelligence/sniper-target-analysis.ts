import type { MarketSnapshot } from './market-scanner';
import type { TickSample } from '../engine';

export type SniperTargetTick = TickSample;
export type SniperTargetDecision = { approved: boolean; reason: string };

/**
 * Smart Trader accepts a fresh live entry candidate from digits 3–9. The
 * candidate digit is independent of the DIGITOVER contract barrier (3).
 * Proposal integrity, contract verification and Python risk checks remain required.
 */
export function analyzeSniperTarget(
  market: MarketSnapshot | undefined,
  tick: SniperTargetTick | undefined,
  nowEpoch = Date.now() / 1000,
  contractType: 'DIGITOVER' | 'DIGITUNDER' = 'DIGITOVER',
  barrier: 2 | 3 | 7 = 3,
): SniperTargetDecision {
  if (!market || !tick) return { approved: false, reason: 'Missing live market or tick.' };
  const validContract = contractType === 'DIGITOVER' ? (barrier === 2 || barrier === 3) : contractType === 'DIGITUNDER' && barrier === 7;
  if (!validContract) return { approved: false, reason: 'The strategy is locked to Over 2/3 or its one-step Under 7 recovery.' };
  const contractSupported = contractType === 'DIGITUNDER'
    ? market.underRecoverySupported === true
    : market.contractSupported;
  if (market.connection !== 'SUBSCRIBED' || !market.contractCheckComplete || !contractSupported) {
    return { approved: false, reason: 'Deriv market subscription or one-tick contract verification is incomplete.' };
  }
  const digitInRange = contractType === 'DIGITUNDER' ? tick.digit === 8 : barrier === 2 ? tick.digit === 3 : tick.digit >= 3 && tick.digit <= 9;
  if (!Number.isInteger(tick.digit) || !digitInRange || market.lastDigit !== tick.digit) {
    return { approved: false, reason: contractType === 'DIGITUNDER' ? 'Under 7 requires the matching fresh live trigger digit 8.' : 'Lite Bot Over 2 requires trigger digit 3; Smart Trader Over 3 accepts a fresh candidate digit 3–9.' };
  }
  if (typeof tick.quote !== 'number' || !Number.isFinite(tick.quote) || tick.quote <= 0) {
    return { approved: false, reason: 'Latest Deriv quote is invalid.' };
  }
  if (!Number.isInteger(tick.epoch) || tick.epoch <= 0 || market.latestEpoch !== tick.epoch) {
    return { approved: false, reason: 'Market tick is no longer the latest verified tick.' };
  }
  const ageSeconds = nowEpoch - tick.epoch;
  if (ageSeconds < -2 || ageSeconds > 2) {
    return { approved: false, reason: 'Latest Deriv tick is stale.' };
  }
  return { approved: true, reason: 'Fresh configured entry trigger confirmed; the Deriv proposal and account-risk checks remain independently mandatory.' };
}
