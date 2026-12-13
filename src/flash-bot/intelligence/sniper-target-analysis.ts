import type { MarketSnapshot } from './market-scanner';
import type { TickSample } from '../engine';

export type SniperTargetTick = TickSample;
export type SniperTargetDecision = { approved: boolean; reason: string };

/**
 * Final background target gate for Smart Trader's selected Over 3 or Under 4
 * one-tick setup. This is signal qualification only; Deriv proposal validation
 * and the Python risk gate remain mandatory before a purchase.
 */
export function analyzeSniperTarget(
  market: MarketSnapshot | undefined,
  tick: SniperTargetTick | undefined,
  nowEpoch = Date.now() / 1000,
  contractType: 'DIGITOVER' | 'DIGITUNDER' = 'DIGITOVER',
  barrier: 3 | 4 = 3,
): SniperTargetDecision {
  if (!market || !tick) return { approved: false, reason: 'Missing live market or tick.' };
  if (market.connection !== 'SUBSCRIBED' || !market.contractCheckComplete || !market.contractSupported) {
    return { approved: false, reason: 'Deriv market subscription or contract verification is incomplete.' };
  }
  const digitEligible = contractType === 'DIGITOVER'
    ? Number.isInteger(tick.digit) && tick.digit > barrier && tick.digit <= 9
    : Number.isInteger(tick.digit) && tick.digit >= 0 && tick.digit < barrier;
  if (typeof tick.quote !== 'number' || !Number.isFinite(tick.quote) || tick.quote <= 0 || !digitEligible) {
    return { approved: false, reason: 'Latest digit is outside the selected contract winning set.' };
  }
  const evidence = contractType === 'DIGITOVER' ? market.evidence?.[1] : market.underEvidence;
  if (!evidence?.validated || evidence.duration !== 1) {
    return { approved: false, reason: 'Selected one-tick direction has not passed its independent walk-forward evidence gate.' };
  }
  if (!Number.isInteger(tick.epoch) || tick.epoch <= 0 || market.latestEpoch !== tick.epoch) {
    return { approved: false, reason: 'Market tick is no longer the latest verified tick.' };
  }
  const ageSeconds = nowEpoch - tick.epoch;
  if (ageSeconds < -2 || ageSeconds > 2) {
    return { approved: false, reason: 'Latest Deriv tick is stale.' };
  }
  return { approved: true, reason: 'Sniper target passed fresh live digit, selected one-tick evidence, and Deriv contract checks.' };
}
