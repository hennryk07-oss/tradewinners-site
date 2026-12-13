import type { MarketSnapshot } from './market-scanner';
import type { TickSample } from '../engine';

export type SniperTargetTick = TickSample;
export type SniperTargetDecision = { approved: boolean; reason: string };

/**
 * Smart Trader's entry trigger is a fresh live digit 2. It is distinct from
 * DIGITOVER 3's expiry winning set (digits 4–9). Proposal integrity, exact
 * two-tick terms, account reconciliation and Python risk checks remain required.
 */
export function analyzeSniperTarget(
  market: MarketSnapshot | undefined,
  tick: SniperTargetTick | undefined,
  nowEpoch = Date.now() / 1000,
  contractType: 'DIGITOVER' = 'DIGITOVER',
  barrier: 3 = 3,
): SniperTargetDecision {
  if (!market || !tick) return { approved: false, reason: 'Missing live market or tick.' };
  if (contractType !== 'DIGITOVER' || barrier !== 3) {
    return { approved: false, reason: 'Smart Trader is locked to DIGITOVER barrier 3.' };
  }
  if (market.connection !== 'SUBSCRIBED' || !market.contractCheckComplete || !market.contractSupported) {
    return { approved: false, reason: 'Deriv market subscription or two-tick contract verification is incomplete.' };
  }
  if (tick.digit !== 2 || market.lastDigit !== 2) {
    return { approved: false, reason: 'Entry trigger requires the exact live digit 2.' };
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
  return { approved: true, reason: 'Fresh digit-2 entry confirmed; exact Over 3 proposal and account-risk checks remain mandatory.' };
}
