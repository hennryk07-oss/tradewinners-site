import type { TickSample } from '../engine';

export const MONEY_LOADER_PARITY_WINDOW = 60;
export const MONEY_LOADER_MINIMUM_TICKS = 30;
export const MONEY_LOADER_MINIMUM_RATE = 0.46;

export type MoneyLoaderParityDecision = {
    status: 'READY' | 'WARMING_UP' | 'WEAK' | 'TIED';
    contract: 'DIGITEVEN' | 'DIGITODD' | null;
    samples: number;
    evenCount: number;
    oddCount: number;
    evenRate: number;
    oddRate: number;
    dominantRate: number;
    reason: string;
};

/**
 * Fast, bounded parity selector for one Deriv market.
 * Uses only the latest 60 validated final digits and never waits for a
 * long-running analysis. A tie or weak sample is a stand-aside decision.
 */
export function selectMoneyLoaderParity(rawSamples: TickSample[]): MoneyLoaderParityDecision {
    const samples = rawSamples
        .filter(sample => Number.isFinite(sample.epoch) && Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9)
        .slice(-MONEY_LOADER_PARITY_WINDOW);
    const evenCount = samples.filter(sample => sample.digit % 2 === 0).length;
    const oddCount = samples.length - evenCount;
    const evenRate = samples.length ? evenCount / samples.length : 0;
    const oddRate = samples.length ? oddCount / samples.length : 0;
    const dominantRate = Math.max(evenRate, oddRate);

    if (samples.length < MONEY_LOADER_MINIMUM_TICKS) {
        return { status: 'WARMING_UP', contract: null, samples: samples.length, evenCount, oddCount, evenRate, oddRate, dominantRate,
            reason: 'Waiting for at least 30 recent live ticks on this market.' };
    }
    if (evenCount === oddCount) {
        return { status: 'TIED', contract: null, samples: samples.length, evenCount, oddCount, evenRate, oddRate, dominantRate,
            reason: 'Even and odd are tied; skip this market and check another index.' };
    }
    if (dominantRate <= MONEY_LOADER_MINIMUM_RATE) {
        return { status: 'WEAK', contract: null, samples: samples.length, evenCount, oddCount, evenRate, oddRate, dominantRate,
            reason: 'Neither parity clears the 46% selection threshold; skip this market.' };
    }
    const contract = evenRate > oddRate ? 'DIGITEVEN' : 'DIGITODD';
    return { status: 'READY', contract, samples: samples.length, evenCount, oddCount, evenRate, oddRate, dominantRate,
        reason: (contract === 'DIGITEVEN' ? 'Even' : 'Odd') + ' is the stronger recent parity (' + (dominantRate * 100).toFixed(1) + '%).' };
}
