import type { MarketSnapshot } from './market-scanner';
import type { TickSample } from '../engine';

export type SniperTargetTick = TickSample;
export type SniperTargetDecision = { approved: boolean; reason: string };

/**
 * Final background target gate for Smart Trader's fixed DIGITOVER 3 / 2-tick
 * setup. This is signal qualification only; Deriv proposal validation and the
 * Python risk gate remain mandatory before a purchase.
 */
export function analyzeSniperTarget(
  market: MarketSnapshot | undefined,
  tick: SniperTargetTick | undefined,
  nowEpoch = Date.now() / 1000,
): SniperTargetDecision {
  if (!market || !tick) return { approved: false, reason: 'Missing live market or tick.' };
  if (market.connection !== 'SUBSCRIBED' || !market.contractSupported) {
    return { approved: false, reason: 'Deriv market subscription or contract verification is incomplete.' };
  }
  if (market.sampleCount < 300 || market.regime !== 'FAVOURABLE' ||
      !market.evidence?.[2]?.validated || market.score < 50) {
    return { approved: false, reason: 'Historical sample, regime or two-tick evidence did not qualify.' };
  }
  if (typeof tick.quote !== 'number' || !Number.isFinite(tick.quote) || tick.quote <= 0 ||
      !Number.isInteger(tick.digit) || tick.digit < 4 || tick.digit > 9) {
    return { approved: false, reason: 'Latest digit is outside the Over 3 winning set.' };
  }
  if (!Number.isInteger(tick.epoch) || tick.epoch <= 0 || market.latestEpoch !== tick.epoch) {
    return { approved: false, reason: 'Market tick is no longer the latest verified tick.' };
  }
  const ageSeconds = nowEpoch - tick.epoch;
  if (ageSeconds < -2 || ageSeconds > 2) {
    return { approved: false, reason: 'Latest Deriv tick is stale.' };
  }
  return { approved: true, reason: 'Sniper target passed live Over 3 and two-tick evidence checks.' };
}
