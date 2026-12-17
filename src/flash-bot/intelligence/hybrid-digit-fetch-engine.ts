import type { TickSample } from '../engine';

export type HybridDigitFetchSnapshot = {
    samples: TickSample[];
    received: number;
    accepted: number;
    rejected: number;
    duplicates: number;
    latestEpoch: number | null;
};

/**
 * Hybrid's ingestion boundary. The Deriv scanner remains the sole network
 * subscriber; this stage validates and orders its already-fetched history/live
 * ticks before any Hybrid parity or digit analysis runs.
 *
 * Equal-second ticks are retained when their quotes differ. Exact repeated
 * frames are removed. No synthetic ticks or inferred digits are introduced.
 */
export function fetchHybridDigitSamples(
    rawSamples: TickSample[],
    maximum = 1200,
): HybridDigitFetchSnapshot {
    const limit = Number.isInteger(maximum) ? Math.max(1, Math.min(1200, maximum)) : 1200;
    const unique = new Map<string, TickSample>();
    let rejected = 0;
    let duplicates = 0;

    for (const sample of rawSamples) {
        if (!sample || !Number.isFinite(sample.epoch) ||
            !Number.isInteger(sample.digit) || sample.digit < 0 || sample.digit > 9 ||
            !Number.isFinite(sample.quote)) {
            rejected++;
            continue;
        }
        const key = String(sample.epoch) + ':' + String(sample.quote);
        if (unique.has(key)) {
            duplicates++;
            continue;
        }
        unique.set(key, { epoch: sample.epoch, quote: sample.quote, digit: sample.digit });
    }

    const samples = [...unique.values()]
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-limit);
    return {
        samples,
        received: rawSamples.length,
        accepted: samples.length,
        rejected,
        duplicates,
        latestEpoch: samples.length ? samples[samples.length - 1].epoch : null,
    };
}
