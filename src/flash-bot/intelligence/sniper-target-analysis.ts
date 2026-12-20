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
  contractType: 'DIGITOVER' = 'DIGITOVER',
  barrier: 2 | 3 = 3,
): SniperTargetDecision {
  if (!market || !tick) return { approved: false, reason: 'Missing live market or tick.' };
  if (contractType !== 'DIGITOVER' || (barrier !== 2 && barrier !== 3)) {
    return { approved: false, reason: 'The strategy is locked to its configured DIGITOVER barrier.' };
  }
  if (market.connection !== 'SUBSCRIBED' || !market.contractCheckComplete || !market.contractSupported) {
    return { approved: false, reason: 'Deriv market subscription or one-tick contract verification is incomplete.' };
  }
  if (!Number.isInteger(tick.digit) || tick.digit < 3 || tick.digit > 9 || market.lastDigit !== tick.digit) {
    return { approved: false, reason: 'Entry candidate must be the matching fresh live digit 3–9.' };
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
  return { approved: true, reason: 'Fresh 3–9 entry candidate confirmed; the configured Digit Over barrier and account-risk checks remain independently mandatory.' };
}
