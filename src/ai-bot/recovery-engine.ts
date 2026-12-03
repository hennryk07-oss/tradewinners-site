import type { DigitSample } from './green-digit-engine';

export const AI_BOT_RECOVERY_WINDOW = 10;
export const AI_BOT_RECOVERY_MIN_SIDE_COUNT = 7;
export type AiBotRecoverySide = 'EVEN' | 'ODD';

export type AiBotRecoveryDecision = {
  side: AiBotRecoverySide | null;
  sampleCount: number;
  evenCount: number;
  oddCount: number;
  observedShare: number;
  reason: 'clear-even-majority' | 'clear-odd-majority' | 'insufficient-sample' | 'no-clear-majority' | 'invalid-or-stale-samples';
};

/**
 * One bounded, post-loss observation window. This describes recent outcomes;
 * it does not predict the next tick or establish a profitable edge.
 */
export function selectAiBotRecoverySide(samples: readonly DigitSample[]): AiBotRecoveryDecision {
  const window = samples.slice(-AI_BOT_RECOVERY_WINDOW);
  const empty = { side: null, sampleCount: window.length, evenCount: 0, oddCount: 0, observedShare: 0 };
  if (window.length !== AI_BOT_RECOVERY_WINDOW) {
    return { ...empty, reason: 'insufficient-sample' };
  }
  if (window.some((sample, index) =>
    !Number.isInteger(sample.digit) || sample.digit < 0 || sample.digit > 9 ||
    !Number.isFinite(sample.epoch) || sample.epoch <= 0 ||
    (index > 0 && sample.epoch <= window[index - 1].epoch)
  )) {
    return { ...empty, reason: 'invalid-or-stale-samples' };
  }
  const evenCount = window.filter(sample => sample.digit % 2 === 0).length;
  const oddCount = AI_BOT_RECOVERY_WINDOW - evenCount;
  if (evenCount >= AI_BOT_RECOVERY_MIN_SIDE_COUNT) {
    return { side: 'EVEN', sampleCount: window.length, evenCount, oddCount, observedShare: evenCount / window.length, reason: 'clear-even-majority' };
  }
  if (oddCount >= AI_BOT_RECOVERY_MIN_SIDE_COUNT) {
    return { side: 'ODD', sampleCount: window.length, evenCount, oddCount, observedShare: oddCount / window.length, reason: 'clear-odd-majority' };
  }
  return { side: null, sampleCount: window.length, evenCount, oddCount, observedShare: Math.max(evenCount, oddCount) / window.length, reason: 'no-clear-majority' };
}
